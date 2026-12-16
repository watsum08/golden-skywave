import { mockSession } from "./session.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { dateOnly, iso, peakGuests, stayWindow, today } from "../lib/reservations/calendar.ts";
import { reservationConfirmation } from "../lib/reservations/confirmation.ts";

const require = createRequire(import.meta.url);
process.env.NODE_ENV = "development";

require("next/cache").revalidatePath = () => {};
const db = {};
const session = mockSession(db);
globalThis.prisma = db;
assert.equal((await import("../lib/prisma.ts")).prisma, db);
const { saveBooking, releaseBooking, searchRooms, sendBookingConfirmation } = await import("../app/reservations/actions.ts");
const { createCheckInAction, findCheckInReservation } = await import("../app/check-ins/new/actions.ts");
const { cancelPendingStayAction, checkOutStayAction, confirmDormBeds } = await import("../app/check-ins/[checkInId]/actions.ts");
const { postCharge } = await import("../app/check-ins/[checkInId]/folio-actions.ts");
const { changeDeposit } = await import("../app/check-ins/[checkInId]/deposits.ts");
const { changeKeycardDeposit } = await import("../app/check-ins/[checkInId]/keycard-deposits.ts");
const { recordPaymentAction } = await import("../app/check-ins/[checkInId]/payment/actions.ts");
const { correctPayment } = await import("../app/check-ins/[checkInId]/payment/corrections.ts");
const { openCashierShift, closeCashierShift, reviewCashierShift } = await import("../app/cashier/actions.ts");
const { drawerTotals } = await import("../lib/cashier-balance.ts");
const { lockRooms, inventoryTransaction } = await import("../lib/reservations/inventory.ts");

const day = n => new Date(+today() + n * 86400000);
const form = values => {
  const body = new FormData();
  for (const [key, value] of Object.entries(values)) body.set(key, value);
  return body;
};
const redirected = (promise, path) => assert.rejects(promise, e =>
  String(e.digest).startsWith("NEXT_REDIRECT;") && e.digest.includes(";" + path + ";"));

function setup() {
  const room = {
    cleaningTasks: [], checkIns: [], _count: { internalNotes: 0 },
    id: "room", roomNumber: "101", type: "STANDARD", capacityAdults: 2,
    capacityChildren: 0, status: "AVAILABLE", baseRatePerNight: new Prisma.Decimal(100),
  };
  const state = { room, bookings: [], stays: [], events: [], corrections: [], expired: false, movements: [],
    shift: { id: "shift", openedById: "desk", openingCash: new Prisma.Decimal(0), closedAt: null, version: 0 } };
  const drawerFind = ({ where }) => state.shift?.id === where.id ? state.shift : null;
  Object.assign(db, {
    $transaction: fn => fn(db),
    $queryRaw: (query, ...values) => query.join("").includes('FROM "CashierShift"')
      ? state.shift && !state.shift.closedAt && (!values[0] || state.shift.id === values[0]) ? [{ id: state.shift.id }] : []
      : [{ id: room.id }],
    cashierShift: {
      create: ({ data }) => (state.shift = { ...data, id: "shift", version: 0, closedAt: null,
        openingCash: new Prisma.Decimal(data.openingCash) }),
      findUniqueOrThrow: args => ({ ...drawerFind(args), movements: state.movements }),
      update: ({ where, data }) => {
        const shift = drawerFind({ where });
        return Object.assign(shift, data.version ? { version: shift.version + data.version.increment } : data);
      },
    },
    cashierMovement: {
      create: ({ data }) => state.movements.push(data),
      findUnique: ({ where: { kind_sourceId } }) => state.movements.find(m => m.kind === kind_sourceId.kind &&
        m.sourceId === kind_sourceId.sourceId) ?? null,
    },
    user: { findUnique: () => ({ id: "desk", level: "RECEPTIONIST" }) },
    room: {
      findUnique: ({ select } = {}) => {
        if (!select?.reservations) return room;
        const { where } = select.reservations;
        return { ...room, reservations: state.bookings.filter(booking => booking.roomId === room.id &&
          booking.status === where.status && booking.arrival <= where.arrival.lte && booking.departure > where.departure.gt) };
      },
      findUniqueOrThrow: () => room,
      update: ({ data }) => Object.assign(room, data),
      findMany: ({ where, include }) => where.status.notIn.includes(room.status) ? [] : [{
        ...room,
        reservations: state.bookings.filter(b => b.status === include.reservations.where.status &&
          b.id !== include.reservations.where.id?.not),
        checkIns: state.stays.filter(s => include.checkIns.where.status.in.includes(s.status)),
      }],
    },
    cleaningTask: { createMany: ({ data }) => room.cleaningTasks.push(...data) },
    reservation: {
      findUnique: ({ where }) => state.bookings.find(b =>
        where.id ? b.id === where.id : where.confirmationCode ? b.confirmationCode === where.confirmationCode :
          b.requestId === where.requestId),
      findUniqueOrThrow: opts => db.reservation.findUnique(opts),
      findFirst: ({ where }) => state.bookings.find(b => b.requestHash === where.requestHash && b.status === where.status),
      create: ({ data }) => {
        const b = { status: "CONFIRMED", ...data, id: state.bookings.length ? "replacement" : "booking", version: 1 };
        state.bookings.push(b);
        state.events.push(data.events.create);
        return b;
      },
      update: ({ where, data }) => {
        const b = db.reservation.findUnique({ where });
        assert.equal(where.version, b.version);
        state.events.push(data.events.create);
        return Object.assign(b, data);
      },
    },
    checkIn: {
      aggregate: () => ({ _sum: { totalGuests: 0 } }),
      findUniqueOrThrow: ({ where, select }) => {
        const stay = state.stays.find(s => s.id === where.id);
        if (!stay) return;
        if (select?._count) return { ...stay, room, _count: { folioLines: stay.folioLines.length, deposits: stay.deposits.length } };
        if (select?.deposits) return { ...stay, deposits: stay.deposits.filter(d => d.status === "HELD"),
          keycardDeposits: (stay.keycardDeposits ?? []).filter(d => !d.returnedAt) };
        if (select?.payments?.where?.status)
          return { ...stay, payments: stay.payments.filter(p => !p.status || p.status === select.payments.where.status),
            ...(select?.folioLines?.where && { folioLines: stay.folioLines.filter(l => !l.paymentId) }) };
        if (select?.folioLines?.where) return { ...stay, folioLines: stay.folioLines.filter(l => !l.paymentId) };
        return stay;
      },
      findUnique: opts => db.checkIn.findUniqueOrThrow(opts),
      findFirst: ({ where } = {}) => state.stays.find(s => s.status !== "CANCELLED" &&
        (!where?.reservationId || where.reservationId === s.reservationId)),
      create: ({ data }) => {
        const stay = { ...data, room, guests: data.guests.create.map((guest, index) => ({ ...guest, id: "guest" + index })),
          id: "stay" + state.stays.length, payments: [], deposits: [], keycardDeposits: [] };
        stay.folioLines = [{ id: "line0", ...data.folioLines.create }];
        state.stays.push(stay);
        return stay;
      },
      update: ({ where, data }) => {
        const stay = db.checkIn.findUnique({ where });
        for (const [key, value] of Object.entries(data)) {
          if (key === "folioLines") stay.folioLines.push({ id: "line" + stay.folioLines.length, ...value.create });
          else stay[key] = value?.increment ? stay[key].plus(value.increment) : value;
        }
        return stay;
      },
    },
    keycardDeposit: {
      create: ({ data }) => {
        const stay = state.stays.find(s => s.id === data.checkInId);
        const deposit = { ...data, id: "keycard" + (stay.keycardDeposits.length + 1), amount: new Prisma.Decimal(data.amount), returnedAt: null };
        stay.keycardDeposits.push(deposit);
        return deposit;
      },
      findFirst: ({ where }) => {
        const stay = state.stays.find(s => s.id === where.checkInId);
        const deposit = stay.keycardDeposits.find(d => d.id === where.id && !d.returnedAt);
        return deposit && { ...deposit, payments: stay.payments.filter(p => p.keycardDepositId === deposit.id && p.status === "PAID") };
      },
      update: ({ where, data }) => Object.assign(state.stays.flatMap(s => s.keycardDeposits).find(d => d.id === where.id), data),
    },
    payment: {
      create: ({ data }) => {
        const stay = state.stays.find(s => s.id === data.checkInId);
        const id = "receipt" + (stay.payments.length + 1);
        const payment = { status: "PAID", ...data, id };
        stay.payments.push(payment);
        for (const line of [data.folioLines.connect].flat()) stay.folioLines.find(l => l.id === line.id).paymentId = id;
        return payment;
      },
      count: ({ where }) => {
        const stay = state.stays.find(s => s.id === where.checkInId);
        return state.corrections.filter(c => stay.payments.some(p => p.id === c.paymentId)).length;
      },
      update: ({ where, data }) => Object.assign(state.stays.flatMap(s => s.payments).find(p => p.id === where.id), data),
      findFirst: ({ where }) => {
        const stay = state.stays.find(s => s.id === where.checkInId);
        if (where.id) {
          const payment = stay.payments.find(p => p.id === where.id);
          return payment && { ...payment, checkIn: stay, folioLines: stay.folioLines.filter(l => l.paymentId === payment.id) };
        }
        const line = stay.folioLines.find(l => l.id === where.folioLines.some.id);
        const payment = stay.payments.find(p => p.id === line?.paymentId &&
          p.status === where.status && p.method === where.method &&
          p.referenceNumber === where.referenceNumber && p.receivedById === where.receivedById);
        return payment && { ...payment, folioLines: payment.folioLines.connect };
      },
    },
    paymentCorrection: { create: ({ data }) => state.corrections.push(data) },
    folioLine: { updateMany: ({ where, data }) => {
      const stay = state.stays.find(s => s.id === where.checkInId);
      const lines = stay.folioLines.filter(l => l.paymentId === where.paymentId && where.id.in.includes(l.id));
      lines.forEach(line => Object.assign(line, data));
      return { count: lines.length };
    } },
    idUploadSession: {
      findUnique: () => ({ token: "upload", createdAt: new Date(), idFrontFileKey: "front", idBackFileKey: "back",
        expiresAt: day(state.expired ? -1 : 1) }),
      deleteMany: () => ({}),
    },
    guest: { findFirst: () => null, create: () => ({ id: "guest" }) },
  });
  return state;
}

const booking = () => ({
  requestId: randomUUID(), roomId: "room", arrival: iso(day(0)), departure: iso(day(2)),
  guestCount: "1", rate: "100.00", subtotal: "200.00", leadFirstName: "Test",
  leadLastName: "Guest", phone: "123", email: "", source: "DIRECT",
});
const confirm = data => redirected(saveBooking(undefined, "", form(data)), "/reservations/booking");
const privateDeposit = { securityDepositConfirmed: "on", securityDepositAmount: "1000.00", expectedCashierId: "desk" };
const cashConfirmation = { cashReceivedConfirmed: "on", expectedCashierId: "desk" };
const privateCashDeposit = { ...privateDeposit, ...cashConfirmation };

test("check-in finds a reservation from its confirmation code and requires a desk account", async () => {
  const state = setup();
  await confirm(booking());
  const code = state.bookings[0].confirmationCode;
  const lookup = confirmationCode => findCheckInReservation("", form({ confirmationCode }));
  assert.match(await lookup("123"), /10-character confirmation code/);
  const missing = code.slice(0, -1) + (code.endsWith("F") ? "0" : "F");
  assert.match(await lookup(missing), /No reservation matches/);
  await redirected(lookup(" " + code.toLowerCase() + " "), "/check-ins/new?reservationId=booking");
  await redirected(lookup(" " + code.slice(4).toLowerCase() + " "), "/check-ins/new?reservationId=booking");
  db.user.findUnique = () => ({ level: "HOUSEKEEPING" });
  assert.match(await lookup(code), /front desk/);
});

test("check-in keeps blocked rooms visible and lets reception open the reserved room for its guest", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { default: NewCheckInPage } = await import("../app/check-ins/new/page.tsx");
  const state = setup();
  await confirm(booking());
  const booked = Object.assign(state.bookings[0], { attempts: [] });
  const rooms = [
    { ...state.room, roomNumber: "201", reservations: [booked] },
    { ...state.room, id: "occupied", roomNumber: "202", status: "OCCUPIED", reservations: [] },
    { ...state.room, id: "cleaning", roomNumber: "203", status: "CLEANING", reservations: [] },
    { ...state.room, id: "maintenance", roomNumber: "204", status: "MAINTENANCE", reservations: [] },
    { ...state.room, id: "inactive", roomNumber: "205", status: "OUT_OF_ORDER", reservations: [] },
    { ...state.room, id: "free", roomNumber: "206", reservations: [] },
    { ...state.room, id: "storage", roomNumber: "403", type: "OTHER", capacityAdults: 0, reservations: [] },
  ];
  db.room.findMany = ({ where, include }) => {
    assert.equal(where.status, undefined);
    assert.equal(where.OR, undefined);
    assert.equal(include.reservations.where.status, "CONFIRMED");
    assert.equal(+include.reservations.where.arrival.lte, +day(0));
    assert.equal(+include.reservations.where.departure.gt, +day(0));
    return rooms.filter(room => !where.id || room.id === where.id);
  };
  const render = async params => renderToStaticMarkup(await NewCheckInPage({ searchParams: Promise.resolve(params) }));
  const html = await render({ roomId: booked.roomId });
  const header = html.split("</header>")[0];
  assert.match(header, /<h1[^>]*>Check-in<\/h1>[\s\S]*name="confirmationCode"/);
  assert.match(header, /data-variant="default"[^>]*type="submit"[\s\S]*lucide-search[\s\S]*Find reservation/);
  const roomRow = (number) => (html.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [])
    .find(button => button.includes("Room " + number + " ·"));
  for (const [number, label] of [["201", "Reserved today"], ["202", "Occupied"], ["203", "Cleaning"],
    ["204", "Maintenance"], ["205", "Out of order"], ["403", "Storage"]]) {
    const row = roomRow(number);
    assert.ok(row?.includes(label), label);
    assert.match(row, /^<button[^>]*\bdisabled=""/);
  }
  assert.doesNotMatch(roomRow("206"), /^<button[^>]*\bdisabled=""/);
  const linked = await render({ reservationId: booked.id });
  assert.match(linked, /Reserved room[\s\S]*Room 201/);
  assert.doesNotMatch(linked, /name="confirmationCode"/);
});

test("walk-ins leave ready dorm beds for today's confirmed arrivals", async () => {
  const state = setup();
  Object.assign(state.room, { type: "DORM", capacityAdults: 3, status: "OCCUPIED",
    checkIns: [{ guests: [{ bedNumber: 1 }], totalGuests: 1 }] });
  await confirm({ ...booking(), guestCount: "2", subtotal: "400.00" });
  const walkIn = arrival();
  walkIn.set("guests.0.bedNumber", "2");
  assert.match((await createCheckInAction({}, walkIn)).error, /held for confirmed arrivals/);
  assert.equal(state.stays.length, 0);
});

test("a saved reservation survives email failure and staff can retry without duplicating an accepted send", async t => {
  const state = setup();
  state.room.name = "Double room";
  const auditStart = session.events.length;
  const originalKey = process.env.RESEND_API_KEY;
  const originalSender = process.env.PMS_RECEIPT_FROM;
  process.env.RESEND_API_KEY = "test-key";
  process.env.PMS_RECEIPT_FROM = "Golden Sky Wave <receipts@example.test>";
  t.after(() => {
    if (originalKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = originalKey;
    if (originalSender === undefined) delete process.env.PMS_RECEIPT_FROM;
    else process.env.PMS_RECEIPT_FROM = originalSender;
  });
  let bookingCommitted = false;
  const transaction = db.$transaction;
  db.$transaction = async (run, options) => {
    const result = await transaction(run);
    if (options?.isolationLevel === "Serializable") bookingCommitted = true;
    return result;
  };
  const keys = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(bookingCommitted, true);
    assert.equal(url, "https://api.resend.com/emails");
    const message = JSON.parse(options.body);
    assert.deepEqual(message.to, ["guest@example.test"]);
    assert.match(message.subject, new RegExp(state.bookings[0].confirmationCode));
    assert.match(message.html, /Hi &lt;Test&gt;,/);
    assert.match(message.html, /Quoted accommodation subtotal/);
    assert.match(message.html, /₱200\.00/);
    assert.match(message.text, /Double room/);
    assert.equal(message.reply_to, "info@goldenskywave.com");
    assert.deepEqual(message.attachments.map(a => a.content_id), ["golden-sky-wave-email-logo"]);
    keys.push(options.headers["Idempotency-Key"]);
    return keys.length === 1 ? new Response(null, { status: 503 }) : Response.json({ id: "fake-email-id" });
  });

  const bookingRequest = { ...booking(), leadFirstName: "<Test>", email: "guest@example.test" };
  await confirm(bookingRequest);
  assert.equal(keys.length, 1);
  assert.equal(state.bookings[0].status, "CONFIRMED");
  assert.equal(session.events.at(-1).action, "RESERVATION_EMAIL_UNCONFIRMED");
  await confirm(bookingRequest);
  assert.equal(keys.length, 1);
  const send = (version = 1) => sendBookingConfirmation("booking", version, {}, new FormData());
  assert.match((await send(2)).message, /changed/);
  assert.equal((await send()).sent, true);
  assert.equal((await send()).sent, true);
  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1]);
  const audit = session.events.slice(auditStart);
  assert.equal(audit.filter(e => e.action === "RESERVATION_EMAIL_SENT").length, 1);
  assert.doesNotMatch(JSON.stringify(audit), /guest@example\.test|test-key/);
});

test("print and email confirmation details use the booked dorm quote and omit OTA rates", () => {
  const state = setup();
  const planned = {
    ...booking(), confirmationCode: "GSW-TEST", arrival: dateOnly("2027-01-01"), departure: dateOnly("2027-01-03"),
    guestCount: 3, nightlyRate: new Prisma.Decimal(350), room: { ...state.room, type: "DORM", name: "Mixed Dorm" },
  };
  const direct = reservationConfirmation(planned);
  assert.equal(direct.code, "GSW-TEST");
  assert.deepEqual(direct.details.slice(-3), [
    { label: "Guests and beds", value: "3" },
    { label: "Quoted rate per bed per night", value: "₱350.00" },
    { label: "Quoted accommodation subtotal", value: "₱2,100.00" },
  ]);
  const ota = reservationConfirmation({ ...planned, source: "AGODA", externalReference: "A-123" });
  assert.deepEqual(ota.details.at(-1), { label: "Agoda reference", value: "A-123" });
  assert.equal(ota.details.some(item => item.label.startsWith("Quoted")), false);
});

test("the reservation details page offers printing and keeps the guest copy separate from staff controls", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { default: ReservationDetail } = await import("../app/reservations/[id]/page.tsx");
  const state = setup();
  await confirm(booking());
  Object.assign(state.bookings[0], {
    arrival: dateOnly("2026-12-16"), departure: dateOnly("2026-12-17"),
    room: state.room, attempts: [], events: [], createdBy: { firstName: "Private", lastName: "Staff" },
  });
  const props = { params: Promise.resolve({ id: "booking" }), searchParams: Promise.resolve({}) };
  const html = renderToStaticMarkup(await ReservationDetail(props));
  assert.match(html, /<time dateTime="2026-12-16">Wed, Dec 16, 2026<\/time> to <time dateTime="2026-12-17">Thu, Dec 17, 2026<\/time>/);
  assert.match(html, /Print \/ Save PDF/);
  const print = html.split('<article class="reservation-confirmation-print hidden print:block">')[1];
  assert.ok(print);
  assert.match(print, /Reservation confirmation/);
  assert.match(print, /Quoted accommodation subtotal/);
  assert.match(print, /info@goldenskywave\.com/);
  assert.doesNotMatch(print, /Private Staff|Reservation history|Cancel reservation/);
});

test("the reservations list shows weekdays on both arrival and departure", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { default: Reservations } = await import("../app/reservations/page.tsx");
  const { room } = setup();
  db.room.findMany = () => [room];
  db.reservation.findMany = () => [{
    ...booking(), id: "booking", confirmationCode: "GSW-TEST", room, attempts: [],
    arrival: dateOnly("2026-12-16"), departure: dateOnly("2026-12-17"),
    nightlyRate: new Prisma.Decimal(100), guestCount: 1, status: "CONFIRMED",
    createdBy: { firstName: "Desk", lastName: "Staff" },
  }];
  const html = renderToStaticMarkup(await Reservations({ searchParams: Promise.resolve({ view: "all" }) }));
  assert.match(html, /Arrival <\/span>Wed, Dec 16, 2026<\/time>/);
  assert.match(html, /Departure <\/span>Thu, Dec 17, 2026<\/time>/);
});

const arrival = version => form({
  roomId: "room", checkInDate: iso(day(0)), expectedCheckOutDate: iso(day(2)), guestCount: 1,
  ...(version ? { reservationId: "booking", reservationVersion: version } : {}),
  "guests.0.firstName": "Test", "guests.0.lastName": "Guest", "guests.0.phone": "123",
  "guests.0.nationality": "Filipino", "guests.0.primaryIdType": "PASSPORT",
  "guests.0.primaryIdExpiresOn": iso(day(90)),
  "guests.0.primaryIdNumber": "FAKE", "guests.0.primaryUploadSessionToken": "upload",
});

test("an expiring primary ID requires an explicit shorter replacement for the original booking", async () => {
  const state = setup();
  await confirm({ ...booking(), departure: iso(day(7)), subtotal: "700.00", source: "AGODA", externalReference: "TEST-OTA" });
  const original = state.bookings[0];
  const checkIn = arrival(1);
  checkIn.set("expectedCheckOutDate", iso(day(7)));
  checkIn.set("guests.0.primaryIdExpiresOn", iso(day(4)));
  assert.match((await createCheckInAction({}, checkIn)).error, /earliest guest ID expiry/);
  assert.equal(original.status, "CONFIRMED");
  assert.equal(state.stays.length, 0);
  checkIn.set("expectedCheckOutDate", iso(day(4)));
  assert.match((await createCheckInAction({}, checkIn)).error, /match the reservation/);
  checkIn.set("shortenForIdExpiry", "on");
  await redirected(createCheckInAction({}, checkIn), "/check-ins/stay0/payment");
  await redirected(createCheckInAction({}, checkIn), "/check-ins/stay0/payment");
  const [cancelled, replacement] = state.bookings;
  assert.equal(cancelled.status, "CANCELLED");
  assert.equal(+cancelled.departure, +day(7));
  assert.equal(replacement.status, "CONVERTED");
  assert.equal(+replacement.departure, +day(4));
  assert.equal(replacement.externalReference, "TEST-OTA");
  assert.equal(replacement.source, "AGODA");
  assert.equal(state.stays.length, 1);
  assert.equal(state.stays[0].reservationId, replacement.id);
  assert.equal(state.stays[0].finalAmount.toFixed(2), "400.00");
  assert.equal((await searchRooms(iso(day(4)), iso(day(7)), 1)).offers.length, 1);
});

test("check-in requires a full cash deposit for every dorm guest even when the room is paid by GCash", async () => {
  const { room, stays, movements } = setup();
  room.type = "DORM";
  const checkIn = arrival();
  checkIn.set("guestCount", "2");
  checkIn.set("guests.0.bedNumber", "1");
  checkIn.set("guests.1.bedNumber", "2");
  checkIn.set("guests.1.firstName", "Second");
  checkIn.set("guests.1.lastName", "Guest");
  checkIn.set("guests.1.nationality", "Filipino");
  checkIn.set("guests.1.primaryIdType", "PASSPORT");
  checkIn.set("guests.1.primaryIdNumber", "FAKE2");
  checkIn.set("guests.1.primaryIdExpiresOn", iso(day(90)));
  checkIn.set("guests.1.primaryUploadSessionToken", "upload2");
  await redirected(createCheckInAction({}, checkIn), "/check-ins/stay0/payment");
  const payment = form({ checkInId: "stay0", paymentMethod: "GCASH", referenceNumber: "FAKE", expectedCashierId: "desk",
    expectedBalance: "400.00", expectedLines: "line0" });
  assert.match((await recordPaymentAction({}, payment)).error, /Upload the GCash transaction receipt/);
  const proof = { id: randomUUID(), checkInId: "other-stay", createdById: "desk", paymentId: null,
    uploadedAt: new Date(), expiresAt: day(1) };
  const matches = where => proof.id === where.id && proof.checkInId === where.checkInId &&
    proof.createdById === where.createdById && proof.paymentId === where.paymentId &&
    !!proof.uploadedAt && proof.expiresAt > where.expiresAt.gt;
  let claims = 0;
  db.gcashPaymentProof = {
    findFirst: ({ where }) => matches(where) ? { id: proof.id } : null,
    updateMany: ({ where, data }) => {
      if (!matches(where)) return { count: 0 };
      Object.assign(proof, data);
      claims++;
      return { count: 1 };
    },
  };
  payment.set("gcashProofId", proof.id);
  assert.match((await recordPaymentAction({}, payment)).error, /proof is unavailable/);
  proof.checkInId = "stay0";
  proof.createdById = "other-clerk";
  assert.match((await recordPaymentAction({}, payment)).error, /proof is unavailable/);
  proof.createdById = "desk";
  proof.expiresAt = day(-1);
  assert.match((await recordPaymentAction({}, payment)).error, /proof is unavailable/);
  proof.expiresAt = day(1);
  assert.match((await recordPaymentAction({}, payment)).error, /cash security deposit/);
  payment.set("securityDepositConfirmed", "on");
  payment.set("securityDepositAmount", "500.00");
  assert.match((await recordPaymentAction({}, payment)).error, /PHP 1000\.00/);
  assert.equal(stays[0].status, "PENDING_PAYMENT");
  assert.equal(movements.length, 0);
  payment.set("securityDepositAmount", "1000.00");
  await redirected(recordPaymentAction({}, payment), "/check-ins/stay0/receipt/receipt1");
  await redirected(recordPaymentAction({}, payment), "/check-ins/stay0/receipt/receipt1");
  assert.equal(stays[0].status, "CHECKED_IN");
  assert.equal(stays[0].payments[0].amount.toFixed(2), "400.00");
  assert.equal(proof.paymentId, stays[0].payments[0].id);
  assert.equal(claims, 1);
  assert.deepEqual(stays[0].keycardDeposits.map(d => [d.guestEntryId, d.amount.toFixed(2)]),
    [["guest0", "500.00"], ["guest1", "500.00"]]);
  assert.deepEqual(movements.filter(m => m.kind === "DEPOSIT_TAKEN").map(m => m.method), ["CASH", "CASH"]);
});

test("calendar dates follow Cebu midnight and reject invalid stays", () => {
  assert.equal(iso(today(new Date("2026-12-11T16:00:00Z"))), "2026-12-12");
  assert.throws(() => dateOnly("2026-02-29"));
  assert.throws(() => stayWindow(iso(day(0)), iso(day(0)), 1));
  assert.throws(() => stayWindow(iso(day(-1)), iso(day(2)), 1));
  assert.throws(() => stayWindow(iso(day(0)), iso(day(2)), 0));
});

test("open-ended stays block inventory and departure day is free", () => {
  const stays = [{ start: day(-1), end: null, guests: 1 }, { start: day(0), end: day(2), guests: 2 }];
  assert.equal(peakGuests(day(1), day(2), stays), 3);
  assert.equal(peakGuests(day(2), day(4), stays), 1);
});

test("dorm availability uses peak beds, and quotes all guest nights", async () => {
  const state = setup();
  Object.assign(state.room, { type: "DORM", capacityAdults: 6, status: "OCCUPIED" });
  state.bookings.push({ id: "b", status: "CONFIRMED", arrival: day(0), departure: day(1), guestCount: 4 });
  state.stays.push({ status: "CHECKED_IN", checkInDate: day(1), checkOutDate: day(2), totalGuests: 4 });
  const search = n => searchRooms(iso(day(0)), iso(day(2)), n);
  assert.equal((await search(2)).offers[0].subtotal, "400.00");
  assert.equal((await search(3)).offers.length, 0);
  state.room.status = "MAINTENANCE";
  assert.equal((await search(1)).offers.length, 0);
});

test("hotel inventory matches the floor plan with 22 private rooms and 54 dorm beds", async () => {
  const { hotelRooms } = await import("../prisma/rooms.ts");
  const lodging = hotelRooms.filter(room => room.capacityAdults > 0);
  const storage = hotelRooms.filter(room => room.capacityAdults === 0);
  assert.deepEqual(storage.map(r => r.roomNumber), ["403", "408"]);
  assert.ok(storage.every(r => r.name === "Budega" && r.capacityChildren === 0 && r.status === "OUT_OF_ORDER"));
  assert.equal(lodging.length, 28);
  assert.equal(new Set(hotelRooms.map(room => room.roomNumber)).size, hotelRooms.length);
  const floors = [
    ["D", "D", "D", "D", "T", "D", "D", "D", "D", "S"],
    ["D", "X", "F", "D", "S", "D", "X", "M", "D", "T"],
    ["D", "F", "-", "D", "S", "D", "X", "-", "D", "T"],
  ];
  const names = { D: "Double room", T: "Triple room", S: "Single room", X: "Mixed Dorm", F: "Female Dorm", M: "Male Dorm" };
  for (const room of lodging) {
    const number = Number(room.roomNumber);
    assert.equal(room.floor, Math.floor(number / 100));
    const code = floors[room.floor - 2][number % 100 - 1];
    assert.equal(room.name, names[code], room.roomNumber);
    assert.equal(room.type, "XFM".includes(code) ? "DORM" : "STANDARD");
    assert.equal(room.capacityAdults + room.capacityChildren, ({ S: 1, D: 2, T: 3 })[code] ?? 9);
  }
});

test("room names reach booking offers and party limits use total room or bed capacity", async () => {
  const { room } = setup();
  const search = n => searchRooms(iso(day(0)), iso(day(1)), n);
  for (const [name, capacity] of [["Single room", 1], ["Double room", 2], ["Triple room", 3], ["Female Dorm", 9]]) {
    Object.assign(room, { name, capacityAdults: capacity, type: capacity === 9 ? "DORM" : "STANDARD" });
    const offer = (await search(capacity)).offers[0];
    assert.equal(offer.name, name);
    assert.equal(offer.units, capacity === 9 ? 9 : 1);
    assert.equal((await search(capacity + 1)).offers.length, 0);
  }
});

test("duplicate creation, stale prices and stale versions", async () => {
  const state = setup();
  const data = booking();
  await confirm(data);
  await confirm(data);
  assert.equal(state.bookings.length, 1);
  assert.equal(state.room.status, "AVAILABLE");
  assert.match(await saveBooking(undefined, "", form({ ...data, phone: "234" })), /already/);
  assert.match(await saveBooking(undefined, "", form(booking())), /available/);
  state.room.baseRatePerNight = new Prisma.Decimal(170);
  const edit = { id: "booking", version: 1 };
  await redirected(saveBooking(edit, "", form({ ...data, phone: "234" })), "/reservations/booking");
  assert.equal(state.bookings[0].nightlyRate.toNumber(), 100);
  assert.match(await saveBooking(edit, "", form(data)), /changed/);
  assert.match(await saveBooking({ ...edit, version: 2 }, "", form({ ...data, departure: iso(day(3)) })), /price changed/);
  assert.equal(state.bookings[0].version, 2);
});

test("a reservation saves, amends and clears the optional lead guest nationality", async () => {
  const { bookings } = setup();
  const data = booking();
  assert.match(await saveBooking(undefined, "", form({ ...data, leadNationality: "unknown country" })), /Choose a country/);
  await confirm({ ...data, leadNationality: "PH" });
  await confirm({ ...data, leadNationality: "Philippines" });
  assert.equal(bookings[0].leadNationality, "Philippines");
  const amend = (version, fields) => redirected(
    saveBooking({ id: "booking", version }, "", form({ ...data, ...fields })), "/reservations/booking",
  );
  await amend(1, { leadNationality: "Switzerland" });
  await amend(2, {});
  assert.equal(bookings[0].leadNationality, "Switzerland");
  await amend(3, { leadNationality: "" });
  assert.equal(bookings[0].leadNationality, null);
});

test("booking sources require OTA references and keep the original staff account on edits", async () => {
  const { bookings, events } = setup();
  const data = booking();
  assert.match(await saveBooking(undefined, "", form({ ...data, source: "" })), /booking source/);
  assert.match(await saveBooking(undefined, "", form({ ...data, source: "AGODA" })), /booking reference/);
  await confirm({ ...data, source: "BOOKING_COM", externalReference: "  OTA-123  " });
  assert.equal(bookings[0].source, "BOOKING_COM");
  assert.equal(bookings[0].externalReference, "OTA-123");
  assert.equal(bookings[0].createdById, "desk");

  db.user.findUnique = () => ({ id: "another-desk", level: "RECEPTIONIST" });
  await redirected(saveBooking({ id: "booking", version: 1 }, "", form(data)), "/reservations/booking");
  assert.equal(bookings[0].source, "DIRECT");
  assert.equal(bookings[0].externalReference, null);
  assert.equal(bookings[0].createdById, "desk");
  assert.equal(events.at(-1).actorId, "another-desk");
  assert.match(events.at(-1).reason, /Booking\.com → Direct/);
});

test("the original check-in staff account remains linked after a different cashier settles it", async () => {
  const { stays } = setup();
  const eventStart = session.events.length;
  await redirected(createCheckInAction({}, arrival()), "/check-ins/stay0/payment");
  db.user.findUnique = () => ({ id: "cashier", level: "RECEPTIONIST" });
  await redirected(recordPaymentAction({}, form({
    ...privateCashDeposit, expectedCashierId: "cashier", checkInId: "stay0", paymentMethod: "CASH", cashTendered: "1200.00",
    expectedBalance: "200.00", expectedLines: "line0",
  })), "/check-ins/stay0/receipt/receipt1");
  assert.equal(stays[0].createdById, "desk");
  assert.equal(stays[0].payments[0].receivedById, "cashier");
  assert.equal(session.events.slice(eventStart).find(e => e.action === "CHECK_IN_STARTED").actorId, "desk");
});

test("a future private booking blocks the final night of a walk-in", async () => {
  setup();
  await confirm({ ...booking(), arrival: iso(day(1)), departure: iso(day(3)) });
  assert.match((await createCheckInAction({}, arrival())).error, /entire stay/);
  assert.equal((await searchRooms(iso(day(3)), iso(day(4)), 1)).offers.length, 1);
});

test("expired upload, conversion, reversal, retry and payment retain one allocation", async () => {
  const state = setup();
  await confirm(booking());
  state.room.baseRatePerNight = new Prisma.Decimal(200);
  state.expired = true;
  assert.match((await createCheckInAction({}, arrival(1))).error, /expired/);
  assert.equal(state.bookings[0].status, "CONFIRMED");
  state.expired = false;
  await redirected(createCheckInAction({}, arrival(1)), "/check-ins/stay0/payment");
  await redirected(createCheckInAction({}, arrival(1)), "/check-ins/stay0/payment");
  assert.equal(state.stays.length, 1);
  assert.equal(state.stays[0].finalAmount.toNumber(), 200);
  await redirected(cancelPendingStayAction(form({ checkInId: "stay0" })), "/reservations/booking");
  assert.equal(state.bookings[0].status, "CONFIRMED");
  assert.equal(state.stays[0].status, "CANCELLED");
  assert.equal((await searchRooms(iso(day(0)), iso(day(1)), 1)).offers.length, 0);
  await redirected(createCheckInAction({}, arrival(3)), "/check-ins/stay1/payment");
  await redirected(recordPaymentAction({}, form({ ...privateCashDeposit, checkInId: "stay1", paymentMethod: "CASH", cashTendered: "1200.00", expectedBalance: "200.00", expectedLines: "line0" })), "/check-ins/stay1/receipt/receipt1");
  assert.equal(state.stays[1].status, "CHECKED_IN");
  assert.deepEqual(state.events.map(e => e.version), [1, 2, 3, 4]);
});

test("no-show timing, cancellation and stale release", async () => {
  const state = setup();
  await confirm(booking());
  const release = status => releaseBooking({ id: "booking", version: 1 }, "", form({ status, reason: "Test" }));
  assert.match(await release("NO_SHOW"), /arrival day/);
  await redirected(release("CANCELLED"), "/reservations/booking");
  assert.equal(state.bookings[0].status, "CANCELLED");
  assert.match(await release("CANCELLED"), /changed/);
  assert.equal((await searchRooms(iso(day(0)), iso(day(2)), 1)).offers.length, 1);
});

test("overdue arrival can be marked as a no-show", async () => {
  const state = setup();
  await confirm(booking());
  state.bookings[0].arrival = day(-1);
  await redirected(releaseBooking({ id: "booking", version: 1 }, "",
    form({ status: "NO_SHOW", reason: "Missed arrival" })), "/reservations/booking");
  assert.equal(state.bookings[0].status, "NO_SHOW");
  assert.equal(state.events.at(-1).reason, "Missed arrival");
});

test("failed reassignment keeps the original room and version", async () => {
  const state = setup();
  const data = booking();
  await confirm(data);
  db.room.findMany = () => [];
  const failure = await saveBooking({ id: "booking", version: 1 }, "", form({ ...data, roomId: "other" }));
  assert.match(failure, /available/);
  assert.equal(state.bookings[0].roomId, "room");
  assert.equal(state.bookings[0].version, 1);
});

test("walk-in cancellation releases the room without creating a booking", async () => {
  const state = setup();
  await redirected(createCheckInAction({}, arrival()), "/check-ins/stay0/payment");
  assert.equal(state.room.status, "OCCUPIED");
  await redirected(cancelPendingStayAction(form({ origin: "payment", checkInId: "stay0" })), "/rooms");
  assert.equal(state.room.status, "AVAILABLE");
  assert.equal(state.bookings.length, 0);
});

test("lock order is stable and serialization conflicts retry", async () => {
  setup();
  const ids = [];
  db.$queryRaw = (_, id) => { ids.push(id); return [{ id }]; };
  await lockRooms(db, ["b", "a", "a"]);
  assert.deepEqual(ids, ["a", "b"]);
  let attempts = 0;
  await inventoryTransaction(() => {
    if (++attempts === 1) throw new Prisma.PrismaClientKnownRequestError("retry", { code: "P2034", clientVersion: "test" });
  });
  assert.equal(attempts, 2);
});

test("viewer and anonymous requests cannot access reservation operations", async () => {
  setup();
  db.user.findUnique = () => ({ level: "VIEWER" });
  assert.match(await saveBooking(undefined, "", form(booking())), /front desk/);
  const token = session.jar.get("gsw-session");
  session.jar.clear();
  try {
    assert.match((await searchRooms(iso(day(0)), iso(day(1)), 1)).error, /front desk/);
    assert.match(await saveBooking(undefined, "", form(booking())), /front desk/);
  } finally { session.jar.set("gsw-session", token); }
});

test("Rooms groups the full inventory by room number and offers floor and room type filters", async () => {
  const { hotelRooms } = await import("../prisma/rooms.ts");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { default: RoomsPage } = await import("../app/rooms/page.tsx");
  setup();
  db.reservation.findMany = () => [];
  db.room.findMany = ({ include }) => {
    assert.deepEqual(include._count.select, { internalNotes: true });
    return hotelRooms.map(room => ({
      ...room, id: room.roomNumber, floor: 99, checkIns: [], cleaningTasks: [],
      _count: { internalNotes: room.roomNumber === "201" ? 3 : 0 },
    })).sort((a, b) => a.roomNumber.localeCompare(b.roomNumber));
  };
  const html = renderToStaticMarkup(await RoomsPage());
  for (const label of ["All floors", "All types", "All dorms", "Single", "Double", "Triple",
    "Mixed Dorm", "Female Dorm", "Male Dorm", "Budega", "Space available", "Reset"]) {
    assert.ok(html.includes(label + "<"), label);
  }
  for (const floor of ["2nd floor", "3rd floor", "4th floor"]) {
    const group = html.split('<section aria-label="' + floor + '">')[1].split("</section>")[0];
    const numbers = Array.from(group.matchAll(/id="room-(\d+)"/g), match => match[1]);
    assert.deepEqual(numbers, Array.from({ length: 10 }, (_, i) => String(Number(floor[0]) * 100 + i + 1)));
  }
  assert.equal(html.match(/href="\/check-ins\/new\?roomId=/g).length, 28);
  assert.match(html, /aria-label="Room notes for 201, 3 notes"[\s\S]*?Room notes\s*<span[^>]*>3<\/span>/);
  assert.match(html, /aria-label="Room notes for 202, 0 notes"[\s\S]*?Room notes\s*<span[^>]*>0<\/span>/);
});

test("Rooms links active stays, keeps payment actions and counts restricted beds", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { default: RoomsPage } = await import("../app/rooms/page.tsx");
  const state = setup();
  db.reservation.findMany = () => [];
  const stay = {
    id: "paid", status: "CHECKED_IN", totalGuests: 2, checkInDate: day(0), checkOutDate: day(1),
    finalAmount: new Prisma.Decimal(300), payments: [{ amount: 300 }],
    guests: [{ guest: { firstName: "Alex", lastName: "Test" } }],
  };
  db.room.findMany = ({ include }) => {
    const query = include.checkIns;
    assert.deepEqual(query.where.status.in.sort(), ["CHECKED_IN", "PENDING_PAYMENT"]);
    assert.equal(query.select.guests.orderBy[0].isPrimaryGuest, "desc");
    return [
      { ...state.room, id: "storage", roomNumber: "403", type: "OTHER", name: "Budega",
        capacityAdults: 0, status: "OUT_OF_ORDER", checkIns: [] },
      { ...state.room, roomNumber: "301", name: "Double room", checkIns: [stay] },
      { ...state.room, id: "cleaning", roomNumber: "303", status: "CLEANING", checkIns: [],
        cleaningTasks: [{ bedNumber: 0, stage: "NEEDED" }] },
      { ...state.room, id: "dorm", roomNumber: "302", name: "Mixed Dorm", type: "DORM", capacityAdults: 5,
        cleaningTasks: [{ bedNumber: 4, stage: "NEEDED" }],
        checkIns: [
          { ...stay, id: "group", guests: [{ ...stay.guests[0], bedNumber: 1 }, { bedNumber: 2 }] },
          { ...stay, id: "pending", totalGuests: 1, guests: [{ bedNumber: 3 }], status: "PENDING_PAYMENT", payments: [] },
        ] },
    ];
  };
  const html = renderToStaticMarkup(await RoomsPage());
  assert.match(html, /Alex Test/);
  assert.match(html, /Double room/);
  assert.match(html, /Mixed Dorm/);
  assert.match(html, /Budega/);
  assert.ok(!html.includes("/check-ins/new?roomId=storage"));
  assert.ok(html.includes('href="/check-ins/paid"'));
  assert.ok(html.includes('href="/check-ins/group"'));
  assert.ok(html.includes('href="/check-ins/pending/payment"'));
  assert.ok(html.includes("3 / 5 beds occupied"));
  assert.ok(html.includes("1 more stay · 1 pending payment"));
  assert.ok(html.includes("Check in more guests"));
  assert.ok(!html.includes("/check-ins/new?roomId=room"));
  const roomCard = id => html.split(`id="room-${id}"`)[1].split("</article>")[0];
  const occupiedCard = roomCard("room");
  assert.match(occupiedCard, /Room notes[\s\S]*<footer[^>]*>[\s\S]*href="\/check-ins\/paid"/);
  assert.doesNotMatch(occupiedCard.split("<footer")[0], /View stay details/);
  assert.match(roomCard("cleaning"), /<footer[^>]*>[\s\S]*href="\/housekeeping\?room=cleaning"[\s\S]*View housekeeping/);
  assert.match(roomCard("dorm"), /<footer[^>]*>[\s\S]*href="\/check-ins\/group"[\s\S]*href="\/housekeeping\?room=dorm"[\s\S]*href="\/check-ins\/new\?roomId=dorm"/);
  db.user.findUnique = () => ({ level: "HOUSEKEEPING" });
  db.room.findMany = ({ select }) => {
    assert.ok(!select.checkIns && !select.reservations && !select.baseRatePerNight);
    return [state.room];
  };
  const restricted = renderToStaticMarkup(await RoomsPage());
  assert.match(restricted, /Room status/);
  assert.doesNotMatch(restricted, /Alex Test|Check in more guests|payment|₱/);
});

test("check-in updates a returning profile only after an explicit verified selection", async () => {
  const state = setup();
  const existing = {
    id: "returning", firstName: "Test", lastName: "Guest", updatedAt: new Date(),
    primaryIdType: "PASSPORT", primaryIdNumber: "FAKE",
  };
  let updates = 0;
  db.guest.findFirst = ({ where }) => where.id?.not === existing.id ? null : existing;
  db.guest.findUnique = () => existing;
  db.guest.update = ({ where, data }) => {
    assert.equal(where.id, existing.id);
    assert.ok(!Object.hasOwn(data, "dateOfBirth"));
    updates++;
    return existing;
  };
  const body = arrival();
  assert.match((await createCheckInAction({}, body)).error, /already on file/);
  assert.equal(updates, 0);
  body.set("guests.0.profile", existing.id);
  body.set("guests.0.version", existing.updatedAt.toISOString());
  await redirected(createCheckInAction({}, body), "/check-ins/stay0/payment");
  assert.equal(updates, 1);
  assert.equal(state.stays[0].guests[0].guest.connect.id, existing.id);
});

test("check-in stores an optional date of birth and rejects invalid or future dates", async () => {
  const state = setup();
  let profile;
  db.guest.create = ({ data }) => { profile = data; return { id: "guest" }; };
  const body = arrival();
  body.set("guests.0.dateOfBirth", iso(day(1)));
  assert.match((await createCheckInAction({}, body)).error, /date of birth must be a valid date on or before today/);
  body.set("guests.0.dateOfBirth", "1990-02-29");
  assert.match((await createCheckInAction({}, body)).error, /date of birth is invalid/);
  assert.equal(state.stays.length, 0);
  body.set("guests.0.dateOfBirth", "2000-02-29");
  await redirected(createCheckInAction({}, body), "/check-ins/stay0/payment");
  assert.equal(iso(profile.dateOfBirth), "2000-02-29");
});

test("Stay Details shows active payment methods and the linked primary guest's history", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { createElement } = await import("react");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime.js");
  const { default: StayDetails } = await import("../app/check-ins/[checkInId]/page.tsx");
  const { room } = setup();
  db.staffNote = { findMany: () => [] };
  db.staffEvent.findMany = () => [];
  db.cashierShift.findFirst = () => null;
  const guest = {
    id: "lead", firstName: "Test", lastName: "Guest", nationality: "Åland Islands",
    dateOfBirth: new Date("2000-" + iso(day(0)).slice(5) + "T00:00:00Z"),
    _count: { internalNotes: 1 },
  };
  const payment = (method, status, id) => ({
    method, status, id, amount: new Prisma.Decimal(50), paidAt: day(0), receiptNumber: id,
    receivedBy: { firstName: "Desk", lastName: "User" },
  });
  const deposits = [];
  db.checkIn.findUnique = () => ({
    id: "stay", status: "CHECKED_IN", room, roomRatePerNight: new Prisma.Decimal(100),
    finalAmount: new Prisma.Decimal(150), totalGuests: 1, seniorGuestCount: 0, checkInDate: dateOnly("2026-12-16"),
    checkOutDate: dateOnly("2026-12-23"), createdAt: day(0), createdBy: { firstName: "Desk", lastName: "User" },
    guests: [{ id: "entry", isPrimaryGuest: true, guest }], signedForms: [], folioLines: [],
    deposits: [], keycardDeposits: deposits,
    payments: [payment("GCASH", "PAID", "one"), payment("GCASH", "PAID", "two"),
      payment("CASH", "PAID", "three"), payment("CREDIT_CARD", "VOIDED", "four")],
  });
  db.checkIn.findFirst = ({ where }) => {
    assert.deepEqual(where.guests.some, { guestId: "lead" });
    assert.deepEqual(where.status.in, ["CHECKED_IN", "CHECKED_OUT"]);
    return { checkInDate: new Date("2023-01-02") };
  };
  db.reservation.findFirst = ({ where }) => {
    assert.deepEqual(where.attempts.some.guests.some, { guestId: "lead", isPrimaryGuest: true });
    return { createdAt: new Date("2022-08-05T17:00:00Z") };
  };
  const render = async () => renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: {} }, await StayDetails({
    params: Promise.resolve({ checkInId: "stay" }), searchParams: Promise.resolve({}),
  })));
  const html = await render();
  assert.match(html, /Payment methods<\/dt><dd[^>]*>GCash, Cash<\/dd>/);
  assert.match(html, />Print \/ Download PDF<\/button>/);
  assert.doesNotMatch(html, /Browser print|href="[^"]*\?print=1"/);
  assert.match(html, /Check-in date<\/dt><dd[^>]*>Wed, Dec 16, 2026<\/dd>/);
  assert.match(html, /Expected checkout<\/dt><dd[^>]*>Wed, Dec 23, 2026<\/dd>/);
  const card = html.split(">Primary Guest</h2>")[1].split("</section>")[0];
  assert.match(card, /href="\/guests\/lead"/);
  assert.match(card, /fi-ax/);
  assert.match(card, /Birthday today/);
  assert.match(card, /First reservation made<\/dt><dd>Aug 6, 2022<\/dd>/);
  assert.match(card, /First check-in<\/dt><dd>Jan 2, 2023<\/dd>/);
  assert.match(card, /href="\/guests\/lead#staff-notes"[^>]*>[\s\S]*?1 guest note/);
  assert.match(html, /type="submit"[^>]*><span[^>]*>Check out<\/span>/);
  guest._count.internalNotes = 0;
  deposits.push({
    id: "deposit", amount: new Prisma.Decimal(1000), takenAt: day(0),
    takenBy: { firstName: "Desk", lastName: "User" }, returnedAt: null, payments: [],
  });
  const blocked = await render();
  assert.doesNotMatch(blocked, /href="\/guests\/lead#staff-notes"/);
  assert.match(blocked, /<button[^>]*aria-disabled="true"[^>]*>Check out<\/button>/);
  assert.doesNotMatch(blocked, /type="submit"[^>]*><span[^>]*>Check out<\/span>/);
  assert.match(blocked, /id="deposits"[\s\S]*?id="checkout-deposit-reminder"[^>]*>Settle the held deposits before checkout\.<\/p>/);
});

const { retentionDeadline, documentFor, documentProblem, documentSummary } = await import("../lib/id-documents.ts");
const { r2 } = await import("../lib/r2.ts");
const { confirmedContact } = await import("../app/guests/actions.ts");
r2.send = async command => {
  assert.equal(command.constructor.name, "HeadObjectCommand");
  return { ContentLength: 100 };
};

function retained() {
  const state = setup();
  const existing = {
    id: "returning", firstName: "Test", lastName: "Guest", updatedAt: day(-45),
    primaryIdType: "PASSPORT", primaryIdNumber: "TEST998877", primaryIdExpiresOn: day(90),
    primaryIdFrontFileKey: "stored-front", primaryIdBackFileKey: "stored-back",
    idImagesRetainUntil: day(200), idImagesDeletedAt: null,
    seniorCitizenIdNumber: "SENIOR11111", seniorCitizenIdExpiresOn: day(120),
    seniorCitizenIdFrontFileKey: "other-front", seniorCitizenIdBackFileKey: "other-back",
    seniorIdImagesRetainUntil: day(160), seniorIdImagesDeletedAt: null, seniorCitizenVerifiedAt: day(-100),
  };
  db.guest.findUnique = ({ where }) => where.id === existing.id &&
    (!where.updatedAt || +where.updatedAt === +existing.updatedAt) ? existing : null;
  db.guest.update = ({ data }) => {
    state.written = data;
    return { id: existing.id };
  };
  const body = arrival();
  body.set("guests.0.profile", existing.id);
  body.set("guests.0.version", existing.updatedAt.toISOString());
  body.delete("guests.0.primaryIdNumber");
  body.delete("guests.0.primaryUploadSessionToken");
  body.set("guests.0.reusePrimary", "yes");
  body.set("guests.0.isSeniorCitizen", "on");
  body.set("guests.0.seniorCitizenIdExpiresOn", iso(day(120)));
  body.set("guests.0.reuseSenior", "yes");
  return { existing, body, state };
}

test("both documents need a number and valid date for fresh capture", async () => {
  setup();
  for (const field of ["primaryIdNumber", "primaryIdExpiresOn", "seniorCitizenIdNumber", "seniorCitizenIdExpiresOn"]) {
    const body = arrival();
    body.set("guests.0.isSeniorCitizen", "on");
    body.set("guests.0.seniorCitizenIdNumber", "TEST2");
    body.set("guests.0.seniorCitizenIdExpiresOn", iso(day(45)));
    body.set("guests.0.seniorUploadSessionToken", "senior");
    body.delete("guests.0." + field);
    assert.match((await createCheckInAction({}, body)).error, /required/);
  }
  const expired = arrival();
  expired.set("guests.0.primaryIdExpiresOn", iso(day(-1)));
  assert.match((await createCheckInAction({}, expired)).error, /expired/);
  expired.set("guests.0.primaryIdExpiresOn", "2027-02-29");
  assert.match((await createCheckInAction({}, expired)).error, /invalid/);
});

test("returning guest reuses the front photos without uploads or extension", async () => {
  const { existing, body, state } = retained();
  existing.primaryIdBackFileKey = null;
  existing.seniorCitizenIdBackFileKey = null;
  const info = await confirmedContact(existing.id, existing.updatedAt.toISOString());
  assert.equal(info.primary.reason, null);
  assert.equal(info.senior.reason, null);
  for (const key of ["stored-front", "other-back", "TEST998877", "SENIOR11111"])
    assert.ok(!JSON.stringify(info).includes(key));
  db.idUploadSession = {};
  await redirected(createCheckInAction({}, body), "/check-ins/stay0/payment");
  assert.equal(state.written.idImagesRetainUntil, existing.idImagesRetainUntil);
  assert.equal(state.written.seniorIdImagesRetainUntil, existing.seniorIdImagesRetainUntil);
  assert.equal(state.written.seniorCitizenVerifiedAt, existing.seniorCitizenVerifiedAt);
  const snapshot = state.stays[0].guests[0];
  assert.equal(snapshot.primaryIdExpiresOn.toISOString(), existing.primaryIdExpiresOn.toISOString());
  assert.equal(snapshot.seniorCitizenIdFrontFileKey, "other-front");
  assert.equal(snapshot.primaryIdFrontFileKey, "stored-front");
  assert.equal(state.stays[0].finalAmount.toFixed(2), "142.86");
  assert.equal(state.stays[0].folioLines[0].vatRemoved, "21.43");
});

test("expired, undated, missing, deleted or out-of-retention photos fail closed", async () => {
  for (const [field, value, error] of [
    ["primaryIdExpiresOn", day(-1), /expired/],
    ["primaryIdExpiresOn", null, /no recorded expiry/],
    ["idImagesRetainUntil", day(-1), /retention/],
    ["idImagesDeletedAt", day(-1), /deleted/],
    ["primaryIdFrontFileKey", null, /missing/],
    ["seniorCitizenIdExpiresOn", day(-1), /expired/],
    ["seniorIdImagesRetainUntil", day(-1), /retention/],
  ]) {
    const { existing, body, state } = retained();
    existing[field] = value;
    assert.match((await createCheckInAction({}, body)).error, error);
    assert.equal(state.stays.length, 0);
  }
  const { existing } = retained();
  const info = await documentSummary(documentFor(existing, "primary"), async () => false);
  assert.match(info.reason, /no longer available/);
});

test("renewing senior document does not reset primary photo retention", async () => {
  const { existing, body, state } = retained();
  existing.seniorCitizenIdExpiresOn = day(-1);
  body.delete("guests.0.reuseSenior");
  body.set("guests.0.seniorCitizenIdNumber", "NEW-SENIOR");
  body.set("guests.0.seniorUploadSessionToken", "new-pair");
  const capture = new Date();
  db.idUploadSession.findUnique = () => ({ createdAt: capture, expiresAt: day(1),
    idFrontFileKey: "new-front" });
  await redirected(createCheckInAction({}, body), "/check-ins/stay0/payment");
  assert.equal(state.written.idImagesRetainUntil, existing.idImagesRetainUntil);
  assert.equal(+state.written.seniorIdImagesRetainUntil, +retentionDeadline(capture));
  assert.equal(state.written.seniorCitizenIdFrontFileKey, "new-front");
});

test("a different expiry, ID type, profile version or fresh number cannot reuse old photos", async () => {
  for (const [field, value] of [["primaryIdExpiresOn", iso(day(200))], ["primaryIdType", "OTHER"],
    ["version", day(-3).toISOString()], ["primaryIdNumber", "NEW"], ["replaceDocument", "yes"]]) {
    const { body, state } = retained();
    body.set("guests.0." + field, value);
    assert.ok((await createCheckInAction({}, body)).error);
    assert.equal(state.stays.length, 0);
  }
});

test("valid through Cebu expiry day, original deadline capped at a calendar year", () => {
  const { existing } = retained();
  const doc = { ...documentFor(existing, "primary"), expiry: dateOnly("2027-03-31"), until: dateOnly("2027-10-01") };
  assert.equal(documentProblem(doc, new Date("2027-03-31T15:59:59Z")), null);
  assert.match(documentProblem(doc, new Date("2027-03-31T16:00:00Z")), /expired/);
  assert.equal(iso(retentionDeadline(dateOnly("2024-02-29"), "24")), "2025-02-28");
  assert.equal(iso(retentionDeadline(dateOnly("2026-01-31"), "1")), "2026-02-28");
});

test("checkout sends a private room to cleaning, even for a party of two", async () => {
  const { room, stays } = setup();
  stays.push({ id: "paid", roomId: room.id, room, guests: [{}, {}], totalGuests: 2, finalAmount: new Prisma.Decimal(200), payments: [{ amount: 200 }], deposits: [], status: "CHECKED_IN" });
  await redirected(checkOutStayAction(form({ checkInId: "paid" })), "/check-ins/paid");
  assert.equal(room.status, "CLEANING");
  assert.deepEqual(room.cleaningTasks, [{ roomId: room.id, bedNumber: 0, checkInId: "paid" }]);
  assert.match((await createCheckInAction({}, arrival())).error, /no longer available/);
});

test("dorm bed choice rejects dirty, held and invalid beds. Checkout holds only the vacated bed", async () => {
  const { room, stays } = setup();
  Object.assign(room, { type: "DORM", capacityAdults: 9, status: "OCCUPIED",
    cleaningTasks: [{ bedNumber: 2 }], checkIns: [{ guests: [{ bedNumber: 1 }], totalGuests: 1 }] });
  const body = arrival();
  for (const number of ["", "1", "2", "10", "1.5"]) {
    body.set("guests.0.bedNumber", number);
    assert.match((await createCheckInAction({}, body)).error, /ready bed/);
  }
  body.set("guests.0.bedNumber", "7");
  await redirected(createCheckInAction({}, body), "/check-ins/stay0/payment");
  assert.equal(stays[0].guests[0].bedNumber, 7);
  Object.assign(stays[0], { room, payments: [{ amount: stays[0].finalAmount }], status: "CHECKED_IN" });
  await redirected(checkOutStayAction(form({ checkInId: "stay0" })), "/check-ins/stay0");
  assert.equal(room.status, "OCCUPIED");
  assert.deepEqual(room.cleaningTasks.map(t => t.bedNumber), [2, 7]);
});

test("reception can confirm existing dorm guests without assigning dirty or duplicate beds", async () => {
  const { room, stays } = setup();
  const guests = [{ id: "g1", bedNumber: null }, { id: "g2", bedNumber: null }];
  Object.assign(room, { type: "DORM", capacityAdults: 9, status: "OCCUPIED",
    cleaningTasks: [{ bedNumber: 3 }], checkIns: [{ guests, totalGuests: 2 }] });
  stays.push({ id: "old", roomId: room.id, room, guests, totalGuests: 2, status: "CHECKED_IN" });
  db.checkInGuest = { update: ({ where, data }) => Object.assign(guests.find(g => g.id === where.id), data) };
  const assign = n => confirmDormBeds("", form({ checkInId: "old", "bed-g1": 1, "bed-g2": n }));
  assert.match(await assign(1), /Could not confirm/);
  assert.match(await assign(3), /Could not confirm/);
  assert.equal(await assign(2), "");
  assert.deepEqual(guests.map(g => g.bedNumber), [1, 2]);
});

test("a two-guest direct stay gives one verified senior half the room's statutory benefit", async () => {
  const { body, state } = retained();
  state.room.baseRatePerNight = new Prisma.Decimal("1500");
  body.set("guestCount", "2");
  body.set("expectedCheckOutDate", iso(day(1)));
  body.set("walkInDiscount", "on");
  body.set("quotedAmount", "1157.14");
  for (const [key, value] of Object.entries({
    firstName: "Other", lastName: "Guest", nationality: "Filipino", primaryIdType: "PASSPORT",
    primaryIdNumber: "SECOND", primaryIdExpiresOn: iso(day(90)), primaryUploadSessionToken: "second",
  })) body.set("guests.1." + key, value);
  await redirected(createCheckInAction({}, body), "/check-ins/stay0/payment");
  const [stay] = state.stays;
  assert.equal(stay.seniorGuestCount, 1);
  assert.equal(stay.finalAmount.toFixed(2), "1157.14");
  assert.equal(stay.folioLines[0].walkInDiscount, "150.00");
  assert.equal(stay.folioLines[0].seniorDiscount, "120.54");
  assert.equal(stay.folioLines[0].vatRemoved, "72.32");
});

test("the direct rate covers a verified PWD guest and only one statutory benefit is allowed", async () => {
  const { stays } = setup();
  const body = arrival();
  body.set("walkInDiscount", "on");
  await redirected(createCheckInAction({}, body), "/check-ins/stay0/payment");
  assert.equal(stays[0].finalAmount.toFixed(2), "180.00");
  const state = setup();
  body.set("guests.0.pwd", "on");
  assert.match((await createCheckInAction({}, body)).error, /verified/);
  body.set("guests.0.pwdVerified", "on");
  body.set("guests.0.pwdIdNumber", "test");
  body.set("guests.0.pwdExpiresOn", iso(day(-1)));
  assert.match((await createCheckInAction({}, body)).error, /expired/);
  body.set("guests.0.pwdExpiresOn", iso(day(10)));
  body.set("guests.0.isSeniorCitizen", "on");
  assert.match((await createCheckInAction({}, body)).error, /verified/);
  body.delete("guests.0.isSeniorCitizen");
  const lookup = db.idUploadSession.findUnique;
  db.idUploadSession.findUnique = args => {
    assert.equal(args.where.token, "upload");
    return { ...lookup(args), idBackFileKey: null };
  };
  await redirected(createCheckInAction({}, body), "/check-ins/stay0/payment");
  const snapshot = state.stays[0].guests[0];
  assert.equal(snapshot.pwdIdNumber, "TEST");
  assert.equal(+snapshot.pwdExpiresOn, +day(10));
  assert.ok(snapshot.pwdVerifiedAt);
  assert.equal(snapshot.pwdIdFrontFileKey, undefined);
  assert.equal(state.stays[0].finalAmount.toFixed(2), "128.57");
  assert.equal(state.stays[0].folioLines[0].walkInDiscount, "20.00");
});

test("a reserved stay gets the direct rate only when reception selects it at check-in", async () => {
  for (const direct of [false, true]) {
    const { stays } = setup();
    await confirm(booking());
    const body = arrival(1);
    if (direct) body.set("walkInDiscount", "on");
    body.set("quotedAmount", direct ? "180.00" : "200.00");
    await redirected(createCheckInAction({}, body), "/check-ins/stay0/payment");
    assert.equal(stays[0].finalAmount.toFixed(2), direct ? "180.00" : "200.00");
    assert.equal(stays[0].folioLines[0].walkInDiscount, direct ? "20.00" : "0.00");
    await redirected(createCheckInAction({}, body), "/check-ins/stay0/payment");
    assert.equal(stays.length, 1);
  }
});

test("a shared shift is required, tracks multiple staff names and rejects stale or unexplained closing counts", async () => {
  const state = setup();
  state.shift = null;
  await redirected(createCheckInAction({}, arrival()), "/check-ins/stay0/payment");
  const pay = (expectedCashierId = "desk") => recordPaymentAction({}, form({
    ...privateCashDeposit, expectedCashierId, checkInId: "stay0", paymentMethod: "CASH",
    expectedBalance: "200.00", expectedLines: "line0", cashTendered: "1300.00",
  }));
  assert.match((await pay()).error, /Open a cashier shift/);
  assert.equal(state.stays[0].payments.length, 0);
  assert.equal(await openCashierShift("", form({ openingCash: "500.00" })), "");
  assert.match(await openCashierShift("", form({ openingCash: "500.00" })), /already has an open shift/);
  db.user.findUnique = () => ({ id: "other", level: "RECEPTIONIST" });
  await redirected(pay("other"), "/check-ins/stay0/receipt/receipt1");
  await redirected(pay("other"), "/check-ins/stay0/receipt/receipt1");
  assert.equal(state.movements.length, 2);
  assert.equal(state.movements[0].actorId, "other");
  assert.equal(state.movements[0].amount.toFixed(2), "200.00");
  const close = (version, reason = "") => closeCashierShift("", form({
    shiftId: "shift", version, countedCash: "1699.00", varianceReason: reason,
  }));
  assert.match(await close(2), /supervisor/);
  db.user.findUnique = () => ({ id: "manager", level: "MANAGER" });
  assert.match(await close(0, "One peso short"), /activity changed/);
  assert.match(await close(2), /Explain/);
  assert.equal(await close(2, "One peso short"), "");
  assert.equal(state.shift.closedById, "manager");
  assert.equal(state.shift.expectedCash.toFixed(2), "1700.00");
  assert.equal(state.shift.variance.toFixed(2), "-1.00");
  assert.match(await close(2, "One peso short"), /no longer open/);
});

test("only supervisors can review one closed discrepancy, without editing the closing counts", async () => {
  const { shift } = setup();
  Object.assign(shift, {
    expectedCash: new Prisma.Decimal("700.00"), countedCash: new Prisma.Decimal("698.50"),
    variance: new Prisma.Decimal("-1.50"), varianceReason: "Missing coins", review: null,
  });
  db.cashierShift.findUnique = ({ where }) => where.id === shift.id ? shift : null;
  db.cashierShiftReview = { create: ({ data }) => (shift.review = data) };

  const review = (note = "Checked drawer and change") =>
    reviewCashierShift("", form({ shiftId: shift.id, note }));
  assert.match(await review(), /manager or admin/);
  db.user.findUnique = () => ({ id: "manager", level: "MANAGER" });
  assert.match(await review(), /closed shifts/);
  shift.closedAt = new Date();
  const difference = shift.variance;
  shift.variance = new Prisma.Decimal(0);
  assert.match(await review(), /cash difference/);
  shift.variance = difference;
  assert.match(await review(" "), /review note/);
  assert.match(await review("x".repeat(501)), /review note/);

  const logStart = session.events.length;
  assert.equal(await review(), "");
  assert.equal(shift.review.reviewedById, "manager");
  assert.equal(shift.review.note, "Checked drawer and change");
  assert.equal(shift.expectedCash.toFixed(2), "700.00");
  assert.equal(shift.countedCash.toFixed(2), "698.50");
  assert.equal(shift.variance.toFixed(2), "-1.50");
  assert.equal(shift.varianceReason, "Missing coins");
  assert.match(await review(), /already been reviewed/);
  const reviews = session.events.slice(logStart).filter(event => event.action === "CASHIER_SHIFT_REVIEWED");
  assert.equal(reviews.length, 1);
  assert.equal(reviews[0].actorId, "manager");
  assert.equal(reviews[0].target, shift.id);
});

test("drawer reconciliation separates card and OTA, refunds, voids and deposit transfers", () => {
  const moves = [
    ["PAYMENT", "CASH", 200], ["PAYMENT", "GCASH", 300], ["PAYMENT", "AGODA_PREPAID", 500],
    ["REFUND", "CASH", 50], ["VOID", "CASH", 20], ["DEPOSIT_TAKEN", "CASH", 200],
    ["DEPOSIT_RETURNED", "CASH", 100], ["DEPOSIT_FORFEITED", "CASH", 100],
  ].map(([kind, method, amount]) => ({ kind, method, amount: new Prisma.Decimal(amount) }));
  const totals = drawerTotals(new Prisma.Decimal(500), moves);
  assert.equal(totals.expectedCash.toFixed(2), "730.00");
  assert.equal(totals.methods.get("GCASH").collected.toFixed(2), "300.00");
  assert.equal(totals.methods.get("AGODA_PREPAID").collected.toFixed(2), "500.00");
  assert.equal(totals.depositForfeited.toFixed(2), "100.00");
});

test("cash check-in collects the stay and deposit together, with a confirmed tender and one change calculation", async () => {
  const { stays, movements } = setup();
  await redirected(createCheckInAction({}, arrival()), "/check-ins/stay0/payment");
  const eventStart = session.events.length;
  const pay = (cashTendered, overrides = {}) => recordPaymentAction({}, form({
    ...privateCashDeposit, checkInId: "stay0", paymentMethod: "CASH", expectedBalance: "200.00", expectedLines: "line0",
    cashTendered, ...overrides,
  }));
  assert.match((await pay("1199.99")).error, /cash received/);
  assert.match((await pay("1200.001")).error, /cash received/);
  assert.match((await pay("1250.10", { cashReceivedConfirmed: "" })).error, /confirm how much cash/);
  assert.match((await pay("1250.10", { expectedCashierId: "different-staff" })).error, /your staff account/);
  assert.equal(stays[0].payments.length, 0);
  await redirected(pay("1250.10"), "/check-ins/stay0/receipt/receipt1");
  await redirected(pay("1250.10"), "/check-ins/stay0/receipt/receipt1");
  assert.equal(stays[0].payments.length, 1);
  assert.equal(stays[0].payments[0].amount.toFixed(2), "200.00");
  assert.deepEqual(movements.map(movement => [movement.kind, movement.amount.toFixed(2)]),
    [["PAYMENT", "200.00"], ["DEPOSIT_TAKEN", "1000.00"]]);
  const events = session.events.slice(eventStart).filter(event => event.action === "PAYMENT_RECORDED");
  assert.equal(events.length, 1);
  assert.equal(events[0].actorId, "desk");
  assert.match(events[0].reason, /Cash received PHP 250\.10 · Change PHP 50\.10/);
  const confirmations = session.events.slice(eventStart).filter(event => event.action === "CASH_COLLECTION_CONFIRMED");
  assert.equal(confirmations.length, 1);
  assert.equal(confirmations[0].actorId, "desk");
  assert.match(confirmations[0].reason, /Cash received PHP 1250\.10 · Refundable deposit PHP 1000\.00 · Change PHP 50\.10/);
});

test("the cash payment form shows the combined amount and names the cashier in the confirmation", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { createElement } = await import("react");
  const { PaymentForm } = await import("../components/check-ins/payment-form.tsx");
  const html = renderToStaticMarkup(createElement(PaymentForm, {
    checkInId: "stay0", cashierId: "desk", cashierName: "Martina Martinez", totalAmount: "1350.00",
    depositAmount: "1000.00", expectedLines: "line0", pending: true, reserved: true, primaryGuestEmail: null,
  }));
  assert.match(html, /Amount to collect<\/p><p[^>]*>₱2,350\.00<\/p>/);
  assert.match(html, /Stay payment.{0,10}Cash<\/dt><dd>₱1,350\.00/);
  assert.match(html, /Refundable deposit · Cash<\/dt><dd>₱1,000\.00/);
  assert.match(html, /name="cashReceivedConfirmed"/);
  assert.match(html, /I, Martina Martinez, confirm I received/);
});

test("verified full OTA prepayments settle only the original balance of a reserved stay", async () => {
  for (const paymentMethod of ["BOOKING_COM_PREPAID", "AGODA_PREPAID"]) {
    const { stays } = setup();
    await redirected(createCheckInAction({}, arrival()), "/check-ins/stay0/payment");
    const pay = (otaAmount, referenceNumber = "OTA-TEST") => recordPaymentAction({}, form({
      ...privateDeposit, checkInId: "stay0", paymentMethod, expectedBalance: "200.00", expectedLines: "line0", otaAmount, referenceNumber,
    }));
    assert.match((await pay("200")).error, /pending reservation/);
    const state = setup();
    await confirm(booking());
    await redirected(createCheckInAction({}, arrival(1)), "/check-ins/stay0/payment");
    assert.match((await pay("200", "")).error, /booking reference/);
    assert.match((await pay("199.99")).error, /full balance/);
    assert.match((await pay("200.01")).error, /full balance/);
    assert.equal(state.stays[0].payments.length, 0);
    await redirected(pay("200.00"), "/check-ins/stay0/receipt/receipt1");
    await redirected(pay("200.00"), "/check-ins/stay0/receipt/receipt1");
    const [stay] = state.stays;
    assert.equal(stay.payments.length, 1);
    assert.equal(stay.status, "CHECKED_IN");
    assert.equal(stay.payments[0].method, paymentMethod);
    assert.equal(stay.payments[0].referenceNumber, "OTA-TEST");
    assert.equal(stays[0].payments.length, 0);

    db.user.findUnique = () => ({ id: "manager", level: "MANAGER" });
    assert.equal(await correctPayment("", form({
      checkInId: "stay0", paymentId: "receipt1", kind: "VOIDED", reason: "Entered the wrong booking reference", confirmed: "on",
    })), "");
    await redirected(recordPaymentAction({}, form({
      checkInId: "stay0", paymentMethod, expectedBalance: "200.00", expectedLines: "line0",
      otaAmount: "200.00", referenceNumber: "OTA-CORRECTED", correctionCount: "1",
    })), "/check-ins/stay0/receipt/receipt2");
    assert.equal(stay.payments[1].referenceNumber, "OTA-CORRECTED");
  }
});

async function inHouse() {
  const state = setup();
  await redirected(createCheckInAction({}, arrival()), "/check-ins/stay0/payment");
  await redirected(recordPaymentAction({}, form({ ...privateCashDeposit, checkInId: "stay0", paymentMethod: "CASH", cashTendered: "1200.00", expectedBalance: "200.00", expectedLines: "line0" })), "/check-ins/stay0/receipt/receipt1");
  const stay = state.stays[0];
  stay.guests[0].id = "guest";
  return { ...state, stay };
}

test("a supervisor can reopen a paid folio once, with the original receipt lines retained", async () => {
  const { stay, corrections } = await inHouse();
  const correction = form({
    checkInId: stay.id, paymentId: "receipt1", kind: "VOIDED", reason: "Recorded before receiving cash", confirmed: "on",
  });
  assert.match(await correctPayment("", correction), /manager or admin/);
  db.user.findUnique = () => ({ id: "manager", level: "MANAGER" });
  assert.equal(await correctPayment("", correction), "");
  assert.equal(stay.payments[0].status, "VOIDED");
  assert.equal(stay.folioLines[0].paymentId, null);
  assert.deepEqual(corrections[0].originalLineIds, ["line0"]);
  assert.equal(corrections[0].correctedById, "manager");
  assert.equal(stay.status, "CHECKED_IN");
  assert.match(await correctPayment("", correction), /already been corrected/);
  assert.equal(corrections.length, 1);
  const settle = revision => form({ ...cashConfirmation, expectedCashierId: "manager", checkInId: stay.id, paymentMethod: "CASH", cashTendered: "200.00",
    expectedBalance: "200.00", expectedLines: "line0", correctionCount: revision });
  assert.match((await recordPaymentAction({}, settle(0))).error, /payment was corrected/);
  await redirected(recordPaymentAction({}, settle(1)), "/check-ins/stay0/receipt/receipt2");
  assert.equal(stay.folioLines[0].paymentId, "receipt2");
  assert.deepEqual(corrections[0].originalLineIds, ["line0"]);
});

test("a noncash refund requires provider confirmation and an in-house stay", async () => {
  const { stay, corrections } = await inHouse();
  stay.payments[0].method = "GCASH";
  db.user.findUnique = () => ({ id: "manager", level: "MANAGER" });
  const fields = { checkInId: stay.id, paymentId: "receipt1", kind: "REFUNDED", reason: "Refund confirmed" };
  assert.match(await correctPayment("", form(fields)), /Confirm/);
  assert.match(await correctPayment("", form({ ...fields, confirmed: "on" })), /refund reference/);
  const request = form({ ...fields, confirmed: "on", refundReference: "REFUND-123" });
  stay.status = "CHECKED_OUT";
  assert.match(await correctPayment("", request), /in-house/);
  stay.status = "CHECKED_IN";
  assert.equal(await correctPayment("", request), "");
  assert.equal(stay.payments[0].status, "REFUNDED");
  assert.equal(corrections[0].refundReference, "REFUND-123");
});

test("fixed charges cannot be repriced or replayed and only unpaid lines are collected", async () => {
  const { stay } = await inHouse();
  const charge = { checkInId: stay.id, version: 1, code: "TOWEL", quantity: 2, amount: "100.00", rate: "50.00" };
  assert.match(await postCharge("", form({ ...charge, code: "OTHER" })), /listed/);
  assert.match(await postCharge("", form({ ...charge, rate: "1.00" })), /changed/);
  assert.match(await postCharge("", form({ ...charge, beneficiary: "fraud" })), /eligibility/);
  assert.equal(await postCharge("", form(charge)), "");
  assert.match(await postCharge("", form(charge)), /changed/);
  assert.equal(stay.finalAmount.toFixed(2), "300.00");
  await redirected(checkOutStayAction(form({ checkInId: stay.id })), "/check-ins/stay0?checkOutError=1");
  assert.equal(stay.status, "CHECKED_IN");
  const pay = (expectedBalance, expectedLines = "line1") => recordPaymentAction({}, form({ ...cashConfirmation, checkInId: stay.id, paymentMethod: "CASH", cashTendered: expectedBalance, expectedBalance, expectedLines }));
  assert.match((await pay("100.00", "line0")).error, /balance/);
  assert.match((await pay("200.00")).error, /balance/);
  await redirected(pay("100.00"), "/check-ins/stay0/receipt/receipt2");
  assert.equal(stay.payments[1].amount.toFixed(2), "100.00");
  assert.deepEqual(stay.folioLines.map(l => l.paymentId), ["receipt1", "receipt2"]);
  await redirected(pay("100.00"), "/check-ins/stay0/receipt/receipt2");
  assert.equal(stay.payments.length, 2);
  assert.equal(await changeKeycardDeposit("", form({
    checkInId: stay.id, operation: "RETURN", depositId: "keycard1", remaining: "1000.00",
  })), "");
  await redirected(checkOutStayAction(form({ checkInId: stay.id })), "/check-ins/stay0");
  assert.equal(stay.status, "CHECKED_OUT");
});

test("extensions lock availability and use the current listed rate only for additional nights", async () => {
  const { stay, room, bookings } = await inHouse();
  room.baseRatePerNight = new Prisma.Decimal(150);
  const charge = form({ checkInId: stay.id, version: 1, code: "EXTENSION", start: iso(day(2)),
    until: iso(day(4)), amount: "300.00", rate: "150.00" });
  bookings.push({ status: "CONFIRMED", id: "blocking", arrival: day(3), departure: day(4), guestCount: 1 });
  assert.match(await postCharge("", charge), /unavailable/);
  assert.equal(iso(stay.checkOutDate), iso(day(2)));
  bookings.pop();
  stay.guests[0].primaryIdExpiresOn = day(3);
  assert.match(await postCharge("", charge), /cannot extend past that date/);
  stay.guests[0].primaryIdExpiresOn = day(4);
  assert.equal(await postCharge("", charge), "");
  assert.equal(iso(stay.checkOutDate), iso(day(4)));
  assert.equal(stay.finalAmount.toFixed(2), "500.00");
  assert.equal(stay.roomRatePerNight.toNumber(), 100);
  assert.match(await postCharge("", charge), /changed/);
});

test("cash deposits stay outside sales, block checkout, and can only be released once", async () => {
  const { stay, movements } = await inHouse();
  db.lockerDeposit = {
    create: ({ data }) => {
      const value = { ...data, id: "deposit" + stay.deposits.length, status: "HELD" };
      stay.deposits.push(value);
      return value;
    },
    findUnique: ({ where }) => stay.deposits.find(d => Object.keys(where).every(k => d[k] === where[k])),
    updateMany: ({ where, data }) => {
      const d = db.lockerDeposit.findUnique({ where });
      if (!d) return { count: 0 };
      Object.assign(d, data);
      return { count: 1 };
    },
  };
  const take = { checkInId: stay.id, operation: "TAKE", guestEntryId: "guest", version: 0, lockNumber: "a-7", amount: "2" };
  const change = props => changeDeposit("", form({ checkInId: stay.id, ...props }));
  assert.match(await change({ ...take, guestEntryId: "wrong" }), /Select a guest/);
  assert.equal(await change(take), "");
  assert.match(await change(take), /changed/);
  assert.equal(stay.deposits[0].amount, 100);
  assert.equal(stay.deposits[0].lockNumber, "A-7");
  await redirected(checkOutStayAction(form({ checkInId: stay.id })), "/check-ins/stay0?checkOutError=1");
  const lost = { operation: "LOST", depositId: "deposit0", reason: "Lock not returned" };
  assert.match(await change(lost), /manager/);
  const returned = { operation: "RETURNED", depositId: "deposit0" };
  assert.equal(await change(returned), "");
  assert.match(await change(returned), /no longer/);
  assert.equal(await change({ ...take, version: 1, lockNumber: "B" }), "");
  db.user.findUnique = () => ({ id: "manager", level: "MANAGER" });
  assert.match(await change({ operation: "LOST", depositId: "deposit1" }), /manager/);
  assert.equal(await change({ ...lost, depositId: "deposit1" }), "");
  assert.equal(stay.deposits[1].closedById, "manager");
  assert.equal(stay.deposits[1].reason, lost.reason);
  assert.deepEqual(stay.deposits.map(d => d.status), ["RETURNED", "LOST"]);
  assert.deepEqual(movements.map(m => m.kind), [
    "PAYMENT", "DEPOSIT_TAKEN", "DEPOSIT_TAKEN", "DEPOSIT_RETURNED", "DEPOSIT_TAKEN", "DEPOSIT_FORFEITED",
  ]);
  assert.equal(stay.finalAmount.toFixed(2), "200.00");
  assert.equal(stay.payments.length, 1);
  assert.equal(await changeKeycardDeposit("", form({
    checkInId: stay.id, operation: "RETURN", depositId: "keycard1", remaining: "1000.00",
  })), "");
  await redirected(checkOutStayAction(form({ checkInId: stay.id })), "/check-ins/stay0");
  assert.match(await change(take), /in-house/);
});

test("a held keycard deposit pays one lost-card charge and returns the remaining cash before checkout", async () => {
  const { stay, movements, shift } = await inHouse();
  const deposits = stay.keycardDeposits;
  db.folioLine.findFirst = ({ where }) => {
    const line = where.checkInId === stay.id && stay.folioLines.find(line => line.id === where.id);
    return line && { ...line, amount: new Prisma.Decimal(line.amount) };
  };
  const change = props => changeKeycardDeposit("", form({ checkInId: stay.id, ...props }));
  assert.equal(deposits[0].amount.toFixed(2), "1000.00");
  await redirected(checkOutStayAction(form({ checkInId: stay.id })), "/check-ins/stay0?checkOutError=1");
  const fee = { checkInId: stay.id, version: 1, code: "LOST_KEYCARD", rate: "300.00", amount: "300.00" };
  assert.match(await postCharge("", form({ ...fee, beneficiary: "wrong" })), /Select the guest/);
  assert.equal(await postCharge("", form({ ...fee, beneficiary: "guest" })), "");
  assert.match(await postCharge("", form({ ...fee, beneficiary: "guest" })), /folio changed/);
  const apply = { operation: "APPLY", depositId: "keycard1", feeId: "line1", remaining: "1000.00" };
  const pay = await recordPaymentAction({}, form({ checkInId: stay.id, paymentMethod: "KEYCARD_DEPOSIT" }));
  assert.match(pay.error, /valid payment method/);
  assert.equal(await change(apply), "");
  assert.match(await change(apply), /amount held has changed/);
  assert.equal(stay.payments[1].method, "KEYCARD_DEPOSIT");
  assert.equal(stay.folioLines[1].paymentId, stay.payments[1].id);
  await redirected(checkOutStayAction(form({ checkInId: stay.id })), "/check-ins/stay0?checkOutError=1");
  assert.equal(await change({ ...apply, operation: "RETURN", remaining: "700.00" }), "");
  assert.equal(deposits[0].returnedAmount.toFixed(2), "700.00");
  assert.match(await change({ ...apply, operation: "RETURN", remaining: "700.00" }), /already been settled/);
  assert.equal(drawerTotals(shift.openingCash, movements).expectedCash.toFixed(2), "500.00");
  await redirected(checkOutStayAction(form({ checkInId: stay.id })), "/check-ins/stay0");
});

test("personal-use service prices use only a verified guest on this stay", async () => {
  const { stay } = await inHouse();
  stay.guests[0].pwdVerifiedAt = day(0);
  stay.guests[0].pwdExpiresOn = day(1);
  const line = { checkInId: stay.id, version: 1, code: "BLANKET", quantity: 1, amount: "71.43", rate: "100.00" };
  assert.match(await postCharge("", form({ ...line, beneficiary: "regular" })), /eligibility/);
  assert.equal(await postCharge("", form({ ...line, beneficiary: "guest" })), "");
  assert.equal(stay.folioLines[1].pwdDiscount, "17.86");
  assert.equal(stay.folioLines[1].vat, "0.00");
  assert.equal(stay.finalAmount.toFixed(2), "271.43");
});
