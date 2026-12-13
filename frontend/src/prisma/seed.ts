import { Prisma, PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { hotelRooms } from "./rooms";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is required.");
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

async function syncRooms(tx: Prisma.TransactionClient) {
  const numbers = hotelRooms.map(room => room.roomNumber);
  if (new Set(numbers).size !== numbers.length) throw new Error("Duplicate room number.");

  // Use the same lock order as reservation and check-in writes.
  await tx.$queryRaw`SELECT id FROM "Room" WHERE "roomNumber" IN (${Prisma.join(numbers)}) ORDER BY id FOR UPDATE`;
  const existing = await tx.room.findMany({
    where: { roomNumber: { in: numbers } },
    include: {
      checkIns: {
        where: { status: { in: ["CHECKED_IN", "PENDING_PAYMENT"] } },
        select: { totalGuests: true },
      },
      reservations: { where: { status: "CONFIRMED" }, select: { id: true }, take: 1 },
    },
  });
  const byNumber = new Map(existing.map(r => [r.roomNumber, r]));
  const missing = hotelRooms.filter(r => !byNumber.has(r.roomNumber));
  let updated = 0;
  for (const spec of hotelRooms) {
    const room = byNumber.get(spec.roomNumber);
    if (!room) continue;
    const { name, floor, type, capacityAdults, capacityChildren } = spec;
    if (room.type !== type) throw new Error("Review the room type for " + room.roomNumber);
    if (room.name === name && room.floor === floor &&
        room.capacityAdults === capacityAdults && room.capacityChildren === capacityChildren) continue;

    const guests = room.checkIns.reduce((n, stay) => n + stay.totalGuests, 0);
    const limit = capacityAdults + capacityChildren;
    if (guests > limit || (limit < room.capacityAdults + room.capacityChildren && room.reservations.length)) {
      throw new Error("Review stays and reservations before reducing capacity for " + room.roomNumber);
    }
    // Keep the original ID, nightly rate, operational status and linked records.
    await tx.room.update({
      where: { id: room.id },
      data: { name, floor, capacityAdults, capacityChildren },
    });
    updated++;
  }
  if (missing.length) await tx.room.createMany({ data: missing });
  return { created: missing.length, updated, unchanged: existing.length - updated };
}

prisma.$transaction(syncRooms, { isolationLevel: "Serializable", timeout: 30000 })
  .then(result => console.log("Room inventory", result))
  .catch(error => {
    console.error(error instanceof Prisma.PrismaClientKnownRequestError ? error.code : error.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
