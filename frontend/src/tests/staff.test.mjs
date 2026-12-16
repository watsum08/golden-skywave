import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import sharp from "sharp";
import { mockSession } from "./session.mjs";
import { hashPassword, verifyPassword } from "../lib/password.ts";
import { readUploadStatus } from "../lib/upload-status.ts";

process.env.NODE_ENV = "development";
process.env.PMS_DEV_USER_EMAIL = "legacy@example.test";
const user = { id: "staff", firstName: "Test", lastName: "Clerk", level: "RECEPTIONIST", active: true,
  mustChangePassword: false, email: "desk@example.test" };
const db = { $transaction: fn => fn(db), user: { findUnique: () => user } };
globalThis.prisma = db;
const { events, jar } = mockSession(db);
assert.equal((await import("../lib/prisma.ts")).prisma, db);
const { staffSession, digest, requireStaff } = await import("../lib/staff.ts");
const { bookingActor } = await import("../lib/reservations/access.ts");
const { checkInGrant, viewId } = await import("../lib/id-view.ts");
const { r2 } = await import("../lib/r2.ts");
const { manageStaff } = await import("../app/staff/actions.ts");
const { signIn, signOut, changePassword } = await import("../app/login/actions.ts");
const { POST: createUpload } = await import("../app/api/id-upload-sessions/route.ts");
const { GET: pollUpload, POST: sendPhotos } = await import("../app/api/id-upload-sessions/[token]/route.ts");
const { POST: sendLegacyPhotos } = await import("../app/api/uploads/id-photo-pair/route.ts");
const { GET: readUpload } = await import("../app/api/id-upload-sessions/[token]/image/[side]/route.ts");
const { GET: readGcash, POST: uploadGcash } = await import("../app/api/gcash-proofs/[token]/route.ts");
const { GET: readSignedForm, POST: uploadSignedForm } = await import("../app/api/signed-check-in-forms/[token]/route.ts");
const { POST: pulse } = await import("../app/api/session/route.ts");
const validSession = db.staffSession.findUnique;
const form = fields => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
};
const redirected = (promise, path) => assert.rejects(promise, e => e.digest?.includes(";" + path + ";"));
const reset = () => {
  jar.set("gsw-session", "f".repeat(64));
  db.staffSession.findUnique = validSession;
  Object.assign(user, { active: true, mustChangePassword: false, level: "RECEPTIONIST" });
};

test("no shared dev identity, expired or idle session, disabled employee, or temporary password grants front desk access", async () => {
  reset();
  assert.equal(await bookingActor(), "staff");
  jar.clear();
  await assert.rejects(bookingActor());
  reset();
  for (const key of ["expiresAt", "lastActive"]) {
    db.staffSession.findUnique = args => ({ ...validSession(args), [key]: new Date(0) });
    assert.equal(await staffSession(), null);
  }
  reset();
  user.active = false;
  assert.equal(await staffSession(), null);
  reset();
  user.mustChangePassword = true;
  await assert.rejects(bookingActor());
  await redirected(requireStaff(), "/account");
  reset();
  await redirected(requireStaff(["ADMIN"]), "/");
  assert.equal((await pulse(new Request("http://localhost/api/session"))).status, 403);
});

test("reception and housekeeping cannot manage staff, administrators cannot disable themselves, role changes revoke sessions", async () => {
  reset();
  const disable = form({ operation: "disable", id: "other" });
  for (const level of ["HOUSEKEEPING", "MANAGER", "RECEPTIONIST"]) {
    user.level = level;
    assert.match((await manageStaff({}, disable)).message, /Administrator/);
  }
  user.level = "ADMIN";
  assert.match((await manageStaff({}, form({ operation: "disable", id: user.id }))).message, /own account/);
  let revoked;
  const other = { id: "other", level: "HOUSEKEEPING", active: true };
  db.user.findUniqueOrThrow = () => other;
  db.user.update = ({ data }) => Object.assign(other, data);
  db.staffSession.deleteMany = ({ where }) => { revoked = where.userId; };
  await manageStaff({}, form({ id: "other", operation: "role", level: "RECEPTIONIST" }));
  assert.equal(other.level, "RECEPTIONIST");
  assert.equal(revoked, "other");
  await manageStaff({}, disable);
  assert.equal(other.active, false);
  assert.equal(events.at(-1).action, "STAFF_DISABLE");
});

test("staff page offers removal for active and inactive employees and protects admin rows", async () => {
  reset();
  user.level = "ADMIN";
  const { default: StaffPage } = await import("../app/staff/page.tsx");
  db.user.findMany = ({ where }) => {
    assert.deepEqual(where, { removedAt: null });
    return [user, { ...user, id: "legacy", active: false },
      { ...user, id: "desk1", level: "RECEPTIONIST" },
      { ...user, id: "desk2", level: "RECEPTIONIST", active: false }];
  };
  const html = renderToStaticMarkup(await StaffPage());
  assert.doesNotMatch(html, /value="ADMIN"/);
  const rows = html.match(/<section\b.*?<\/section>/gs);
  assert.equal(rows.length, 4);
  for (const row of rows.slice(0, 2)) assert.doesNotMatch(row, /<form/);
  for (const row of rows.slice(2)) assert.match(row, /value="remove"/);
});

test("staff actions cannot create or promote admins, or change any administrator", async () => {
  reset();
  user.level = "ADMIN";
  let writes = 0;
  db.user.create = db.user.update = db.staffSession.deleteMany = () => { writes++; };
  const before = events.length;
  const create = { operation: "create", firstName: "Extra", lastName: "Admin", email: "extra@example.test", level: "ADMIN" };
  assert.match((await manageStaff({}, form(create))).message, /cannot be assigned/);
  assert.match((await manageStaff({}, form({ id: "other", operation: "role", level: "ADMIN" }))).message, /cannot be assigned/);
  for (const operation of ["role", "reset", "disable", "enable", "remove"]) {
    const fields = { operation, level: "RECEPTIONIST" };
    db.user.findUniqueOrThrow = () => ({ id: "admin2", level: "ADMIN", active: operation !== "enable" });
    assert.match((await manageStaff({}, form({ ...fields, id: "admin2" }))).message, /Could not update/);
    assert.match((await manageStaff({}, form({ ...fields, id: user.id }))).message, /own account/);
  }
  assert.equal(writes, 0);
  assert.equal(events.length, before);
});

test("only admins can remove active and inactive employees, preserving attribution and preventing reactivation", async () => {
  reset();
  for (const active of [false, true]) {
    const target = { id: "desk", firstName: "Former", lastName: "Employee", active, level: "RECEPTIONIST",
      email: "former@example.test", password: "hash", removedAt: null };
    let revoked;
    db.user.findUniqueOrThrow = () => target;
    db.user.update = ({ where, data }) => {
      assert.deepEqual(where, { id: target.id, level: { not: "ADMIN" }, removedAt: null });
      return Object.assign(target, data);
    };
    db.staffSession.deleteMany = ({ where }) => { revoked = where.userId; };
    const remove = form({ operation: "remove", id: target.id });
    for (const level of ["MANAGER", "RECEPTIONIST", "HOUSEKEEPING"]) {
      user.level = level;
      assert.match((await manageStaff({}, remove)).message, /Administrator access required/);
    }
    assert.equal(target.removedAt, null);
    user.level = "ADMIN";
    assert.equal((await manageStaff({}, remove)).message, "Account removed.");
    assert.equal(revoked, target.id);
    assert.ok(target.removedAt instanceof Date);
    assert.equal(target.active, false);
    assert.equal(target.email, null);
    assert.equal(target.password, null);
    assert.equal(target.firstName, "Former");
    assert.deepEqual(events.at(-1), { actorId: user.id, target: target.id, action: "STAFF_REMOVED", reason: target.level });
    const count = events.length;
    for (const operation of ["role", "enable", "remove"]) {
      const result = await manageStaff({}, form({ operation, id: target.id, level: "MANAGER" }));
      assert.match(result.message, /Could not update/);
      assert.equal(result.temporary, undefined);
    }
    assert.equal(events.length, count);
  }
});

test("new employees receive a temporary credential and must change it before work", async () => {
  reset();
  user.level = "ADMIN";
  let created;
  db.user.create = ({ data }) => (created = { id: "new", ...data });
  const result = await manageStaff({}, form({
    operation: "create", email: "New@example.test", firstName: "Example", lastName: "User", level: "RECEPTIONIST",
  }));
  assert.equal(created.email, "new@example.test");
  assert.equal(created.active, true);
  assert.equal(created.mustChangePassword, true);
  assert.ok(await verifyPassword(result.temporary, created.password));
  assert.ok(!JSON.stringify(events).includes(result.temporary));
  assert.equal(events.at(-1).action, "STAFF_CREATED");
});

test("the fifth failed sign-in locks the account without granting a cookie", async () => {
  reset();
  jar.clear();
  let lockedUntil;
  db.user.update = ({ data }) => {
    if (data.lockedUntil) lockedUntil = data.lockedUntil;
    return { failedLogins: 5 };
  };
  const before = Date.now();
  assert.match(await signIn("", form({ email: user.email, password: "test invalid password" })), /failed/);
  assert.ok(+lockedUntil >= before + 15 * 60_000);
  assert.equal(jar.size, 0);
  assert.equal(events.at(-1).action, "LOGIN_FAILED");
});

const future = new Date(Date.now() + 86400000);
const profile = { primaryIdType: "PASSPORT", primaryIdNumber: "DUMMY123", primaryIdExpiresOn: future,
  primaryIdFrontFileKey: "private-front", primaryIdBackFileKey: "private-back",
  idImagesRetainUntil: future, idImagesDeletedAt: null };
const request = (context, guest = "guest", side = "front", documentKind) => new Request("http://localhost/api/id-view", {
  method: "POST", headers: { "x-pms-view": "1" }, body: JSON.stringify({ guest, side, context, documentKind }),
});
const review = { kind: "review", reason: "Identity discrepancy" };
const stay = { kind: "stay", stay: "stay1" };

test("ID access rejects unrelated stays, missing or expired grants, switched profiles, and unauthorized history", async () => {
  reset();
  let reads = 0;
  r2.send = () => { reads++; throw Error(); };
  db.guest = { findUnique: () => profile };
  db.checkInGuest = { findFirst: () => null };
  const selection = { kind: "selection", ...await checkInGrant(await staffSession(), "guest", new Date().toISOString()) };
  assert.equal(events.at(-1).action, "ID_PREVIEW_GRANTED");
  assert.ok(!JSON.stringify(events).includes(selection.proof));
  for (const req of [request(stay), request(review), request({ kind: "selection" }),
    request({ ...selection, proof: "0".repeat(64) }), request({ ...selection, until: selection.until + 1 }),
    request(selection, "other"), request({ ...selection, until: 0 }), request(stay, "guest", "other")]) {
    assert.equal((await viewId(req)).status, 403);
    assert.equal(events.at(-1).action, "ID_DENIED");
  }
  user.level = "HOUSEKEEPING";
  assert.equal((await viewId(request(selection))).status, 403);
  user.level = "ADMIN";
  assert.equal((await viewId(request({ kind: "review" }))).status, 403);
  for (const changed of [{ idImagesDeletedAt: new Date() }, { idImagesRetainUntil: new Date(0) },
    { primaryIdExpiresOn: new Date(0) }, { primaryIdFrontFileKey: null }]) {
    db.guest.findUnique = () => ({ ...profile, ...changed });
    assert.equal((await viewId(request(review))).status, 403);
  }
  jar.clear();
  assert.equal((await viewId(request(review))).status, 403);
  assert.equal(reads, 0);
});

test("authorized front photo from check-in and manager review return watermarked pixels, fail closed on storage or audit error", async () => {
  reset();
  const blank = await sharp({ create: { width: 900, height: 580, channels: 3, background: "white" } }).png().toBuffer();
  let key;
  r2.send = async command => {
    key = command.input.Key;
    return { Body: { transformToByteArray: () => blank }, ContentLength: blank.length };
  };
  db.guest.findUnique = () => profile;
  db.checkInGuest.findFirst = ({ where }) => {
    assert.equal(where.guestId, "guest");
    assert.equal(where.checkIn.status, "CHECKED_IN");
    assert.equal(where.checkInId, "stay1");
    return profile;
  };
  const selection = { kind: "selection", ...await checkInGrant(await staffSession(), "guest", new Date().toISOString()) };
  for (const context of [stay, selection, review]) {
    if (context === review) user.level = "MANAGER";
    const side = "front";
    const res = await viewId(request(context, "guest", side));
    assert.equal(res.status, 200);
    assert.equal(key, "private-" + side);
    assert.match(res.headers.get("Cache-Control"), /no-store/);
    assert.equal(res.headers.get("Content-Type"), "image/jpeg");
    const { channels } = await sharp(Buffer.from(await res.arrayBuffer())).stats();
    assert.ok(channels[0].min < 255);
    assert.equal(events.at(-1).action, "ID_VIEWED");
    assert.doesNotMatch(JSON.stringify(events), /private-|DUMMY123/);
  }
  const write = db.staffEvent.create;
  db.staffEvent.create = () => { throw Error("audit offline"); };
  await assert.rejects(viewId(request(review)), /audit offline/);
  db.staffEvent.create = write;
  r2.send = () => { throw Error("offline"); };
  assert.equal((await viewId(request(review))).status, 503);
  assert.equal(events.at(-1).action, "ID_UNAVAILABLE");
});

const senior = {
  ...profile, seniorCitizenIdNumber: "SENIOR456", seniorCitizenIdExpiresOn: future,
  seniorCitizenIdFrontFileKey: "senior-front", seniorCitizenIdBackFileKey: "senior-back",
  seniorIdImagesRetainUntil: future, seniorIdImagesDeletedAt: null,
};

test("reception can verify the front of a retained senior card with a watermark and audit entries", async () => {
  reset();
  const blank = await sharp({ create: { width: 1500, height: 1200, channels: 3, background: "white" } }).png().toBuffer();
  let key;
  r2.send = async command => {
    key = command.input.Key;
    return { Body: { transformToByteArray: () => blank }, ContentLength: blank.length };
  };
  db.guest = { findUnique: () => ({ ...senior, primaryIdExpiresOn: new Date(0) }) };
  db.checkInGuest = { findFirst: () => ({ ...senior, seniorDiscountEligible: true }) };
  const selection = { kind: "selection", ...await checkInGrant(await staffSession(), "guest", future.toISOString()) };
  for (const [context, side] of [[selection, "front"], [stay, "front"], [review, "front"]]) {
    if (context === review) user.level = "MANAGER";
    const result = await viewId(request(context, "guest", side, "senior"));
    assert.equal(result.status, 200);
    assert.equal(key, "senior-" + side);
    assert.match(result.headers.get("Cache-Control"), /no-store/);
    const stats = await sharp(Buffer.from(await result.arrayBuffer())).stats();
    assert.ok(stats.channels[0].min < 255);
    const event = events.at(-1);
    assert.equal(event.action, "ID_VIEWED");
    assert.match(event.reason, /Senior Citizen ID/);
    assert.ok(event.reason.endsWith(side));
    assert.doesNotMatch(JSON.stringify(event), /SENIOR456|senior-front|senior-back/);
  }
  reset();
  const primaryCard = { ...profile, primaryIdType: "SENIOR_CITIZEN_CARD" };
  db.guest.findUnique = () => primaryCard;
  db.checkInGuest.findFirst = () => primaryCard;
  assert.equal((await viewId(request(stay))).status, 200);
  assert.equal(key, "private-front");
});

test("senior access requires its own valid front photo, authorized context and matching eligible stay", async () => {
  reset();
  let reads = 0;
  r2.send = () => { reads++; throw Error(); };
  db.guest = { findUnique: () => senior };
  const deny = async (context = stay, kind = "senior") => {
    assert.equal((await viewId(request(context, "guest", "front", kind))).status, 403);
    assert.equal(events.at(-1).action, "ID_DENIED");
  };
  await deny(review);
  await deny(stay, "unknown");
  await deny(stay, "pwd");
  assert.equal((await viewId(request(stay, "guest", "back", "senior"))).status, 403);
  await deny({ kind: "selection", proof: "0".repeat(64), version: future.toISOString(), until: +future });
  const snapshot = { ...senior, seniorDiscountEligible: true };
  for (const changed of [{ seniorDiscountEligible: false }, { seniorCitizenIdFrontFileKey: "different" },
    { seniorIdImagesDeletedAt: new Date() },
    { seniorIdImagesRetainUntil: new Date(0) }, { seniorCitizenIdExpiresOn: new Date(0) }]) {
    db.checkInGuest = { findFirst: () => ({ ...snapshot, ...changed }) };
    await deny();
  }
  db.checkInGuest.findFirst = () => snapshot;
  user.level = "HOUSEKEEPING";
  await deny();
  user.level = "ADMIN";
  for (const changed of [{ seniorCitizenIdFrontFileKey: null }, { seniorCitizenIdExpiresOn: new Date(0) },
    { seniorIdImagesRetainUntil: new Date(0) }, { seniorIdImagesDeletedAt: new Date() }]) {
    db.guest.findUnique = () => ({ ...senior, ...changed });
    await deny(review);
  }
  assert.equal(reads, 0);
});

test("a routing 404 or temporary outage keeps the QR open, and staff access errors are distinct", async () => {
  for (const res of [
    new Response("<html>Not found</html>", { status: 404, headers: { "Content-Type": "text/html" } }),
    Response.json({ error: "Not found" }, { status: 404 }),
    Response.json({ code: "UPLOAD_MISSING" }, { status: 503 }),
    new Response("not JSON", { headers: { "Content-Type": "application/json" } }),
  ]) assert.equal((await readUploadStatus(res)).state, "retry");
  assert.equal((await readUploadStatus(new Response(null, { status: 403 }))).state, "access");
});

test("QR upload status and preview require the creating employee, and status exposes no keys", async () => {
  reset();
  const post = new Request("http://localhost/api/id-upload-sessions", { method: "POST", headers: { "x-pms-upload": "1", "x-pms-view": "1" } });
  let upload;
  db.idUploadSession = {
    create: ({ data }) => (upload = { ...data, updatedAt: new Date() }),
    findUnique: ({ where }) => where.token === upload.token && where.ownerId === upload.ownerId ? upload : null,
  };
  const created = await createUpload(post);
  assert.equal(created.status, 200);
  const { token } = await created.json();
  const params = Promise.resolve({ token, side: "front" });
  assert.equal(upload.ownerId, "staff");
  assert.deepEqual(await readUploadStatus(await pollUpload(post, { params })), { state: "ok", front: "" });
  Object.assign(upload, { idFrontFileKey: "private-front", idBackFileKey: "private-back" });
  const status = await pollUpload(post, { params });
  assert.doesNotMatch(await status.clone().text(), /private/);
  const version = String(upload.updatedAt.getTime());
  assert.deepEqual(await readUploadStatus(status), { state: "ok", front: version });
  upload.expiresAt = new Date(0);
  assert.equal((await readUploadStatus(await pollUpload(post, { params }))).state, "expired");
  upload.ownerId = "other";
  const denied = await pollUpload(post, { params });
  assert.equal(denied.status, 404);
  assert.equal((await readUploadStatus(denied)).state, "missing");
  assert.equal((await readUpload(post, { params })).status, 404);
  user.level = "HOUSEKEEPING";
  assert.equal((await createUpload(post)).status, 403);
});

test("native phone upload accepts just the front photo and ignores an old client’s back photo field", async () => {
  reset();
  jar.clear();
  const token = "test-qr";
  const params = Promise.resolve({ token });
  const image = new File(["synthetic"], "test.jpg", { type: "image/jpeg" });
  const post = (legacy = false) => new Request("http://localhost/api/id-upload-sessions/test-qr", {
    method: "POST", body: form({ front: image, token: "old-body-token", ...(legacy && { back: image }) }),
  });
  let saved;
  const writes = [];
  const original = r2.send;
  db.idUploadSession = {
    findUnique: ({ where }) => {
      assert.equal(where.owner.active, true);
      return where.token === token && !saved ? { expiresAt: future } : null;
    },
    updateMany: ({ where, data }) => {
      assert.equal(where.token, token);
      assert.equal(where.idFrontFileKey, null);
      assert.equal(writes.length, 1);
      saved = data;
      return { count: 1 };
    },
  };
  r2.send = async command => writes.push(command.input.Key);
  try {
    const result = await sendPhotos(post(), { params });
    assert.equal(result.status, 303);
    assert.equal(result.headers.get("location"), "/id-upload/test-qr?uploaded=1");
    assert.deepEqual(saved, { idFrontFileKey: writes[0] });
    assert.match(writes[0], /test-qr\/front-/);
    assert.match((await sendPhotos(post(), { params })).headers.get("location"), /error=expired/);
    assert.equal(writes.length, 1);
    assert.equal((await sendLegacyPhotos(post(true))).headers.get("location"), "/id-upload/old-body-token?error=expired");
    saved = undefined;
    writes.length = 0;
    assert.match((await sendPhotos(post(true), { params })).headers.get("location"), /uploaded=1/);
    assert.equal(writes.length, 1);
  } finally {
    r2.send = original;
    reset();
  }
});

test("the phone opens a standalone upload page without changing the QR session", async () => {
  reset();
  jar.clear();
  const token = "test-phone-qr";
  const page = query => pollUpload(new Request("http://localhost/id-upload/" + token + (query ? "?" + query : "")),
    { params: Promise.resolve({ token }) });
  let session = { expiresAt: future, idFrontFileKey: null };
  let reads = 0;
  db.idUploadSession = { findUnique: ({ where, select }) => {
    assert.deepEqual(where, { token });
    assert.deepEqual(select, { expiresAt: true, idFrontFileKey: true });
    reads++;
    return session;
  } };
  try {
    const open = await page("");
    assert.equal(open.status, 200);
    assert.match(open.headers.get("content-type"), /text\/html/);
    assert.match(open.headers.get("cache-control"), /no-store/);
    const html = await open.text();
    assert.match(html, /action="\/api\/id-upload-sessions\/test-phone-qr"/);
    assert.match(html, /enctype="multipart\/form-data"/);
    assert.match(html, /name="front"[^>]*capture="environment"/);
    assert.doesNotMatch(html, /name="back"|_next\/|WebSocket|__next/);
    assert.equal(reads, 1);

    assert.match(await (await page("error=invalid")).text(), /JPEG, PNG, WebP or HEIC/);
    session = { ...session, idFrontFileKey: "private-photo-key" };
    const result = await (await page("uploaded=1")).text();
    assert.match(result, /ID photo was sent to reception/);
    assert.doesNotMatch(result, /<form|private-photo-key/);
    session = { ...session, expiresAt: new Date(0) };
    assert.match(await (await page("")).text(), /QR link has expired/);
    session = null;
    assert.equal((await page("")).status, 404);
  } finally {
    reset();
  }
});

test("GCash phone uploads are readable by the creating clerk and saved proofs remain staff-only", async () => {
  reset();
  const id = randomUUID();
  const route = "http://localhost/api/gcash-proofs/";
  const context = { params: Promise.resolve({ token: id }) };
  let proof;
  db.checkIn = { findUnique: ({ where }) => where.id === "test-stay" ? { id: where.id } : null };
  db.gcashPaymentProof = {
    deleteMany: () => ({ count: 0 }),
    create: ({ data }) => ((proof = { ...data, id, paymentId: null, uploadedAt: null, image: null }), { id }),
    findUnique: ({ where }) => where.id === id ? proof : null,
    updateMany: ({ where, data }) => {
      if (where.id !== id || proof.uploadedAt || proof.paymentId) return { count: 0 };
      assert.equal(where.createdBy.active, true);
      Object.assign(proof, data);
      return { count: 1 };
    },
  };
  const start = () => uploadGcash(new Request(route + "new", {
    method: "POST", headers: { "Content-Type": "application/json", "X-PMS-Upload": "1" },
    body: JSON.stringify({ checkInId: "test-stay" }),
  }), { params: Promise.resolve({ token: "new" }) });
  const read = (path = "") => readGcash(new Request(route + id + path), context);
  const phoneUrl = "http://localhost/gcash-proof/" + id;
  const send = file => uploadGcash(new Request(phoneUrl, { method: "POST", body: form({ front: file }) }), context);
  const login = jar.get("gsw-session");
  try {
    assert.equal((await start()).status, 201);
    assert.deepEqual(await (await read()).json(), { uploaded: false });
    const rejected = await uploadGcash(new Request(route + id, {
      method: "POST", headers: { "X-PMS-Upload": "1" }, body: form({ front: new File(["synthetic"], "receipt.jpg") }),
    }), context);
    assert.equal(rejected.status, 405);
    jar.clear();
    assert.equal((await start()).status, 403);
    assert.equal((await read("?image=1")).status, 403);
    const phone = await readGcash(new Request(phoneUrl), context);
    const html = await phone.text();
    assert.match(html, /Upload GCash proof/);
    assert.ok(html.includes('action="/gcash-proof/' + id + '"'));
    assert.match((await send(new File(["invalid"], "receipt.jpg", { type: "image/jpeg" }))).headers.get("location"), /error=invalid/);
    const png = await sharp({ create: { width: 90, height: 120, channels: 3, background: "white" } }).png().toBuffer();
    const file = new File([png], "receipt.png", { type: "image/png" });
    assert.equal((await send(file)).headers.get("location"), "/gcash-proof/" + id);
    assert.equal((await sharp(proof.image).metadata()).format, "jpeg");
    assert.match((await send(file)).headers.get("location"), /error=expired/);
    assert.equal((await read("?image=1")).status, 403);
    jar.set("gsw-session", login);
    assert.deepEqual(await (await read()).json(), { uploaded: true });
    const preview = await read("?image=1");
    assert.equal(preview.headers.get("content-type"), "image/jpeg");
    assert.match(preview.headers.get("cache-control"), /no-store/);
    user.id = "other-desk";
    assert.equal((await read("?image=1")).status, 404);
    proof.paymentId = "test-payment";
    proof.expiresAt = new Date(0);
    assert.equal((await read("?image=1")).status, 200);
    assert.equal(events.at(-1).action, "GCASH_PROOF_VIEWED");
  } finally {
    user.id = "staff";
    reset();
  }
});

test("the GCash payment panel offers a QR code and keeps the received photo preview", async () => {
  const { GcashProofUpload } = await import("../components/check-ins/gcash-proof-upload.tsx");
  const render = proofId => renderToStaticMarkup(createElement(GcashProofUpload, {
    checkInId: "stay", proofId, onProof: () => {}, disabled: false,
  }));
  const initial = render("");
  assert.match(initial, /Generate QR code/);
  assert.doesNotMatch(initial, /type="file"|Open phone upload link/);
  const received = render(randomUUID());
  assert.match(received, /Receipt photo received/);
  assert.match(received, /View full-size photo/);
  assert.doesNotMatch(received, /type="file"|Open phone upload link/);
});

test("signed check-in forms accept a QR photo after payment and preserve earlier uploads for staff review", async () => {
  reset();
  const stay = { id: "signed-form-stay", status: "PENDING_PAYMENT" };
  const rows = new Map();
  const login = jar.get("gsw-session");
  db.$queryRaw = () => [{ id: stay.id }];
  db.checkIn = { findUnique: ({ where }) =>
    where.id === stay.id && where.status.in.includes(stay.status) ? stay : null };
  db.signedCheckInForm = {
    deleteMany: ({ where }) => {
      for (const [id, row] of rows) {
        if (row.checkInId === where.checkInId && row.uploadedAt === null) rows.delete(id);
      }
    },
    create: ({ data }) => {
      const id = randomUUID();
      rows.set(id, { ...data, id, image: null, uploadedAt: null });
      return { id };
    },
    findUnique: ({ where }) => rows.get(where.id) ?? null,
    updateMany: ({ where, data }) => {
      const row = rows.get(where.id);
      if (!row || row.uploadedAt || row.expiresAt <= where.expiresAt.gt ||
        !where.checkIn.status.in.includes(stay.status)) return { count: 0 };
      assert.ok(where.createdBy.level.in.includes("RECEPTIONIST"));
      Object.assign(row, data);
      return { count: 1 };
    },
  };
  const context = token => ({ params: Promise.resolve({ token }) });
  const api = "http://localhost/api/signed-check-in-forms/";
  const phone = token => "http://localhost/signed-check-in-form/" + token;
  const start = () => uploadSignedForm(new Request(api + "new", {
    method: "POST", headers: { "Content-Type": "application/json", "X-PMS-Upload": "1" },
    body: JSON.stringify({ checkInId: stay.id }),
  }), context("new"));
  const view = token => readSignedForm(new Request(api + token + "?image=1"), context(token));
  const send = (token, file) => uploadSignedForm(new Request(phone(token), {
    method: "POST", body: form({ front: file }),
  }), context(token));
  try {
    assert.equal((await start()).status, 409);
    stay.status = "CHECKED_IN";
    const rotated = await (await start()).json();
    const current = await (await start()).json();
    assert.equal(rows.has(rotated.id), false);
    const html = await (await readSignedForm(new Request(phone(current.id)), context(current.id))).text();
    assert.match(html, /Photograph the whole signed page/);
    assert.doesNotMatch(html, /_next\/|WebSocket/);
    jar.clear();
    assert.equal((await start()).status, 403);
    const png = await sharp({ create: { width: 200, height: 280, channels: 3, background: "white" } }).png().toBuffer();
    const file = new File([png], "synthetic-form.png", { type: "image/png" });
    assert.equal((await send(current.id, file)).headers.get("location"), "/signed-check-in-form/" + current.id);
    assert.match(await (await readSignedForm(new Request(phone(current.id)), context(current.id))).text(), /saved to the stay/);
    assert.equal((await view(current.id)).status, 403);
    assert.equal((await sharp(rows.get(current.id).image).metadata()).format, "jpeg");
    assert.equal(events.at(-1).action, "CHECK_IN_FORM_UPLOADED");
    jar.set("gsw-session", login);
    stay.status = "CHECKED_OUT";
    const afterCheckout = await start();
    assert.equal(afterCheckout.status, 201);
    assert.ok(rows.has(current.id));
    rows.get(current.id).expiresAt = new Date(0);
    const opened = await view(current.id);
    assert.equal(opened.status, 200);
    assert.equal(opened.headers.get("cache-control"), "private, no-store");
    assert.equal(events.at(-1).action, "CHECK_IN_FORM_VIEWED");
    user.level = "HOUSEKEEPING";
    assert.equal((await view(current.id)).status, 403);
  } finally {
    reset();
  }
});

test("a failed front photo upload logs the stage without leaking the object key, token or raw exception", async () => {
  const token = "private-token";
  const image = new File(["synthetic"], "test.png", { type: "image/png" });
  const request = new Request("http://localhost/test", { method: "POST", body: form({ front: image, back: image }) });
  const send = r2.send;
  const log = console.error;
  const errors = [];
  let saved = false;
  db.idUploadSession = { findUnique: () => ({ expiresAt: future }), updateMany: () => { saved = true; } };
  r2.send = async command => {
    throw Object.assign(new Error(command.input.Key), { name: "AccessDenied" });
  };
  console.error = (...args) => errors.push(args);
  try {
    const result = await sendPhotos(request, { params: Promise.resolve({ token }) });
    assert.match(result.headers.get("location"), /error=upload/);
    assert.equal(saved, false);
    assert.deepEqual(errors, [["ID photo upload failed", { stage: "store front", code: "AccessDenied" }]]);
  } finally {
    console.error = log;
    r2.send = send;
  }
});

test("scrypt login stores only a digest, rotates credentials, and logout clears the session", async () => {
  reset();
  const password = "fake test passphrase";
  user.password = await hashPassword(password);
  assert.ok(await verifyPassword(password, user.password));
  assert.equal(await verifyPassword(password, password), false);
  let record;
  db.user.updateMany = () => ({ count: 1 });
  db.staffSession.create = ({ data }) => { record = data; };
  db.staffSession.deleteMany = () => { record = undefined; };
  db.user.findUniqueOrThrow = () => user;
  db.user.update = ({ data }) => Object.assign(user, data);
  await redirected(signIn("", form({ email: user.email, password })), "/");
  assert.equal(record.tokenHash, digest(jar.get("gsw-session")));
  db.staffSession.findUnique = () => ({ ...record, user, lastActive: new Date() });
  const next = "another fake passphrase";
  await redirected(changePassword("", form({ password, next, repeat: next })), "/login?changed=1");
  assert.equal(record, undefined);
  assert.ok(await verifyPassword(next, user.password));
  await redirected(signIn("", form({ email: user.email, password: next })), "/");
  await redirected(signOut(), "/login");
  assert.equal(record, undefined);
  assert.equal(jar.size, 0);
});
