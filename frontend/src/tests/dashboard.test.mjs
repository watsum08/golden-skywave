import { mockSession } from "./session.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime.js";
import { Prisma } from "@prisma/client";
import { iso, today, pesos } from "../lib/reservations/calendar.ts";

process.env.NODE_ENV = "development";

const db = {
  user: { findUnique: () => ({ id: "desk", level: "RECEPTIONIST" }) },
  $transaction: (reads, options) => {
    assert.equal(options.isolationLevel, "RepeatableRead");
    return Promise.all(reads);
  },
};
const session = mockSession(db);
globalThis.prisma = db;
assert.equal((await import("../lib/prisma.ts")).prisma, db);
const { getDashboard } = await import("../app/dashboard.ts");
const { default: Home } = await import("../app/page.tsx");
const { CebuClock } = await import("../components/layout/cebu-clock.tsx");

const day = n => new Date(+today() + n * 86400000);
const amount = n => new Prisma.Decimal(n);
const stay = (id, status, totalGuests, due) => ({
  id, status, totalGuests, checkInDate: day(-2), checkOutDate: day(due), finalAmount: amount("3200"),
  payments: status === "PENDING_PAYMENT" ? [] : [{ amount: amount("3200") }],
  deposits: [],
  signedForms: [{ id: "scanned" }],
  guests: [{ guest: { firstName: "June", lastName: "Rivera" } }],
});
const room = (number, status, checkIns = [], type = "STANDARD") => ({
  id: "r" + number, roomNumber: number, status, checkIns, type, cleaningTasks: [], maintenanceReports: [],
  capacityAdults: type === "DORM" ? 6 : 2, capacityChildren: 0,
});
const booking = (id, room, offset, attempt) => ({
  id, room, leadFirstName: "Maria", leadLastName: "Reyes", guestCount: 2,
  arrival: day(offset), departure: day(offset + 2), nightlyRate: amount(1500),
  status: attempt ? "CONVERTED" : "CONFIRMED", attempts: attempt ? [attempt] : [],
});
const payment = (id, value, method = "CASH") => ({
  id, amount: amount(value), checkInId: "paid", method, paidAt: new Date(),
  receiptNumber: "GSW-" + id, checkIn: { room: { roomNumber: "301" } },
});

test("the dashboard distinguishes corrected receipts from collections and refunds", async () => {
  setup([], [], [
    { ...payment("voided", "400.00"), status: "VOIDED" },
    { ...payment("refunded", "200.00"), status: "REFUNDED" },
    { ...payment("paid", "100.00"), status: "PAID" },
  ], [{ payment: payment("cash-refund", "200.00") }, { payment: payment("ota-refund", "500.00", "AGODA_PREPAID") }]);
  const data = await getDashboard();
  assert.equal(data.collected, pesos("300.00"));
  assert.equal(data.refunded, pesos("200.00"));
  assert.equal(data.payments.length, 3);
});

test("the dashboard shows OTA prepayments separately from front desk collections", async () => {
  setup([], [], [payment("desk", "200.00"), payment("ota", "350.00", "AGODA_PREPAID")]);
  const dashboard = await getDashboard();
  assert.equal(dashboard.collected, pesos("200.00"));
  assert.equal(dashboard.counterPaymentCount, 1);
  assert.equal(dashboard.payments.length, 2);
});

test("the Cebu header clock shows the local weekday across midnight", () => {
  const clockAt = date => renderToStaticMarkup(createElement(CebuClock, { initialTime: Date.parse(date) }));
  assert.match(clockAt("2026-12-16T15:59:00Z"), /Wed, Dec 16, 2026/);
  assert.match(clockAt("2026-12-16T16:00:00Z"), /Thu, Dec 17, 2026/);
});

function setup(rooms = [], bookings = [], payments = [], refunds = []) {
  db.paymentCorrection = { findMany: () => refunds };
  db.cashierShift = { findFirst: () => null };
  db.room = { findMany: () => rooms };
  db.reservation = { findMany: () => bookings };
  db.payment = { findMany: () => payments };
}

async function render() {
  return renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: {} }, await Home()));
}

test("dashboard links staff to opening the drawer or viewing the active shift", async () => {
  setup();
  const closed = await render();
  assert.match(closed, /Open a cashier shift/);
  assert.match(closed, /href="\/cashier"[^>]*>Open shift/);

  db.cashierShift.findFirst = ({ where }) => {
    assert.deepEqual(where, { closedAt: null });
    return { openedAt: new Date("2026-12-14T00:00:00Z"), openedBy: { firstName: "Martina", lastName: "Martinez" } };
  };
  const active = await render();
  assert.match(active, /Cashier shift is open/);
  assert.match(active, /Opened by Martina Martinez/);
  assert.match(active, /href="\/cashier"[^>]*>View shift/);
  assert.doesNotMatch(active, /Open a cashier shift/);
});

test("Cebu midnight uses date-only bookings and half-open timestamp ranges for actual departures and paid receipts", async () => {
  const during = { gte: new Date("2026-12-31T16:00:00Z"), lt: new Date("2027-01-01T16:00:00Z") };
  db.room = { findMany: ({ select }) => {
    assert.deepEqual(select.checkIns.where.OR, [
      { status: { in: ["CHECKED_IN", "PENDING_PAYMENT"] } },
      { status: "CHECKED_OUT", actualCheckOutAt: during },
    ]);
    return [];
  } };
  db.reservation = { findMany: ({ where }) => {
    assert.deepEqual(where.OR[0], { status: "CONVERTED", arrival: new Date("2027-01-01") });
    assert.equal(where.OR[1].status, "CONFIRMED");
    assert.deepEqual(where.OR[1].OR[0], { arrival: { lt: new Date("2027-01-08") } });
    return [];
  } };
  db.payment = { findMany: ({ where }) => {
    assert.deepEqual(where, { paidAt: during });
    return [payment("1", "199.90"), payment("2", "0.11")];
  } };
  db.paymentCorrection = { findMany: ({ where }) => {
    assert.deepEqual(where, { kind: "REFUNDED", createdAt: during });
    return [];
  } };
  assert.equal((await getDashboard(during.gte)).collected, pesos("200.01"));
});

test("private rooms count once, dorms by bed, pending holds capacity, checked-out and blocked units stay separate", async () => {
  setup([
    room("101", "OCCUPIED", [stay("due", "CHECKED_IN", 2, 0)]),
    room("102", "AVAILABLE", [stay("early", "CHECKED_OUT", 1, 2)]),
    room("103", "CLEANING"), room("104", "MAINTENANCE"),
    room("201", "OCCUPIED", [stay("late", "CHECKED_IN", 2, -1), stay("pending", "PENDING_PAYMENT", 1, 0)], "DORM"),
    room("202", "OUT_OF_ORDER", [], "DORM"),
  ]);
  const d = await getDashboard();
  assert.deepEqual(d.privateRooms, { total: 4, occupied: 1, free: 1, blocked: 2 });
  assert.deepEqual(d.beds, { total: 12, occupied: 3, free: 3, blocked: 6 });
  assert.equal(d.inHouse, 4);
  assert.equal(d.occupiedRooms, 2);
  assert.deepEqual([d.cleaning, d.maintenance, d.outOfOrder], [1, 1, 1]);
  assert.deepEqual(d.departures.map(row => row.status), ["Due today", "Checked out"]);
  assert.deepEqual(d.notices.map(row => row.href), [
    "/check-ins/late", "/check-ins/pending/payment", "/rooms#room-r103",
  ]);
});

test("dorm beds in cleaning hold physical capacity and block an arrival that cannot fit", async () => {
  const dorm = room("301", "OCCUPIED", [{ ...stay("group", "CHECKED_IN", 3, 1),
    guests: [1, 3, 5].map(bedNumber => ({ bedNumber })) }], "DORM");
  dorm.cleaningTasks.push({ bedNumber: 2, stage: "CLEANING" }, { bedNumber: 4, stage: "INSPECTION" });
  setup([dorm], [booking("today", dorm, 0)]);
  const d = await getDashboard();
  assert.deepEqual(d.beds, { total: 6, occupied: 3, free: 1, blocked: 2 });
  assert.equal(d.cleaning, 2);
  assert.equal(d.arrivals[0].status, "Room blocked");
  assert.ok(d.notices.some(n => n.detail.includes("Bed 4") && n.detail.includes("inspection")));
});

test("prioritize unfinished arrivals, flag blocked and missed bookings and only show a linked pending payment once", async () => {
  const paid = stay("paid", "CHECKED_IN", 2, 1);
  const pending = stay("pending", "PENDING_PAYMENT", 2, 1);
  const rooms = [room("101", "OCCUPIED", [paid]), room("201", "OCCUPIED", [pending]),
    room("301", "AVAILABLE"), room("302", "MAINTENANCE")];
  setup(rooms, [
    booking("converted", rooms[0], 0, paid), booking("hold", rooms[1], 0, pending),
    booking("ready", rooms[2], 0), booking("miss", rooms[2], -2),
    booking("blocked", rooms[0], 0), booking("future", rooms[3], 2),
  ], [payment("12", "100")]);
  const d = await getDashboard();
  assert.deepEqual(d.arrivals.map(row => row.status), ["Pending", "Expected", "Room blocked", "Arrived"]);
  assert.deepEqual(d.notices.map(row => row.kind), ["missed", "conflict", "conflict", "payment"]);
  const html = await render();
  for (const href of ["/guests?status=in-house", "/check-ins/new?reservationId=ready", "/reservations/blocked",
    "/check-ins/paid", "/check-ins/pending/payment", "/check-ins/paid/receipt/12", "/reservations/miss"]) {
    assert.ok(html.includes('href="' + href + '"'), href);
  }
});

test("empty property displays clear empty states without invalid percentages", async () => {
  setup();
  const html = await render();
  for (const phrase of ["No arrivals today", "No departures today", "No payments received today", "No outstanding alerts"])
    assert.ok(html.includes(phrase));
  assert.doesNotMatch(html, /NaN|Infinity/);
});

test("the dashboard links missing signed forms to Stay Details after check-in and clears them after upload", async () => {
  const inHouse = { ...stay("active", "CHECKED_IN", 1, 1), signedForms: [] };
  const departed = { ...stay("departed", "CHECKED_OUT", 1, 0), signedForms: [] };
  const pending = { ...stay("pending", "PENDING_PAYMENT", 1, 1), signedForms: [] };
  setup([room("101", "OCCUPIED", [inHouse]), room("102", "AVAILABLE", [departed]),
    room("103", "OCCUPIED", [pending])]);
  const notices = async () => (await getDashboard()).notices.filter(notice => notice.kind === "signed-form");
  assert.deepEqual((await notices()).map(n => n.href), [
    "/check-ins/active#signed-check-in-form", "/check-ins/departed#signed-check-in-form",
  ]);
  const html = await render();
  assert.match(html, /Signed check-in form missing/);
  assert.match(html, /href="\/check-ins\/active#signed-check-in-form"/);
  inHouse.signedForms.push({ id: "scan" });
  assert.deepEqual((await notices()).map(n => n.room), ["102"]);
});

test("the seven-day room calendar separates private rooms and dorm beds and uses checkout-exclusive occupancy", async () => {
  const arriving = { ...stay("arriving", "CHECKED_IN", 2, 1), checkInDate: day(0) };
  const due = room("201", "OCCUPIED", [arriving]);
  const done = room("202", "AVAILABLE", [stay("departed", "CHECKED_OUT", 1, 1)]);
  const dorm = room("302", "OCCUPIED", [stay("late", "CHECKED_IN", 1, -1), stay("held", "PENDING_PAYMENT", 2, 2)], "DORM");
  setup([due, done, dorm], [
    booking("converted", due, 0, arriving), booking("changeover", due, 1), booking("future-beds", dorm, 2),
    { ...booking("cancelled", done, 1), status: "CANCELLED" }, booking("missed", done, -1),
  ]);
  const { roomCalendar } = await getDashboard();
  const { days } = roomCalendar;
  assert.deepEqual(roomCalendar.capacity, { rooms: 2, beds: 6 });
  assert.equal(days.length, 7);
  assert.equal(days[6].date, iso(day(6)));
  assert.deepEqual(days[0].arrivals.map(row => row.href), ["/check-ins/arriving"]);
  assert.deepEqual(days[0].occupied, { rooms: 1, beds: 3 });
  assert.deepEqual(days[0].departures.map(row => row.href), ["/check-ins/departed", "/check-ins/late"]);
  assert.deepEqual(days[0].turnover, { rooms: 0, beds: 1 });
  assert.deepEqual(days[1].arrivals.map(row => row.href), ["/reservations/changeover"]);
  assert.deepEqual(days[1].turnover, { rooms: 1, beds: 0 });
  assert.equal(days[1].overnight.some(row => row.href === "/check-ins/arriving"), false);
  assert.deepEqual(days[2].turnover, { rooms: 0, beds: 2 });
  assert.deepEqual(days[2].occupied, { rooms: 1, beds: 3 });
  assert.deepEqual(days[4].occupied, { rooms: 0, beds: 1 });
  const html = await render();
  assert.match(html, /7-day room calendar/);
  assert.match(html, /Projected overnight stays/);
  assert.match(html, /Housekeeping queue/);
});

test("anonymous and viewer access are redirected before querying dashboard data", async t => {
  const original = db.user;
  const cookies = [...session.jar];
  t.after(() => {
    db.user = original;
    for (const [key, value] of cookies) session.jar.set(key, value);
  });
  db.room = { findMany: () => assert.fail("restricted dashboard queried") };
  db.user = { findUnique: () => ({ level: "VIEWER" }) };
  await assert.rejects(getDashboard(), e => e.digest.includes("/login"));
  session.jar.clear();
  db.user = { findUnique: () => assert.fail("anonymous user queried") };
  await assert.rejects(render(), e => e.digest.includes("/login"));
});

test("an in-house balance shows only the amount still owed and keeps the guest in occupancy", async () => {
  const active = stay("unsettled", "CHECKED_IN", 1, 0);
  active.payments = [{ amount: amount(3000) }, { amount: amount(150) }];
  setup([room("201", "OCCUPIED", [active])]);
  const d = await getDashboard();
  assert.equal(d.inHouse, 1);
  assert.equal(d.notices[0].href, "/check-ins/unsettled/payment");
  assert.match(d.notices[0].detail, /50\.00/);
  assert.equal(d.departures[0].action, "View stay");
});
