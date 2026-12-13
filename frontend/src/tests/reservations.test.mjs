import { mockSession } from "./session.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { dateOnly, iso, peakGuests, stayWindow, today } from "../lib/reservations/calendar.ts";

const require = createRequire(import.meta.url);
process.env.NODE_ENV = "development";

require("next/cache").revalidatePath = () => {};
const db = {};
const session = mockSession(db);
globalThis.prisma = db;
assert.equal((await import("../lib/prisma.ts")).prisma, db);
const { saveBooking, releaseBooking, searchRooms } = await import("../app/reservations/actions.ts");
const { createCheckInAction } = await import("../app/check-ins/new/actions.ts");
const { cancelPendingStayAction, checkOutStayAction, confirmDormBeds } = await import("../app/check-ins/[checkInId]/actions.ts");
const { postCharge } = await import("../app/check-ins/[checkInId]/folio-actions.ts");
const { changeDeposit } = await import("../app/check-ins/[checkInId]/deposits.ts");
const { recordPaymentAction } = await import("../app/check-ins/[checkInId]/payment/actions.ts");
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
    cleaningTasks: [], checkIns: [],
    id: "room", roomNumber: "101", type: "STANDARD", capacityAdults: 2,
    capacityChildren: 0, status: "AVAILABLE", baseRatePerNight: new Prisma.Decimal(100),
  };
  const state = { room, bookings: [], stays: [], events: [], expired: false };
  Object.assign(db, {
    $transaction: fn => fn(db),
    $queryRaw: () => [{ id: room.id }],
    user: { findUnique: () => ({ id: "desk", level: "RECEPTIONIST" }) },
    room: {
      findUnique: () => room,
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
        where.id ? b.id === where.id : b.requestId === where.requestId),
      findUniqueOrThrow: opts => db.reservation.findUnique(opts),
      create: ({ data }) => {
        const b = { ...data, id: "booking", status: "CONFIRMED", version: 1 };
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
        if (select?.deposits) return { ...stay, deposits: stay.deposits.filter(d => d.status === "HELD") };
        if (select?.folioLines?.where) return { ...stay, folioLines: stay.folioLines.filter(l => !l.paymentId) };
        return stay;
      },
      findUnique: opts => db.checkIn.findUniqueOrThrow(opts),
      findFirst: () => state.stays.find(s => s.status !== "CANCELLED"),
      create: ({ data }) => {
        const stay = { ...data, id: "stay" + state.stays.length, payments: [], deposits: [] };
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
    payment: { create: ({ data }) => {
      const stay = state.stays.find(s => s.id === data.checkInId);
      stay.payments.push(data);
      for (const line of data.folioLines.connect) stay.folioLines.find(l => l.id === line.id).paymentId = "receipt" + stay.payments.length;
      return { id: "receipt" };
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
  leadLastName: "Guest", phone: "123", email: "",
});
const confirm = data => redirected(saveBooking(undefined, "", form(data)), "/reservations/booking");
const arrival = version => form({
  roomId: "room", checkInDate: iso(day(0)), expectedCheckOutDate: iso(day(2)), guestCount: 1,
  ...(version ? { reservationId: "booking", reservationVersion: version } : {}),
  "guests.0.firstName": "Test", "guests.0.lastName": "Guest", "guests.0.phone": "123",
  "guests.0.nationality": "Filipino", "guests.0.primaryIdType": "PASSPORT",
  "guests.0.primaryIdExpiresOn": iso(day(90)),
  "guests.0.primaryIdNumber": "FAKE", "guests.0.primaryUploadSessionToken": "upload",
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
  await redirected(recordPaymentAction({}, form({ checkInId: "stay1", paymentMethod: "CASH", expectedBalance: "200.00", expectedLines: "line0" })), "/check-ins/stay1/receipt/receipt");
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
  db.room.findMany = () => hotelRooms.map(room => ({
    ...room, id: room.roomNumber, floor: 99, checkIns: [], cleaningTasks: [],
  })).sort((a, b) => a.roomNumber.localeCompare(b.roomNumber));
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
      { ...state.room, id: "dorm", roomNumber: "302", name: "Mixed Dorm", type: "DORM", capacityAdults: 5,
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
  db.guest.update = ({ where }) => {
    assert.equal(where.id, existing.id);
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
  assert.equal(state.stays[0].guests.create[0].guest.connect.id, existing.id);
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

test("returning guest reuses both pairs without uploads or extension", async () => {
  const { existing, body, state } = retained();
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
  const snapshot = state.stays[0].guests.create[0];
  assert.equal(snapshot.primaryIdExpiresOn.toISOString(), existing.primaryIdExpiresOn.toISOString());
  assert.equal(snapshot.seniorCitizenIdFrontFileKey, "other-front");
  assert.equal(snapshot.primaryIdBackFileKey, "stored-back");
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
    idFrontFileKey: "new-front", idBackFileKey: "new-back" });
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
  assert.equal(stays[0].guests.create[0].bedNumber, 7);
  Object.assign(stays[0], { room, guests: stays[0].guests.create, payments: [{ amount: stays[0].finalAmount }], status: "CHECKED_IN" });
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
  setup();
  await confirm(booking());
  const reserved = arrival(1);
  reserved.set("walkInDiscount", "on");
  assert.match((await createCheckInAction({}, reserved)).error, /reservations/);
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
  await redirected(createCheckInAction({}, body), "/check-ins/stay0/payment");
  assert.equal(state.stays[0].finalAmount.toFixed(2), "128.57");
  assert.equal(state.stays[0].folioLines[0].walkInDiscount, "20.00");
});

async function inHouse() {
  const state = setup();
  await redirected(createCheckInAction({}, arrival()), "/check-ins/stay0/payment");
  await redirected(recordPaymentAction({}, form({ checkInId: "stay0", paymentMethod: "CASH", expectedBalance: "200.00", expectedLines: "line0" })), "/check-ins/stay0/receipt/receipt");
  const stay = state.stays[0];
  Object.assign(stay, { room: state.room, guests: [{ id: "guest" }] });
  return { ...state, stay };
}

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
  const pay = (expectedBalance, expectedLines = "line1") => recordPaymentAction({}, form({ checkInId: stay.id, paymentMethod: "CASH", expectedBalance, expectedLines }));
  assert.match((await pay("100.00", "line0")).error, /balance/);
  assert.match((await pay("200.00")).error, /balance/);
  await redirected(pay("100.00"), "/check-ins/stay0/receipt/receipt");
  assert.equal(stay.payments[1].amount.toFixed(2), "100.00");
  assert.deepEqual(stay.folioLines.map(l => l.paymentId), ["receipt1", "receipt2"]);
  assert.match((await pay("100.00")).error, /no outstanding/);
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
  assert.equal(await postCharge("", charge), "");
  assert.equal(iso(stay.checkOutDate), iso(day(4)));
  assert.equal(stay.finalAmount.toFixed(2), "500.00");
  assert.equal(stay.roomRatePerNight.toNumber(), 100);
  assert.match(await postCharge("", charge), /changed/);
});

test("cash deposits stay outside sales, block checkout, and can only be released once", async () => {
  const { stay } = await inHouse();
  db.lockerDeposit = {
    create: ({ data }) => stay.deposits.push({ ...data, id: "deposit" + stay.deposits.length, status: "HELD" }),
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
  assert.equal(stay.finalAmount.toFixed(2), "200.00");
  assert.equal(stay.payments.length, 1);
  await redirected(checkOutStayAction(form({ checkInId: stay.id })), "/check-ins/stay0");
  assert.match(await change(take), /in-house/);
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
