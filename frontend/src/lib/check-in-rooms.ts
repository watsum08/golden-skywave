import type { Prisma, Room, RoomStatus } from "@prisma/client";
import { bedInventory } from "./housekeeping";

export function arrivalsHoldingRoom(day: Date) {
  return {
    where: { status: "CONFIRMED", arrival: { lte: day }, departure: { gt: day } },
    select: { guestCount: true },
  } satisfies Prisma.Room$reservationsArgs;
}

export function reservedGuestCount(reservations: { guestCount: number }[]) {
  return reservations.reduce((sum, reservation) => sum + reservation.guestCount, 0);
}

type RoomReadiness = RoomStatus | "RESERVED" | "STORAGE" | "CONFIRM_BEDS";
export type CheckInRoomStatus = RoomReadiness | "PARTY_TOO_LARGE" | "UNAVAILABLE_FOR_DATES" | "CHECKING" | "UNVERIFIED";

export type CheckInRoom = Pick<Room, "id" | "roomNumber" | "name" | "type"> & {
  baseRatePerNight: string;
  status: CheckInRoomStatus;
  remainingCapacity: number;
  beds: number[];
};

export function checkInRoomReadiness(
  room: Pick<Room, "type" | "status"> & Parameters<typeof bedInventory>[0],
  reservedGuests: number,
) {
  const totalCapacity = room.capacityAdults + room.capacityChildren;
  const unavailable = (status: RoomReadiness) => ({ status, beds: [], remainingCapacity: 0 });
  if (totalCapacity === 0) return unavailable("STORAGE");
  if (["MAINTENANCE", "OUT_OF_ORDER", "CLEANING", "FULL"].includes(room.status)) return unavailable(room.status);
  if (room.type === "DORM") {
    const { ready, unassigned } = bedInventory(room);
    if (unassigned > 0) return unavailable("CONFIRM_BEDS");
    if (!ready.length) return unavailable(room.cleaningTasks.length ? "CLEANING" : "FULL");
    const remainingCapacity = ready.length - reservedGuests;
    if (remainingCapacity <= 0) return unavailable("RESERVED");
    return { status: "AVAILABLE" as const, beds: ready, remainingCapacity };
  }
  if (room.status === "OCCUPIED" || room.checkIns.some(stay => stay.totalGuests > 0)) return unavailable("OCCUPIED");
  if (room.cleaningTasks.length) return unavailable("CLEANING");
  if (reservedGuests) return unavailable("RESERVED");
  return { status: "AVAILABLE" as const, beds: [], remainingCapacity: totalCapacity };
}
