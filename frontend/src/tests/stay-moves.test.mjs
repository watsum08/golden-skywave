import assert from "node:assert/strict";
import { test } from "node:test";
import { Prisma } from "@prisma/client";
import { mockSession } from "./session.mjs";

process.env.NODE_ENV = "development";
const db = {};
const { events } = mockSession(db);
globalThis.prisma = db;

const { moveStayAction } = await import("../app/check-ins/[checkInId]/move-actions.ts");
const { loadReceipt } = await import("../lib/receipts.ts");
const { today } = await import("../lib/reservations/calendar.ts");

function setup(dorm = false) {
  events.length = 0;
  const type = dorm ? "DORM" : "STANDARD";
  const name = dorm ? "Mixed Dorm" : "Double room";
  const from = { id: "from", roomNumber: "301", type, name, status: "OCCUPIED" };
  const to = { id: "to", roomNumber: "302", type, name, status: "AVAILABLE", reservations: [] };
  const stay = {
    id: "stay", roomId: from.id, status: "CHECKED_IN", totalGuests: 2,
    checkInDate: today(), updatedAt: new Date("2026-01-01"),
    checkOutDate: new Date(+today() + 3 * 86_400_000),
    guests: [{ id: "first", bedNumber: dorm ? 1 : null }, { id: "second", bedNumber: dorm ? 2 : null }],
  };
  const tasks = [];
  const payment = { receiptRoomNumber: null, method: "CREDIT_CARD", folioLines: [] };
  const lookup = id => id === from.id ? from : to;
  const room = row => ({
    ...row, capacityAdults: dorm ? 9 : 2, capacityChildren: 0, baseRatePerNight: new Prisma.Decimal(1500),
    checkIns: stay.roomId === row.id ? [stay] : [], cleaningTasks: tasks.filter(task => task.roomId === row.id),
  });
  Object.assign(db, {
    user: { findUnique: () => ({ id: "staff", level: "RECEPTIONIST" }) },
    $transaction: callback => callback(db),
    $queryRaw: () => [{}],
    room: {
      findMany: () => [room(to)],
      findUniqueOrThrow: ({ where }) => room(lookup(where.id)),
      update: ({ where, data }) => Object.assign(lookup(where.id), data),
    },
    checkIn: {
      findUnique: () => ({ roomId: stay.roomId }),
      findUniqueOrThrow: () => ({ ...stay, room: room(lookup(stay.roomId)) }),
      update: ({ data }) => Object.assign(stay, data, { updatedAt: new Date() }),
    },
    checkInGuest: { update: ({ where, data }) => Object.assign(stay.guests.find(guest => guest.id === where.id), data) },
    cleaningTask: { createMany: ({ data }) => tasks.push(...data) },
    payment: {
      updateMany: ({ data }) => { if (!payment.receiptRoomNumber) Object.assign(payment, data); },
      findFirst: () => ({ ...payment, checkIn: { room: room(lookup(stay.roomId)) } }),
    },
  });
  const act = (changes = {}) => {
    const form = new FormData();
    for (const [key, value] of Object.entries({
      checkInId: stay.id, destination: to.id, version: stay.updatedAt.toISOString(),
      reason: "Maintenance issue", ...changes,
    })) form.set(key, value);
    return moveStayAction("", form);
  };
  return { from, to, stay, tasks, payment, act };
}

test("a private room move queues cleaning and keeps the original receipt room", async () => {
  const { from, to, stay, tasks, act } = setup();
  const originalVersion = stay.updatedAt.toISOString();
  await assert.rejects(act(), /NEXT_REDIRECT/);
  assert.equal(stay.roomId, to.id);
  assert.equal(from.status, "CLEANING");
  assert.equal(to.status, "OCCUPIED");
  assert.deepEqual(tasks, [{ roomId: from.id, checkInId: stay.id, bedNumber: 0 }]);
  assert.equal((await loadReceipt(stay.id, "payment")).checkIn.room.roomNumber, from.roomNumber);
  assert.equal(events[0].actorId, "staff");
  assert.match(events[0].reason, /301 → Room 302.*\nMaintenance issue/);
  assert.match(await act({ version: originalVersion }), /stay changed/);
  assert.equal(tasks.length, 1);
});

test("moving a single guest within a dorm dirties only the vacated bed", async () => {
  const { from, stay, tasks, payment, act } = setup(true);
  assert.match(await act({ destination: from.id, guest: "first", "bed-first": "2" }), /ready bed/);
  await assert.rejects(act({ destination: from.id, guest: "first", "bed-first": "3" }), /NEXT_REDIRECT/);
  assert.deepEqual(stay.guests.map(guest => guest.bedNumber), [3, 2]);
  assert.deepEqual(tasks.map(task => task.bedNumber), [1]);
  assert.equal(from.status, "OCCUPIED");
  assert.equal(payment.receiptRoomNumber, null);
});

test("a later reservation blocks the move for the full remaining stay", async () => {
  const { from, to, stay, tasks, act } = setup();
  to.reservations.push({ arrival: new Date(+today() + 86_400_000), departure: stay.checkOutDate, guestCount: 1 });
  assert.match(await act(), /no longer available/);
  assert.equal(stay.roomId, from.id);
  assert.equal(tasks.length, 0);
});

test("cross-dorm moves preserve dorm category and require distinct destination beds", async () => {
  const { to, stay, tasks, act } = setup(true);
  to.name = "Female Dorm";
  assert.match(await act({ "bed-first": "3", "bed-second": "4" }), /no longer available/);
  to.name = "Mixed Dorm";
  assert.match(await act({ "bed-first": "3", "bed-second": "3" }), /different ready bed/);
  await assert.rejects(act({ "bed-first": "3", "bed-second": "4" }), /NEXT_REDIRECT/);
  assert.equal(stay.roomId, to.id);
  assert.deepEqual(stay.guests.map(guest => guest.bedNumber), [3, 4]);
  assert.deepEqual(tasks.map(task => task.bedNumber), [1, 2]);
});
