import type { Prisma } from "@prisma/client";
import { bedInventory } from "../housekeeping";
import { iso, peakGuests, today } from "./calendar";

export const previewDays = 14;
export const addNights = (date: Date, days: number) => new Date(+date + days * 86_400_000);

export const channelRoomClasses = {
  "Single room": "Single rooms", "Double room": "Double rooms", "Triple room": "Triple rooms",
  "Mixed Dorm": "Mixed dorm beds", "Female Dorm": "Female dorm beds", "Male Dorm": "Male dorm beds",
} as const;
export type ChannelRoomClass = keyof typeof channelRoomClasses;

// Room Details snapshot from the Booking.com extranet. These are listed quantities, not nightly availability.
export const bookingRoomTypes = {
  "Single room": { roomId: "1773403405", listedUnits: 3, unit: "rooms" },
  "Double room": { roomId: "1773403401", listedUnits: 16, unit: "rooms" },
  "Triple room": { roomId: "1773403409", listedUnits: 3, unit: "rooms" },
  "Mixed Dorm": { roomId: "1773403410", listedUnits: 18, unit: "beds" },
  "Female Dorm": { roomId: "1773403408", listedUnits: 18, unit: "beds" },
  "Male Dorm": { roomId: "1773403411", listedUnits: 9, unit: "beds" },
} as const satisfies Record<ChannelRoomClass, { roomId: string; listedUnits: number; unit: "rooms" | "beds" }>;

type PreviewRoom = Omit<Parameters<typeof bedInventory>[0], "checkIns"> & {
  type: string; status: string; baseRatePerNight: Prisma.Decimal;
  checkIns: { checkInDate: Date; checkOutDate: Date | null; totalGuests: number; guests: { bedNumber: number | null }[] }[];
  reservations: { arrival: Date; departure: Date; guestCount: number }[];
};

export function channelInventory(rooms: PreviewRoom[], firstDay: Date, propertyDay: Date) {
  const roomNights = rooms.map(room => {
    const allocations = [
      ...room.reservations.map(booking => ({ start: booking.arrival, end: booking.departure, guests: booking.guestCount })),
      ...room.checkIns.map(stay => {
        const end = stay.checkOutDate && today(stay.checkOutDate);
        return { start: today(stay.checkInDate), end: end && end >= propertyDay ? end : null, guests: stay.totalGuests };
      }),
    ];
    const closed = room.status === "MAINTENANCE" || room.status === "OUT_OF_ORDER";
    const dorm = room.type === "DORM";
    const ready = room.status === "CLEANING" ? 0 : dorm ? bedInventory(room).ready.length : Number(room.status === "AVAILABLE");
    return { room, allocations, closed, dorm, ready };
  });
  const rates = [...new Set(rooms.map(room => room.baseRatePerNight.toFixed(2)))].sort((a, b) => Number(a) - Number(b));
  const days = Array.from({ length: previewDays }, (_, index) => {
    const from = addNights(firstDay, index);
    const through = addNights(from, 1);
    let available = 0;
    for (const { room, allocations, closed, dorm, ready } of roomNights) {
      if (closed) continue;
      const used = peakGuests(from, through, allocations);
      const nightly = dorm ? Math.max(0, room.capacityAdults + room.capacityChildren - used) : Number(used === 0);
      if (+from !== +propertyDay) {
        available += nightly;
        continue;
      }
      const incoming = dorm ? room.reservations.reduce((count, booking) =>
        booking.arrival < through && booking.departure > from ? count + booking.guestCount : count, 0) : 0;
      available += Math.min(Math.max(0, ready - incoming), nightly);
    }
    return { date: iso(from), available };
  });
  return { days, rates };
}
