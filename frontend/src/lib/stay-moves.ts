import type { Prisma } from "@prisma/client";
import { activeBeds, bedInventory, openTasks, validateBeds } from "./housekeeping";
import { BookingError, today } from "./reservations/calendar";
import { availableOffers } from "./reservations/inventory";

export const moveRoomSelect = {
  id: true, roomNumber: true, name: true, type: true, status: true, baseRatePerNight: true,
  capacityAdults: true, capacityChildren: true, cleaningTasks: openTasks, checkIns: activeBeds,
} satisfies Prisma.RoomSelect;

export const moveStaySelect = {
  roomId: true, room: { select: moveRoomSelect }, status: true, checkOutDate: true,
  totalGuests: true, updatedAt: true,
  guests: { select: { id: true, bedNumber: true } },
} satisfies Prisma.CheckInSelect;

type MoveRoom = Prisma.RoomGetPayload<{ select: typeof moveRoomSelect }>;
type MoveStay = Prisma.CheckInGetPayload<{ select: typeof moveStaySelect }>;

export function moveWindow(stay: Pick<MoveStay, "status" | "checkOutDate" | "totalGuests">, day = today()) {
  if (stay.status !== "CHECKED_IN") throw new BookingError("Only checked-in stays can be moved.");
  if (!stay.checkOutDate || stay.checkOutDate < day)
    throw new BookingError("Update the checkout date before moving this stay.");
  // For same-day departures, keep rooms promised to arrivals today off the list.
  const departure = +stay.checkOutDate === +day ? new Date(+day + 86_400_000) : stay.checkOutDate;
  return { arrival: day, departure, guestCount: stay.totalGuests };
}

export function readyMoveBeds(room: MoveRoom) {
  return room.type === "DORM" && ["AVAILABLE", "OCCUPIED"].includes(room.status) ? bedInventory(room).ready : [];
}

export function compatibleMoveRoom(source: MoveRoom, destination: MoveRoom) {
  if (source.type !== destination.type || !destination.baseRatePerNight.eq(source.baseRatePerNight)) return false;
  if (source.type === "DORM") {
    const name = source.name?.trim().toLowerCase();
    return !!name && name === destination.name?.trim().toLowerCase();
  }
  return true;
}

function readyForParty(room: MoveRoom, guests: number) {
  return room.type === "DORM" ? readyMoveBeds(room).length >= guests :
    room.status === "AVAILABLE" && !room.checkIns.length && !room.cleaningTasks.length;
}

export async function moveDestinations(
  tx: Pick<Prisma.TransactionClient, "room">, stay: MoveStay, destinationId?: string,
) {
  const window = moveWindow(stay);
  const [rooms, offers] = await Promise.all([
    tx.room.findMany({
      where: { id: destinationId ?? { not: stay.roomId }, type: stay.room.type,
        baseRatePerNight: stay.room.baseRatePerNight, status: { in: ["AVAILABLE", "OCCUPIED"] } },
      select: moveRoomSelect, orderBy: { roomNumber: "asc" },
    }),
    availableOffers(tx, window, undefined, destinationId),
  ]);
  return rooms.filter(room => room.id !== stay.roomId && compatibleMoveRoom(stay.room, room) &&
    readyForParty(room, stay.totalGuests) && offers.some(offer => offer.id === room.id));
}

export function confirmedMoveBeds(stay: MoveStay) {
  if (stay.room.type !== "DORM") return [];
  const beds = stay.guests.map(guest => guest.bedNumber ?? 0);
  if (beds.length !== stay.totalGuests) throw new BookingError("Review the guest list before moving this dorm stay.");
  const capacity = stay.room.capacityAdults + stay.room.capacityChildren;
  if (beds.some(bed => bed < 1 || bed > capacity) || new Set(beds).size !== beds.length)
    throw new BookingError("Confirm all current bed assignments before moving this dorm stay.");
  return beds;
}

export function validateMoveBeds(room: MoveRoom, beds: number[]) {
  validateBeds(readyMoveBeds(room), beds);
}
