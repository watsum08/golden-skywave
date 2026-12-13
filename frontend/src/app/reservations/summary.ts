import type { CheckInStatus, Reservation, Room } from "@prisma/client";
import { activeBeds, bedInventory, openTasks } from "@/lib/housekeeping";
import { nights } from "@/lib/reservations/calendar";

export const allocation = {
  room: {
    include: {
      checkIns: activeBeds,
      cleaningTasks: openTasks,
    },
  },
  attempts: {
    where: { status: { not: "CANCELLED" as const } },
    select: { id: true, status: true },
  },
};

type Summary = Pick<Reservation, "status" | "guestCount" | "nightlyRate" | "arrival" | "departure" | "id"> & {
  room: Room & Parameters<typeof bedInventory>[0];
  attempts: { id: string; status: CheckInStatus }[];
};

export function summarize(b: Summary, day: Date) {
  const { room } = b;
  const attempt = b.attempts[0];
  const status = attempt?.status ?? b.status;
  const due = b.status === "CONFIRMED" && +b.arrival === +day;
  const overdue = b.status === "CONFIRMED" && b.arrival < day;
  const present = room.checkIns.reduce((n, c) => n + c.totalGuests, 0);
  const unavailable = ["MAINTENANCE", "OUT_OF_ORDER"].includes(room.status);
  const notReady = b.status === "CONFIRMED" && (unavailable || (due && (
    room.status === "CLEANING" || room.status === "FULL" ||
    (room.type !== "DORM" && (present > 0 || room.status !== "AVAILABLE")) ||
    (room.type === "DORM" ? bedInventory(room).ready.length < b.guestCount :
      room.cleaningTasks.length > 0 || present + b.guestCount > room.capacityAdults + room.capacityChildren)
  )));
  const units = room.type === "DORM" ? b.guestCount : 1;
  const subtotal = b.nightlyRate.mul(nights(b.arrival, b.departure)).mul(units).toFixed(2);
  const pending = attempt?.status === "PENDING_PAYMENT";
  const next = attempt
    ? { href: "/check-ins/" + attempt.id + (pending ? "/payment" : ""), label: pending ? "Resume payment" : "View stay" }
    : due && !notReady
      ? { href: "/check-ins/new?reservationId=" + b.id, label: "Start check-in" }
      : null;
  return { status, overdue, notReady, subtotal, next, attention: overdue || pending || notReady };
}
