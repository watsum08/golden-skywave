import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime.js";
import { Prisma } from "@prisma/client";
import { readAiosellInventory, readAiosellProperty, readAiosellRates } from "../lib/aiosell.ts";
import { iso, today } from "../lib/reservations/calendar.ts";
import { channelInventory } from "../lib/reservations/channel-preview.ts";
import { mockSession } from "./session.mjs";

const day = value => new Date(`2026-12-${value}T00:00:00Z`);

const credentials = { partnerId: "test-pms", hotelCode: "test-hotel", username: "test-user", password: "test-secret" };
const property = {
  hotel_id: "TEST-HOTEL", hotel_name: "Trial property", currency: "PHP", timezone: "Asia/Manila",
  rooms: [{ room_id: "double", room_name: "Double room standard", count: 3, active: true,
    rateplans: [{ rateplan_id: "double-2", rateplan_name: "Room Only", occupancy: 2 }] }],
  connected_channels: [{ operation: "inventory", partner_id: "booking.com" }, { operation: "rates", partner_id: "agoda" }],
};

test("Aiosell uses Basic Auth and reads property inventory and rates over inclusive dates", async t => {
  const fetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = fetch; });
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options });
    assert.equal(options.headers.Authorization, "Basic " + Buffer.from("test-user:test-secret").toString("base64"));
    assert.equal(options.redirect, "error");
    if (options.method === "GET") return Response.json(property);
    const { type } = JSON.parse(options.body);
    const updates = type === "inventory" ? [
      { startDate: "2026-12-13", endDate: "2026-12-15", rooms: [{ roomCode: "double", available: 4 }] },
      { startDate: "2026-12-16", endDate: "2026-12-16", rooms: [{ roomCode: "double", available: 0 }] },
    ] : [{ startDate: "2026-12-15", endDate: "2026-12-17", rates: [
      { roomCode: "double", rateplanCode: "other-plan", rate: 999 }, { roomCode: "double", rateplanCode: "double-2", rate: 1950.5 },
    ] }];
    return Response.json({ hotelCode: "TEST-HOTEL", updates });
  };
  assert.deepEqual(await readAiosellProperty(credentials), property);
  const inventory = await readAiosellInventory(credentials, "double", "2026-12-14", "2026-12-16");
  const rates = await readAiosellRates(credentials, "double", "double-2", "2026-12-14", "2026-12-16");
  assert.deepEqual([...inventory], [["2026-12-14", 4], ["2026-12-15", 4], ["2026-12-16", 0]]);
  assert.deepEqual([...rates], [["2026-12-15", 1950.5], ["2026-12-16", 1950.5]]);
  assert.equal(requests[0].url, "https://live.aiosell.com/api/v2/cm/property_details/test-hotel?partnerId=test-pms");
  for (const [index, type] of ["inventory", "rates"].entries()) {
    const { url, options } = requests[index + 1];
    assert.equal(url, "https://live.aiosell.com/api/v2/cm/data/test-pms");
    assert.deepEqual(JSON.parse(options.body), { type, hotelCode: "test-hotel", startDate: "2026-12-14", endDate: "2026-12-16" });
  }
  globalThis.fetch = async () => Response.json({ success: false, message: "test-secret" }, { status: 401 });
  await assert.rejects(readAiosellProperty(credentials), error => /did not authorize/.test(error.message) && !error.message.includes("test-secret"));
  globalThis.fetch = async () => Response.json({ ...property, hotel_id: "wrong-hotel" });
  await assert.rejects(readAiosellProperty(credentials), /different hotel/);
});

test("channel inventory excludes closed rooms, counts dorm beds and preserves departure day availability", () => {
  const room = {
    type: "STANDARD", status: "AVAILABLE", capacityAdults: 2, capacityChildren: 0,
    baseRatePerNight: new Prisma.Decimal(1500), cleaningTasks: [], checkIns: [], reservations: [],
  };
  const privatePreview = channelInventory([
    room,
    { ...room, status: "MAINTENANCE" },
    { ...room, status: "CLEANING", reservations: [{ arrival: day(14), departure: day(16), guestCount: 1 }] },
  ], day(14), day(14));
  assert.deepEqual(privatePreview.rates, ["1500.00"]);
  assert.deepEqual(privatePreview.days.slice(0, 3).map(entry => entry.available), [1, 1, 2]);
  const dorm = {
    ...room, type: "DORM", status: "OCCUPIED", capacityAdults: 9, baseRatePerNight: new Prisma.Decimal(350),
    cleaningTasks: [{ bedNumber: 2 }],
    checkIns: [{ checkInDate: day(10), checkOutDate: day(15), totalGuests: 1, guests: [{ bedNumber: 1 }] }],
    reservations: [{ arrival: day(14), departure: day(16), guestCount: 3 }],
  };
  const dormPreview = channelInventory([dorm], day(14), day(14));
  assert.deepEqual(dormPreview.rates, ["350.00"]);
  assert.deepEqual(dormPreview.days.slice(0, 3).map(entry => entry.available), [4, 6, 9]);
  assert.equal(dormPreview.days.length, 14);
  const overdue = { ...dorm, checkIns: [{ ...dorm.checkIns[0], checkOutDate: day(13) }] };
  assert.equal(channelInventory([overdue], day(16), day(14)).days[0].available, 8);
});

test("channel calendar shows local inventory without credentials and compares a mapped Aiosell plan for supervisors", async t => {
  process.env.NODE_ENV = "development";
  const fixtureEnv = { AIOSELL_PARTNER_ID: credentials.partnerId, AIOSELL_HOTEL_CODE: credentials.hotelCode,
    AIOSELL_API_USERNAME: credentials.username, AIOSELL_API_PASSWORD: credentials.password };
  const previousEnv = Object.fromEntries(Object.keys(fixtureEnv).map(key => [key, process.env[key]]));
  const fetch = globalThis.fetch;
  t.after(() => {
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    globalThis.fetch = fetch;
  });
  for (const key of Object.keys(fixtureEnv)) delete process.env[key];
  globalThis.fetch = () => assert.fail("Disconnected preview called Aiosell");
  const actor = { id: "manager", level: "MANAGER" };
  const db = {
    user: { findUnique: () => actor },
    room: { findMany: ({ where }) => {
      assert.equal(where.name, "Double room");
      return [{ roomNumber: "201", status: "AVAILABLE", type: "STANDARD", capacityAdults: 2, capacityChildren: 0,
        baseRatePerNight: new Prisma.Decimal(1500), reservations: [], checkIns: [], cleaningTasks: [] }];
    } },
  };
  mockSession(db);
  globalThis.prisma = db;
  const { default: Channels } = await import("../app/reservations/channels/page.tsx");
  const render = async params => renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: {} },
    await Channels({ searchParams: Promise.resolve(params) })));
  const local = await render({});
  assert.match(local, /Aiosell PMS API access is needed/);
  assert.match(local, /Rooms 201/);
  assert.match(local, /PMS units available/);
  assert.match(local, /Booking.com listed quantity \(snapshot\)<\/dt><dd[^>]*>16 rooms/);
  assert.match(local, /Booking.com room type ID<\/dt><dd[^>]*>1773403401/);

  Object.assign(process.env, fixtureEnv);
  let noValues = false;
  const calls = [];
  globalThis.fetch = async (url, request) => {
    if (request.method === "GET") return Response.json(property);
    const filters = JSON.parse(request.body);
    calls.push(filters);
    const date = iso(today());
    return Response.json({ hotelCode: credentials.hotelCode, updates: noValues ? [] : [{ startDate: date, endDate: date,
      ...(filters.type === "inventory" ? { rooms: [{ roomCode: "double", available: 3 }] } :
        { rates: [{ roomCode: "double", rateplanCode: "double-2", rate: 1835.5 }] }),
    }] });
  };
  const compared = await render({ room: "double", plan: "double-2" });
  assert.match(compared, /Double room standard/);
  assert.match(compared, /<td>1<\/td><td>3<\/td><td>₱1,835\.50<\/td>/);
  assert.doesNotMatch(compared, /test-secret/);
  assert.deepEqual(calls.map(call => call.type), ["inventory", "rates"]);
  assert.equal(calls[0].endDate, iso(new Date(+today() + 13 * 86400000)));
  noValues = true;
  const noCalendar = await render({ room: "double", plan: "other-room-plan" });
  assert.match(noCalendar, /Choose a rate plan for the selected Aiosell room type/);
  assert.match(noCalendar, /Aiosell returned no inventory/);
  assert.equal(calls.at(-1).type, "inventory");

  actor.level = "RECEPTIONIST";
  globalThis.fetch = () => assert.fail("Restricted preview called Aiosell");
  db.room.findMany = () => assert.fail("Restricted preview queried rooms");
  await assert.rejects(render({}), error => error.digest?.startsWith("NEXT_REDIRECT"));
});
