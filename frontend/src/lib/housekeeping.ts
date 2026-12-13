import type { CheckInStatus, CleaningStage, Prisma, RoomStatus } from "@prisma/client";
import { BookingError } from "./reservations/calendar";

export const stages: Record<CleaningStage, string> = {
  NEEDED: "Needs cleaning", CLEANING: "Cleaning", INSPECTION: "Awaiting inspection", READY: "Ready",
};
export const openTasks = {
  where: { stage: { not: "READY" } },
  select: { bedNumber: true, stage: true },
} satisfies Prisma.Room$cleaningTasksArgs;

export const activeBeds = {
  where: { status: { in: ["CHECKED_IN", "PENDING_PAYMENT"] as CheckInStatus[] } },
  select: { totalGuests: true, guests: { select: { bedNumber: true } } },
};

type Inventory = {
  capacityAdults: number; capacityChildren: number;
  cleaningTasks: { bedNumber: number }[];
  checkIns: { totalGuests: number; guests: { bedNumber: number | null }[] }[];
};

export function bedInventory(room: Inventory) {
  const numbers = Array.from({ length: room.capacityAdults + room.capacityChildren }, (_, i) => i + 1);
  const occupied = room.checkIns.reduce((sum, stay) => sum + stay.totalGuests, 0);
  const assigned = new Set(room.checkIns.flatMap(stay => stay.guests.map(g => g.bedNumber))
    .filter((n): n is number => n !== null && numbers.includes(n)));
  const dirty = new Set(room.cleaningTasks.map(t => t.bedNumber));
  const unassigned = occupied - assigned.size;
  const vacant = numbers.filter(n => !assigned.has(n) && !dirty.has(n));
  return { unassigned, vacant, ready: unassigned === 0 ? vacant : [] };
}

export function validateBeds(available: number[], beds: number[]) {
  if (new Set(beds).size !== beds.length || beds.some(n => !available.includes(n)))
    throw new BookingError("Choose a different ready bed for each guest. Refresh the room list if availability changed.");
}

export async function queueDeparture(tx: Prisma.TransactionClient, stay: {
  id: string; roomId: string; totalGuests: number; guests: { bedNumber: number | null }[];
  room: { type: string; capacityAdults: number; capacityChildren: number };
}) {
  const dorm = stay.room.type === "DORM";
  const beds = dorm ? stay.guests.map(g => g.bedNumber ?? 0) : [0];
  if (dorm) {
    if (beds.length !== stay.totalGuests) throw new BookingError("Confirm the dorm beds before checkout.");
    validateBeds(Array.from({ length: stay.room.capacityAdults + stay.room.capacityChildren }, (_, i) => i + 1), beds);
  }
  await tx.cleaningTask.createMany({
    data: beds.map(bedNumber => ({ roomId: stay.roomId, checkInId: stay.id, bedNumber })),
  });
}

// All callers hold the room lock. Only the report that blocked a room can lift that block.
export async function refreshRoomStatus(tx: Prisma.TransactionClient, roomId: string, releaseMaintenance = false) {
  const room = await tx.room.findUniqueOrThrow({
    where: { id: roomId },
    select: { type: true, status: true, capacityAdults: true, capacityChildren: true,
      cleaningTasks: openTasks, checkIns: { where: activeBeds.where, select: { totalGuests: true } } },
  });
  if (room.status === "OUT_OF_ORDER" || (room.status === "MAINTENANCE" && !releaseMaintenance)) return;
  const count = room.checkIns.reduce((sum, s) => sum + s.totalGuests, 0);
  let status: RoomStatus = count > 0 ? "OCCUPIED" : "AVAILABLE";
  if (room.type === "DORM") {
    if (count >= room.capacityAdults + room.capacityChildren) status = "FULL";
    if (room.status === "CLEANING") return;
  } else if (room.cleaningTasks.length) status = "CLEANING";
  await tx.room.update({ where: { id: roomId }, data: { status } });
}
