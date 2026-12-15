import type { CheckInStatus, ReservationStatus, RoomType } from "@prisma/client";
import { iso, today } from "@/lib/reservations/calendar";

export const roomCalendarDays = 7;
export const calendarDay = (day: Date, offset: number) => new Date(+day + offset * 86_400_000);

type LodgingRoom = { id: string; roomNumber: string; type: RoomType };
type Stay = {
  id: string; status: CheckInStatus; checkInDate: Date; checkOutDate: Date | null; totalGuests: number;
  guests: { guest: { firstName: string; lastName: string } }[];
};
type Room = LodgingRoom & {
  capacityAdults: number; capacityChildren: number; checkIns: Stay[];
};
type Booking = {
  id: string; room: LodgingRoom; status: ReservationStatus; arrival: Date; departure: Date; guestCount: number;
  leadFirstName: string; leadLastName: string;
};

type Units = { rooms: number; beds: number };
export type CalendarStay = {
  href: string; guest: string; room: string; guests: number;
  status: "Confirmed" | "Payment pending" | "In house" | "Checked out";
  overdue: boolean;
};

export type RoomCalendarDay = {
  date: string; arrivals: CalendarStay[]; departures: CalendarStay[]; overnight: CalendarStay[];
  occupied: Units; turnover: Units;
};

type Allocation = {
  room: LodgingRoom; row: CalendarStay; arrival: string; departure?: string; active: boolean;
};

export function buildRoomCalendar(firstDay: Date, rooms: Room[], bookings: Booking[]) {
  const start = iso(firstDay);
  const capacity = { rooms: 0, beds: 0 };
  const allocations: Allocation[] = [];

  for (const room of rooms) {
    if (room.type === "DORM") capacity.beds += room.capacityAdults + room.capacityChildren;
    else capacity.rooms++;

    for (const stay of room.checkIns) {
      if (stay.status === "CANCELLED") continue;
      const checkedOut = stay.status === "CHECKED_OUT";
      const pending = stay.status === "PENDING_PAYMENT";
      const scheduledDeparture = stay.checkOutDate ? iso(today(stay.checkOutDate)) : undefined;
      const overdue = !checkedOut && !!scheduledDeparture && scheduledDeparture < start;
      const guest = stay.guests[0]?.guest;
      allocations.push({
        room, arrival: iso(today(stay.checkInDate)), departure: checkedOut ? start : scheduledDeparture,
        active: !checkedOut,
        row: {
          href: "/check-ins/" + stay.id + (pending ? "/payment" : ""), room: room.roomNumber, guests: stay.totalGuests,
          guest: guest ? `${guest.firstName} ${guest.lastName}` : "Guest not linked",
          status: checkedOut ? "Checked out" : pending ? "Payment pending" : "In house", overdue,
        },
      });
    }
  }
  for (const booking of bookings) {
    const arrival = iso(booking.arrival);
    // Converted bookings are represented by their stay. Overdue arrivals remain in Needs attention.
    if (booking.status !== "CONFIRMED" || arrival < start) continue;
    allocations.push({
      room: booking.room, arrival, departure: iso(booking.departure), active: true,
      row: {
        href: "/reservations/" + booking.id, room: booking.room.roomNumber, guests: booking.guestCount,
        guest: `${booking.leadFirstName} ${booking.leadLastName}`, status: "Confirmed", overdue: false,
      },
    });
  }
  allocations.sort((a, b) => a.row.room.localeCompare(b.row.room, undefined, { numeric: true }) || a.row.guest.localeCompare(b.row.guest));

  const days: RoomCalendarDay[] = Array.from({ length: roomCalendarDays }, (_, offset) => {
    const date = iso(calendarDay(firstDay, offset));
    const arrivals: CalendarStay[] = [];
    const departures: CalendarStay[] = [];
    const overnight: CalendarStay[] = [];
    const occupiedRooms = new Set<string>();
    const turnoverRooms = new Set<string>();
    let occupiedBeds = 0;
    let turnoverBeds = 0;

    for (const { room, row, arrival, departure, active } of allocations) {
      if (arrival === date) arrivals.push(row);
      if (departure === date || (row.overdue && date === start)) {
        departures.push(row);
        // Finished departures feed the existing housekeeping queue at checkout.
        if (active) {
          if (room.type === "DORM") turnoverBeds += row.guests;
          else turnoverRooms.add(room.id);
        }
      }
      if (active && arrival <= date && (!departure || date < departure || row.overdue)) {
        overnight.push(row);
        if (room.type === "DORM") occupiedBeds += row.guests;
        else occupiedRooms.add(room.id);
      }
    }
    return {
      date, arrivals, departures, overnight,
      occupied: { rooms: occupiedRooms.size, beds: occupiedBeds },
      turnover: { rooms: turnoverRooms.size, beds: turnoverBeds },
    };
  });
  return { capacity, days };
}

export type RoomCalendar = ReturnType<typeof buildRoomCalendar>;
