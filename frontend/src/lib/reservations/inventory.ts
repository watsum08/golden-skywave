import { Prisma, type Reservation, type ReservationStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { BookingError, nights, peakGuests, type Offer, type StayWindow } from "./calendar";

type Tx = Prisma.TransactionClient;

export async function inventoryTransaction<T>(fn: (tx: Tx) => Promise<T>, retryUnique = false) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(fn, {
        isolationLevel: "Serializable", maxWait: 5000, timeout: 20000,
      });
    } catch (error) {
      if (attempt >= 2 || !(error instanceof Prisma.PrismaClientKnownRequestError) ||
          !(error.code === "P2034" || (retryUnique && error.code === "P2002"))) throw error;
    }
  }
}

export async function lockRooms(tx: Tx, ids: string[]) {
  for (const id of [...new Set(ids)].sort()) {
    const rows = await tx.$queryRaw<{id: string}[]>`SELECT id FROM "Room" WHERE id = ${id} FOR UPDATE`;
    if (!rows.length) throw new BookingError("Room no longer exists.");
  }
}

export async function lockBooking(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM "Reservation" WHERE id = ${id} FOR UPDATE`;
  const booking = await tx.reservation.findUnique({ where: { id } });
  if (!booking) throw new BookingError("Reservation no longer exists.");
  return booking;
}

export function checkVersion(booking: Reservation, version: number) {
  if (booking.status !== "CONFIRMED" || booking.version !== version)
    throw new BookingError("This reservation changed. Reload it before making further changes.");
}

export async function changeBooking(tx: Tx, booking: Reservation, actorId: string,
  status: ReservationStatus, reason: string, changes: Partial<Pick<Reservation,
    "arrival" | "departure" | "guestCount" | "roomId" | "leadFirstName" | "leadLastName" |
    "leadNationality" | "phone" | "email" | "nightlyRate" | "source" | "externalReference">> = {}) {
  const version = booking.version + 1;
  return tx.reservation.update({
    where: { id: booking.id, version: booking.version },
    data: { ...changes, status, version, events: { create: { version, actorId, status, reason } } },
  });
}

export async function availableOffers(tx: Pick<Tx, "room">, stay: StayWindow, current?: Reservation, roomId?: string) {
  const { arrival, departure, guestCount } = stay;
  const rooms = await tx.room.findMany({
    where: { id: roomId, status: { notIn: ["MAINTENANCE", "OUT_OF_ORDER"] } },
    orderBy: { roomNumber: "asc" },
    include: {
      reservations: {
        where: {
          status: "CONFIRMED", id: current ? { not: current.id } : undefined,
          arrival: { lt: departure }, departure: { gt: arrival },
        },
        select: { arrival: true, departure: true, guestCount: true },
      },
      checkIns: {
        where: {
          status: { in: ["PENDING_PAYMENT", "CHECKED_IN"] },
          checkInDate: { lt: departure },
          OR: [{ checkOutDate: null }, { checkOutDate: { gt: arrival } }],
        },
        select: { checkInDate: true, checkOutDate: true, totalGuests: true },
      },
    },
  });

  const offers: Offer[] = [];
  for (const room of rooms) {
    const peak = peakGuests(arrival, departure, [
      ...room.reservations.map(b => ({ start: b.arrival, end: b.departure, guests: b.guestCount })),
      ...room.checkIns.map(s => ({ start: s.checkInDate, end: s.checkOutDate, guests: s.totalGuests })),
    ]);
    const dorm = room.type === "DORM";
    const remaining = room.capacityAdults + room.capacityChildren - peak;
    if ((!dorm && peak > 0) || remaining < guestCount) continue;
    const unchanged = current && room.id === current.roomId && +arrival === +current.arrival &&
      +departure === +current.departure && guestCount === current.guestCount;
    const rate = unchanged ? current.nightlyRate : room.baseRatePerNight;
    const units = dorm ? guestCount : 1;
    const duration = nights(arrival, departure);
    const subtotal = rate.mul(units).mul(duration);
    if (subtotal.gt("99999999.99") || rate.isNegative()) continue;
    offers.push({
      id: room.id, number: room.roomNumber, name: room.name, type: room.type, remaining,
      rate: rate.toFixed(2), units, nights: duration, subtotal: subtotal.toFixed(2),
    });
  }
  return offers;
}
