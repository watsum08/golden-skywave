import assert from "node:assert/strict";
import { test } from "node:test";
import { readAiosellSandboxProperty, testAiosellSandboxPush } from "../lib/aiosell.ts";
import { authorizeAiosellSandbox, readSandboxReservation } from "../lib/aiosell-sandbox-reservations.ts";

const property = {
  hotel_id: "sandbox-pms", hotel_name: "Sandbox PMS", currency: "INR", timezone: "Asia/Kolkata",
  rooms: [{ room_id: "executive", room_name: "Executive", active: true, count: 25,
    rateplans: [{ rateplan_id: "executive-s-ep", rateplan_name: "Room Only", occupancy: 1 }] }],
  connected_channels: [{ operation: "inventory", partner_id: "agoda" }, { operation: "rates", partner_id: "agoda" }],
};
const input = { date: "2026-12-20", roomCode: "executive", rateplanCode: "executive-s-ep", available: 5, rate: 1749, channel: "agoda" };
const dateRange = { startDate: input.date, endDate: input.date };

test("the sandbox tester uses only the documented sandbox property and the four exact push formats", async t => {
  const fetch = globalThis.fetch;
  process.env.AIOSELL_SANDBOX_USERNAME = "fixture-user";
  process.env.AIOSELL_SANDBOX_PASSWORD = "fixture-password";
  process.env.AIOSELL_HOTEL_CODE = "live-property";
  t.after(() => {
    globalThis.fetch = fetch;
    delete process.env.AIOSELL_SANDBOX_USERNAME;
    delete process.env.AIOSELL_SANDBOX_PASSWORD;
    delete process.env.AIOSELL_HOTEL_CODE;
  });
  const calls = [];
  globalThis.fetch = async (url, request) => {
    const { pathname, search } = new URL(url);
    assert.ok(url.startsWith("https://live.aiosell.com/api/v2/cm/"));
    assert.equal(request.headers.Authorization, "Basic " + Buffer.from("fixture-user:fixture-password").toString("base64"));
    const body = request.body && JSON.parse(request.body);
    calls.push({ pathname, body });
    if (request.method === "GET") {
      assert.equal(search, "?partnerId=sample-pms");
      return Response.json(property);
    }
    assert.equal(body.hotelCode, "sandbox-pms");
    if (body.type === "inventory") return Response.json({ hotelCode: "sandbox-pms", updates: [{
      ...dateRange, rooms: [{ roomCode: input.roomCode, available: input.available }],
    }] });
    if (body.type === "rates") return Response.json({ hotelCode: "sandbox-pms", updates: [{
      ...dateRange, rates: [{ roomCode: input.roomCode, rateplanCode: input.rateplanCode, rate: input.rate }],
    }] });
    return Response.json({ success: true, message: "Updated successfully" });
  };
  assert.equal((await readAiosellSandboxProperty()).hotel_id, "sandbox-pms");
  calls.length = 0;
  assert.deepEqual(await testAiosellSandboxPush(input, () => {}), {
    available: 5, rate: 1749, inventoryMatches: true, rateMatches: true,
  });
  assert.deepEqual(calls.map(call => call.pathname.replace("/api/v2/cm", "")), [
    "/property_details/sandbox-pms", "/update/sample-pms", "/update-rates/sample-pms", "/update/sample-pms",
    "/update-rates/sample-pms", "/data/sample-pms", "/data/sample-pms",
  ]);
  assert.deepEqual(calls[1].body.updates, [{ ...dateRange, rooms: [{ roomCode: "executive", available: 5 }] }]);
  assert.deepEqual(calls[2].body.updates, [{ ...dateRange, rates: [{ roomCode: "executive", rateplanCode: "executive-s-ep", rate: 1749 }] }]);
  assert.deepEqual(calls[3].body.toChannels, ["agoda"]);
  assert.deepEqual(calls[4].body.toChannels, ["agoda"]);
  assert.equal(calls[3].body.updates[0].rooms[0].restrictions.minimumStay, 1);
  assert.equal(calls[4].body.updates[0].rates[0].restrictions.maximumStay, null);
  calls.length = 0;
  await assert.rejects(testAiosellSandboxPush({ ...input, roomCode: "other" }, () => {}), /shared sandbox property mapping/);
  assert.equal(calls.length, 1);
  globalThis.fetch = async () => Response.json({ success: false, message: "Authentication Required!" }, { status: 400 });
  await assert.rejects(readAiosellSandboxProperty(), /did not authorize/);
});

const reservation = {
  hotelCode: "SANDBOX-PMS", channel: "Booking.com", bookingId: "fixture-15", action: "book", bookedOn: "2026-12-14 10:30:00",
  segment: "OTA", checkin: "2026-12-20", checkout: "2026-12-22", pah: false,
  amount: { amountBeforeTax: 100, amountAfterTax: 112, tax: 12, currency: "INR" },
  rooms: [{ roomCode: "executive", rateplanCode: "executive-s-ep", occupancy: { adults: 1, children: 0 }, prices: [{ date: "2026-12-20", sellRate: 112 }] }],
};
const webhook = (payload, authorization) => new Request("https://example.test/api/integrations/aiosell/sandbox/reservations", {
  method: "POST", headers: { "Content-Type": "application/json", ...(authorization && { authorization }) }, body: JSON.stringify(payload),
});

test("sandbox webhook validation handles optional guest fields and keeps payment data out", async t => {
  process.env.AIOSELL_SANDBOX_WEBHOOK_USERNAME = "fixture-webhook";
  process.env.AIOSELL_SANDBOX_WEBHOOK_PASSWORD = "fixture-webhook-password";
  t.after(() => {
    delete process.env.AIOSELL_SANDBOX_WEBHOOK_USERNAME;
    delete process.env.AIOSELL_SANDBOX_WEBHOOK_PASSWORD;
  });
  const auth = "Basic " + Buffer.from("fixture-webhook:fixture-webhook-password").toString("base64");
  assert.equal(authorizeAiosellSandbox(webhook(reservation)), 401);
  assert.equal(authorizeAiosellSandbox(webhook(reservation, auth)), 200);
  const result = await readSandboxReservation(webhook({ ...reservation, guest: null, creditCard: { cvv: "unused" } }));
  assert.equal(result.channel, "booking.com");
  assert.equal(result.pah, false);
  assert.equal(Object.hasOwn(result, "creditCard"), false);
  assert.equal(await readSandboxReservation(webhook({ ...reservation, hotelCode: "real-hotel" })), null);
  assert.equal(await readSandboxReservation(webhook({ ...reservation, checkout: reservation.checkin })), null);
  const cancelled = await readSandboxReservation(webhook({ hotelCode: "sandbox-pms", channel: "booking.com", bookingId: "15", action: "cancel" }));
  assert.equal(cancelled.action, "cancel");
});

test("sandbox webhook saves full modifications, handles retries and rejects changes from non-sandbox hotels", async t => {
  process.env.NODE_ENV = "development";
  process.env.AIOSELL_SANDBOX_WEBHOOK_USERNAME = "fixture-webhook";
  process.env.AIOSELL_SANDBOX_WEBHOOK_PASSWORD = "fixture-webhook-password";
  t.after(() => {
    delete process.env.AIOSELL_SANDBOX_WEBHOOK_USERNAME;
    delete process.env.AIOSELL_SANDBOX_WEBHOOK_PASSWORD;
    delete globalThis.prisma;
  });
  const auth = "Basic " + Buffer.from("fixture-webhook:fixture-webhook-password").toString("base64");
  let saved;
  let writes = 0;
  const db = {
    aiosellSandboxReservation: {
      findUnique: ({ where }) => {
        assert.deepEqual(where.hotelCode_channel_bookingId, { hotelCode: "sandbox-pms", channel: "booking.com", bookingId: "fixture-15" });
        return saved;
      },
      upsert: ({ create, update }) => { saved = saved ? { ...saved, ...update } : create; writes++; },
    },
    $transaction: operation => operation(db),
  };
  globalThis.prisma = db;
  assert.equal((await import("../lib/prisma.ts")).prisma, db);
  const { POST } = await import("../app/api/integrations/aiosell/sandbox/reservations/route.ts");
  const send = (payload, authorization = auth) => POST(webhook(payload, authorization));
  assert.equal((await send(reservation, "Basic wrong")).status, 401);
  assert.equal((await send({ ...reservation, hotelCode: "property" })).status, 400);
  assert.equal(writes, 0);
  assert.equal((await (await send(reservation)).json()).success, true);
  assert.equal((await send(reservation)).status, 200);
  assert.equal(writes, 1);
  assert.equal(saved.action, "book");
  assert.equal(saved.snapshot.checkout, "2026-12-22");
  assert.equal((await send({ ...reservation, action: "modify", checkout: "2026-12-23", pah: true, creditCard: { cvv: "unused" } })).status, 200);
  assert.equal(saved.action, "modify");
  assert.equal(saved.snapshot.checkout, "2026-12-23");
  assert.equal(saved.snapshot.pah, true);
  assert.equal(Object.hasOwn(saved.snapshot, "creditCard"), false);
  const cancelled = { action: "cancel", bookingId: reservation.bookingId, hotelCode: reservation.hotelCode, channel: reservation.channel };
  assert.equal((await send(cancelled)).status, 200);
  assert.equal((await send(cancelled)).status, 200);
  assert.equal((await send({ ...reservation, action: "modify" })).status, 200);
  assert.equal(saved.action, "cancel");
  assert.equal(saved.fingerprint, null);
  assert.equal(writes, 3);
});
