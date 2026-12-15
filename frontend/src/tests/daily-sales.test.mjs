import { test } from "node:test";
import assert from "node:assert/strict";
import { Prisma } from "@prisma/client";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime.js";
import { priceCharge } from "../lib/billing.ts";
import { cebuBusinessDay, dailySales } from "../lib/daily-sales.ts";
import { iso, today } from "../lib/reservations/calendar.ts";
import { mockSession } from "./session.mjs";

const decimal = value => new Prisma.Decimal(value);
const at = time => new Date(time);
const day = cebuBusinessDay("2026-12-14");
const line = (id, input) => Object.fromEntries(Object.entries({
  id, checkInId: "stay", kind: "ROOM", ...priceCharge({ quantity: 1, taxMode: "INCLUSIVE", ...input }),
}).map(([key, value]) => [key, typeof value === "string" && /^\d+\.\d{2}$/.test(value) ? decimal(value) : value]));
const payment = (id, folioLine, fields = {}) => ({
  id, checkInId: "stay", amount: folioLine.amount, method: "CASH", status: "PAID", receiptNumber: id,
  paidAt: day.start, folioLines: [folioLine], correction: null, ...fields,
});

test("Cebu business days include local midnight and exclude the next midnight", () => {
  assert.equal(day.start.toISOString(), "2026-12-13T16:00:00.000Z");
  assert.equal(day.end.toISOString(), "2026-12-14T16:00:00.000Z");
  assert.throws(() => cebuBusinessDay("2026-02-31"));
  const charge = line("base", { rate: "112.00" });
  const report = dailySales(day, [
    payment("before", charge, { paidAt: at("2026-12-13T15:59:59.999Z") }),
    payment("start", charge),
    payment("end", charge, { paidAt: day.end }),
  ], [], []);
  assert.deepEqual(report.entries.map(entry => entry.payment.id), ["start"]);
});

test("mixed eligibility reconciles from saved lines while OTA and desk totals stay distinct", () => {
  const mixed = line("mixed", { rate: "1350.00", guests: 2, seniors: 1 });
  const ota = line("ota", { rate: "112.00" });
  const report = dailySales(day, [payment("cash", mixed), payment("online", ota, { method: "AGODA_PREPAID" })], [], [
    { kind: "PAYMENT", sourceId: "cash", shiftId: "shift-a" },
    { kind: "DEPOSIT_TAKEN", sourceId: "lock", shiftId: "shift-a" },
  ]);
  const { net } = report;
  assert.equal(net.exempt.toFixed(2), "482.14");
  assert.equal(net.vat.toFixed(2), "84.32");
  assert.equal(net.senior.toFixed(2), "120.54");
  assert.equal(net.vatRemoved.toFixed(2), "72.32");
  assert.ok(net.vatable.plus(net.vat).plus(net.exempt).eq(net.amount));
  assert.equal(report.deskNet.toFixed(2), "1157.14");
  assert.equal(report.otaNet.toFixed(2), "112.00");
  assert.equal(report.entries[0].shiftId, "shift-a");
});

test("a later refund reverses the original values even after the lines are paid again", () => {
  const charge = line("original", { rate: "224.00" });
  const issued = payment("old", charge, {
    paidAt: at("2026-12-12T10:00:00Z"), status: "REFUNDED", folioLines: [],
    correction: { kind: "REFUNDED", createdAt: day.start, originalLineIds: [charge.id] },
  });
  const report = dailySales(day, [issued, payment("replacement", charge)], [charge], []);
  assert.deepEqual(report.entries.map(entry => entry.kind), ["REFUND", "PAYMENT"]);
  assert.equal(report.byKind.PAYMENT.vat.toFixed(2), "24.00");
  assert.equal(report.byKind.REFUND.vat.toFixed(2), "24.00");
  assert.ok(report.net.amount.isZero());
  assert.ok(report.net.vat.isZero());
  const issuedDay = dailySales(cebuBusinessDay("2026-12-12"), [issued], [charge], []);
  assert.equal(issuedDay.net.amount.toFixed(2), "224.00");
});

test("legacy and missing receipt lines stay unclassified, including voids without shift entries", () => {
  const current = line("charge", { rate: "112.00" });
  const legacy = { ...current, id: "legacy", kind: "LEGACY", taxMode: "UNCONFIRMED", vat: decimal(0) };
  const voided = payment("voided", current, {
    paidAt: at("2026-12-12T10:00:00Z"), status: "VOIDED", folioLines: [],
    correction: { kind: "VOIDED", createdAt: day.start, originalLineIds: ["missing"] },
  });
  const report = dailySales(day, [voided, payment("legacy", legacy)], [], []);
  assert.equal(report.byKind.PAYMENT.unclassified.toFixed(2), "112.00");
  assert.equal(report.byKind.VOID.unclassified.toFixed(2), "112.00");
  assert.ok(report.net.vat.isZero());
  assert.ok(report.net.amount.isZero());
  assert.equal(report.entries.find(entry => entry.kind === "VOID").shiftId, undefined);
});

test("the report page links receipts to cashier shifts and restricts access to supervisors", async () => {
  process.env.NODE_ENV = "development";
  const date = iso(today());
  const { start, end } = cebuBusinessDay(date);
  const charge = line("room-charge", { rate: "112.00" });
  const actor = { id: "staff", level: "MANAGER" };
  let reads = 0;
  const db = {
    user: { findUnique: () => actor },
    $transaction: (read, options) => {
      assert.equal(options.isolationLevel, "RepeatableRead");
      reads++;
      return read(db);
    },
    payment: { findMany: ({ where, select }) => {
      assert.deepEqual(where.OR[0].paidAt, { gte: start, lt: end });
      assert.deepEqual(where.OR[1].correction.is.createdAt, { gte: start, lt: end });
      assert.deepEqual(select.checkIn.select.guests.orderBy[0], { isPrimaryGuest: "desc" });
      assert.equal(select.checkIn.select.guests.take, 1);
      return [
        payment("GSW-RECEIPT", charge, { paidAt: start, checkIn: {
          room: { roomNumber: "301" }, guests: [{ guest: { id: "john", firstName: "John", lastName: "Smith" } }],
        } }),
        payment("GSW-OTA", charge, { paidAt: start, checkIn: { room: { roomNumber: "302" }, guests: [] }, method: "BOOKING_COM_PREPAID" }),
      ];
    } },
    cashierMovement: { findMany: () => [
      { kind: "PAYMENT", sourceId: "GSW-RECEIPT", shiftId: "shift-1", method: "CASH", amount: decimal(112), recordedAt: start },
      { kind: "DEPOSIT_TAKEN", sourceId: "lock", shiftId: "shift-1", method: "CASH", amount: decimal(100), recordedAt: start },
    ] },
    cashierShift: { findMany: () => [{ id: "shift-1", openedAt: start, closedAt: null }] },
  };
  mockSession(db);
  globalThis.prisma = db;
  const { default: SalesPage } = await import("../app/cashier/sales/page.tsx");
  const props = { searchParams: Promise.resolve({ date }) };
  const rendered = await SalesPage(props);
  const html = renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: {} }, rendered));
  assert.match(html, /Download PDF/);
  assert.match(html, /> Print<\/button>/);
  assert.match(html, new RegExp(`Report for <time dateTime="${date}">`));
  assert.match(html, /Generated <time dateTime="[^"]+">[^<]+ Cebu time<\/time>/);
  assert.match(html, /\/check-ins\/stay\/receipt\/GSW-RECEIPT/);
  assert.match(html, /GSW-RECEIPT<\/a><\/td><td><a[^>]+href="\/guests\/john">John Smith<\/a><\/td>/);
  assert.match(html, /GSW-OTA<\/a><\/td><td>—<\/td>/);
  assert.match(html, /\/cashier\?shift=shift-1/);
  assert.match(html, /Booking\.com prepaid/);
  assert.match(html, /₱212\.00/);
  actor.level = "RECEPTIONIST";
  await assert.rejects(SalesPage(props), error => error.digest?.startsWith("NEXT_REDIRECT"));
  assert.equal(reads, 1);
});
