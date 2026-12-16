import { isOtaPrepayment } from "@/lib/payment-methods";
import { Prisma } from "@prisma/client";
import { outstanding } from "@/lib/folio";
import { prisma } from "@/lib/prisma";
import { openTasks, stages } from "@/lib/housekeeping";
import { guestRooms } from "@/lib/rooms";
import { requireBookingPage } from "@/lib/reservations/access";
import { iso, pesos, today } from "@/lib/reservations/calendar";
import { allocation, summarize } from "./reservations/summary";
import { buildRoomCalendar, calendarDay, roomCalendarDays } from "./room-calendar";

export type Movement = {
  name: string;
  room: string;
  guests: number;
  status: "Expected" | "Room blocked" | "Pending" | "Arrived" | "Due today" | "Checked out";
  href: string;
  action: string;
  done: boolean;
};

export type Notice = {
  kind: "checkout" | "missed" | "conflict" | "payment" | "cleaning" | "maintenance" | "signed-form";
  room: string;
  detail: string;
  href: string;
};

function capacity() {
  return { total: 0, occupied: 0, blocked: 0, free: 0 };
}

export async function getDashboard(now = new Date()) {
  await requireBookingPage();

  // Scheduled dates are date-only. Payment and checkout timestamps use Cebu midnight.
  const day = today(now);
  const midnight = (date: Date) => new Date(iso(date) + "T00:00:00+08:00");
  const duringToday = { gte: midnight(day), lt: midnight(new Date(+day + 86400000)) };

  // Keep occupancy, reservations and receipts consistent across a concurrent check-in.
  const [rooms, bookings, payments, refunds, cashierShift] = await prisma.$transaction([
    prisma.room.findMany({
      where: guestRooms,
      orderBy: { roomNumber: "asc" },
      select: {
        id: true, roomNumber: true, type: true, status: true, capacityAdults: true, capacityChildren: true,
        cleaningTasks: openTasks,
        maintenanceReports: { where: { resolvedAt: null }, select: { id: true } },
        checkIns: {
          where: { OR: [
            { status: { in: ["CHECKED_IN", "PENDING_PAYMENT"] } },
            { status: "CHECKED_OUT", actualCheckOutAt: duringToday },
          ] },
          orderBy: { createdAt: "asc" },
          select: {
            id: true, status: true, totalGuests: true, checkInDate: true, checkOutDate: true, finalAmount: true,
            payments: { where: { status: "PAID" }, select: { amount: true } },
            signedForms: { where: { uploadedAt: { not: null } }, select: { id: true }, take: 1 },
            deposits: { where: { status: "HELD" }, select: { id: true } },
            guests: {
              orderBy: [{ isPrimaryGuest: "desc" }, { createdAt: "asc" }],
              select: { bedNumber: true, guest: { select: { firstName: true, lastName: true } } },
            },
          },
        },
      },
    }),
    prisma.reservation.findMany({
      where: { OR: [
        { status: "CONVERTED", arrival: day },
        { status: "CONFIRMED", OR: [
          { arrival: { lt: calendarDay(day, roomCalendarDays) } },
          { room: { status: { in: ["MAINTENANCE", "OUT_OF_ORDER"] } } },
        ] },
      ] },
      orderBy: [{ arrival: "asc" }, { room: { roomNumber: "asc" } }, { id: "asc" }],
      select: {
        ...allocation, id: true, arrival: true, departure: true, leadFirstName: true,
        leadLastName: true, guestCount: true, status: true, nightlyRate: true,
      },
    }),
    prisma.payment.findMany({
      where: { paidAt: duringToday },
      orderBy: { paidAt: "desc" },
      select: {
        id: true, checkInId: true, amount: true, method: true, status: true, paidAt: true, receiptNumber: true,
        checkIn: { select: { room: { select: { roomNumber: true } } } },
      },
    }),
    prisma.paymentCorrection.findMany({
      where: { kind: "REFUNDED", createdAt: duringToday },
      select: { payment: { select: { amount: true, method: true } } },
    }),
    prisma.cashierShift.findFirst({
      where: { closedAt: null },
      select: { openedAt: true, openedBy: { select: { firstName: true, lastName: true } } },
    }),
  ], { isolationLevel: "RepeatableRead" });

  const privateRooms = capacity();
  const beds = capacity();
  const arrivals: Movement[] = [];
  const departures: Movement[] = [];
  const notices: Notice[] = [];
  let inHouse = 0;
  let occupiedRooms = 0;
  let cleaning = 0;
  let maintenance = 0;
  let outOfOrder = 0;

  for (const room of rooms) {
    const number = room.roomNumber;
    let held = 0;
    let hasGuests = false;
    let missingBeds = false;
    for (const stay of room.checkIns) {
      const guest = stay.guests[0]?.guest;
      const name = guest ? guest.firstName + " " + guest.lastName : "Guest not linked";
      const href = "/check-ins/" + stay.id;
      const done = stay.status === "CHECKED_OUT";
      if (!done) held += stay.totalGuests;
      if (!done && room.type === "DORM" && stay.guests.some(g => g.bedNumber === null)) {
        missingBeds = true;
        notices.push({ kind: "conflict", room: number, href, detail: "Confirm existing dorm beds" });
      }
      const due = outstanding(stay.finalAmount, stay.payments);
      if (!done && due.gt(0)) {
        notices.push({ kind: "payment", room: number, href: href + "/payment",
          detail: name + " · " + pesos(due.toString()) });
      }
      if (stay.status === "PENDING_PAYMENT") continue;
      if (!stay.signedForms.length) notices.push({
        kind: "signed-form", room: number, detail: name, href: href + "#signed-check-in-form",
      });
      if (!done) {
        inHouse += stay.totalGuests;
        hasGuests = true;
      }
      if (done || (stay.checkOutDate && +stay.checkOutDate === +day)) {
        departures.push({ name, room: number, guests: stay.totalGuests, href, done,
          action: done || !due.isZero() || stay.deposits.length ? "View stay" : "Check out", status: done ? "Checked out" : "Due today" });
      } else if (stay.checkOutDate && stay.checkOutDate < day) {
        notices.push({ kind: "checkout", room: number, href, detail: name + " · Due " + iso(stay.checkOutDate) });
      }
    }
    if (hasGuests) occupiedRooms++;

    const tasks = room.cleaningTasks;
    const queue = "/housekeeping?room=" + room.id;
    for (const task of tasks) {
      cleaning++;
      notices.push({ kind: "cleaning", room: number, href: queue,
        detail: (task.bedNumber ? "Bed " + task.bedNumber + " · " : "") + stages[task.stage] });
    }
    if (room.maintenanceReports.length) notices.push({
      kind: "maintenance", room: number, href: queue + "&view=maintenance", detail: "Open maintenance report",
    });
    if (!tasks.length && room.status === "CLEANING") {
      cleaning++;
      notices.push({ kind: "cleaning", room: number, href: "/rooms#room-" + room.id, detail: "Check room status" });
    }
    if (room.status === "MAINTENANCE") maintenance++;
    if (room.status === "OUT_OF_ORDER") outOfOrder++;

    const dorm = room.type === "DORM";
    const group = dorm ? beds : privateRooms;
    const total = dorm ? room.capacityAdults + room.capacityChildren : 1;
    const occupied = dorm ? held : Number(held > 0);
    const unused = Math.max(0, total - occupied);
    const blocked = missingBeds || ["CLEANING", "MAINTENANCE", "OUT_OF_ORDER"].includes(room.status);
    group.total += total;
    group.occupied += occupied;
    const heldForCleaning = blocked ? unused : Math.min(tasks.length, unused);
    group.blocked += heldForCleaning;
    group.free += unused - heldForCleaning;
  }

  for (const booking of bookings) {
    const { next, notReady, overdue, status } = summarize(booking, day);
    const name = booking.leadFirstName + " " + booking.leadLastName;
    const room = booking.room.roomNumber;
    const href = "/reservations/" + booking.id;
    if (overdue || notReady) {
      notices.push({ kind: overdue ? "missed" : "conflict", room, href,
        detail: name + (+booking.arrival === +day ? " · Today" : " · " + iso(booking.arrival)) });
    }
    if (+booking.arrival !== +day) continue;
    const done = status === "CHECKED_IN" || status === "CHECKED_OUT";
    const pending = status === "PENDING_PAYMENT";
    arrivals.push({
      name, room, guests: booking.guestCount, href: next?.href ?? href, done,
      status: done ? "Arrived" : pending ? "Pending" : notReady ? "Room blocked" : "Expected",
      action: !next ? "Review" : done ? "View stay" : pending ? "Payment" : "Check in",
    });
  }

  const priority = { checkout: 0, missed: 1, conflict: 2, payment: 3, maintenance: 4, "signed-form": 5, cleaning: 6 };
  const unfinishedFirst = (a: Movement, b: Movement) => Number(a.done) - Number(b.done);
  const counterPayments = payments.filter(p => p.status !== "VOIDED" && !isOtaPrepayment(p.method));
  const collected = counterPayments.reduce((sum, p) => sum.plus(p.amount), new Prisma.Decimal(0));
  const counterRefunds = refunds.filter(r => !isOtaPrepayment(r.payment.method));
  const refunded = counterRefunds.reduce((sum, r) => sum.plus(r.payment.amount), new Prisma.Decimal(0));
  return {
    now, cashierShift, inHouse, occupiedRooms, cleaning, maintenance, outOfOrder, privateRooms, beds,
    roomCalendar: buildRoomCalendar(day, rooms, bookings),
    payments, refunded: pesos(refunded.toFixed(2)), refundCount: counterRefunds.length, counterPaymentCount: counterPayments.length, collected: pesos(collected.toFixed(2)),
    arrivals: arrivals.sort(unfinishedFirst), departures: departures.sort(unfinishedFirst),
    notices: notices.sort((a, b) => priority[a.kind] - priority[b.kind]),
  };
}

export type Dashboard = NonNullable<Awaited<ReturnType<typeof getDashboard>>>;
