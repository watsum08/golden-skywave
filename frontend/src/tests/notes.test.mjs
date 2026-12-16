import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { test } from "node:test";
import { Prisma } from "@prisma/client";
import { mockSession } from "./session.mjs";

process.env.NODE_ENV = "development";
const notes = [];
let user = { id: "desk", level: "RECEPTIONIST" };
const db = {
  user: { findUnique: () => user },
  $transaction: fn => fn(db),
  staffNote: {
    findUnique: ({ where }) => notes.find(record => record.id === where.id),
    findMany: ({ where }) => notes.filter(record =>
      Object.entries(where).every(([key, value]) => record[key] === value)),
    create: ({ data }) => {
      if ([data.checkInId, data.guestId, data.roomId].includes("missing"))
        throw new Prisma.PrismaClientKnownRequestError("Missing target", { code: "P2003", clientVersion: "7.8.0" });
      notes.push(data);
      return data;
    },
    delete: ({ where }) => {
      const index = notes.findIndex(record =>
        Object.entries(where).every(([key, value]) => record[key] === value));
      if (index < 0)
        throw new Prisma.PrismaClientKnownRequestError("Missing note", { code: "P2025", clientVersion: "7.8.0" });
      const [note] = notes.splice(index, 1);
      return { ...note, createdAt: new Date("2026-12-16T18:30:00Z"),
        author: { firstName: "Desk", lastName: "Clerk" } };
    },
  },
};
const session = mockSession(db);
const revalidated = [];
createRequire(import.meta.url)("next/cache").revalidatePath = (...args) => revalidated.push(args);
globalThis.prisma = db;
const { addStaffNote, removeStaffNote } = await import("../app/notes/actions.ts");

const post = (kind, target, text, id = randomUUID()) => {
  const form = new FormData();
  form.set("requestId", id);
  form.set("body", text);
  return addStaffNote(kind, target, { requestId: id }, form);
};
const remove = (kind, target, id) => {
  const form = new FormData();
  form.set("noteId", id);
  return removeStaffNote(kind, target, "", form);
};

test("front desk can write separate stay, guest and room notes with audited authors", async () => {
  user = { id: "desk", level: "RECEPTIONIST" };
  for (const [kind, column] of [["stay","checkInId"], ["guest","guestId"], ["room","roomId"]]) {
    const id = randomUUID();
    revalidated.length = 0;
    assert.equal((await post(kind, "example", "  Internal note\nFollow up tomorrow.  ", id)).saved, true);
    assert.deepEqual(notes.at(-1), { id, body: "Internal note\nFollow up tomorrow.", authorId: "desk", [column]: "example" });
    assert.equal(session.events.at(-1).action, kind.toUpperCase() + "_NOTE_ADDED");
    assert.equal(session.events.at(-1).actorId, "desk");
    assert.equal(session.events.at(-1).target, "example");
    assert.doesNotMatch(session.events.at(-1).reason, /Follow up/);
    assert.equal(revalidated.some(([path]) => path === "/rooms"), kind === "room");
    assert.equal(revalidated.some(([path, type]) => path === "/check-ins/[checkInId]" && type === "page"), kind === "guest");
  }
});

test("a retry adds one note, guards against reuse for a different record, and rejects unauthorized or invalid submissions", async () => {
  user = { id: "manager", level: "MANAGER" };
  const id = randomUUID();
  const count = notes.length;
  const logs = session.events.length;
  assert.equal((await post("stay", "stay-1", "Heater replaced.", id)).saved, true);
  assert.equal((await post("stay", "stay-1", "Heater replaced.", id)).saved, true);
  assert.match((await post("room", "stay-1", "Heater replaced.", id)).error, /already used/);
  assert.match((await post("stay", "stay-1", "Different note.", id)).error, /already used/);
  assert.match((await post("room", "room-1", " ")).error, /1,500/);
  assert.match((await post("room", "room-1", "x".repeat(1501))).error, /1,500/);
  assert.match((await post("stay", "missing", "Missing stay")).error, /not found/);

  user = { id: "house", level: "HOUSEKEEPING" };
  for (const kind of ["guest", "room", "stay"])
    assert.match((await post(kind, "example", "Unauthorized note")).error, /front desk account/);
  assert.equal(notes.length, count + 1);
  assert.equal(session.events.length, logs + 1);
});

test("only managers and admins remove guest and room notes, and removals keep the original note in the audit log", async () => {
  user = { id: "desk", level: "RECEPTIONIST" };
  const guestId = randomUUID();
  const roomId = randomUUID();
  const stayId = randomUUID();
  const body = "Replace bedside light.\nCheck again tomorrow.";
  for (const [kind, id] of [["guest", guestId], ["room", roomId], ["stay", stayId]]) {
    assert.equal((await post(kind, "subject", body, id)).saved, true);
  }
  const initialEvents = session.events.length;
  assert.match(await remove("guest", "subject", guestId), /Only managers and admins/);
  assert.equal(session.events.length, initialEvents);
  assert.ok(notes.some(note => note.id === guestId));

  user = { id: "manager", level: "MANAGER" };
  assert.match(await remove("stay", "subject", stayId), /not found/);
  assert.match(await remove("guest", "different", guestId), /belongs to another record/);
  revalidated.length = 0;
  assert.equal(await remove("guest", "subject", guestId), "");
  assert.ok(revalidated.some(([path]) => path === "/check-ins/[checkInId]"));
  assert.match(await remove("guest", "subject", guestId), /already gone/);
  assert.equal(session.events.length, initialEvents + 1);
  assert.equal(session.events.at(-1).action, "GUEST_NOTE_REMOVED");
  assert.equal(session.events.at(-1).actorId, "manager");
  assert.equal(session.events.at(-1).target, "subject");
  assert.match(session.events.at(-1).reason, /Original note by Desk Clerk · Dec 17, 2026.*Cebu/);
  assert.ok(session.events.at(-1).reason.endsWith(body));

  user = { id: "admin", level: "ADMIN" };
  assert.equal(await remove("room", "subject", roomId), "");
  assert.equal(session.events.at(-1).action, "ROOM_NOTE_REMOVED");
  assert.equal(session.events.at(-1).actorId, "admin");
  assert.ok(notes.some(note => note.id === stayId));
  assert.ok(!notes.some(note => note.id === guestId || note.id === roomId));

  user = { id: "desk", level: "RECEPTIONIST" };
  assert.match((await post("guest", "subject", body, guestId.toUpperCase())).error, /was removed/);
  assert.ok(!notes.some(note => note.id.toLowerCase() === guestId));
});

test("only supervisors get removal controls for room or guest note histories", async () => {
  const { loadStaffNotes } = await import("../lib/staff-notes.ts");
  for (const kind of ["guest", "room", "stay"]) {
    const history = level => loadStaffNotes({ kind, id: "subject", level });
    assert.equal((await history("RECEPTIONIST")).removeAction, undefined);
    assert.equal(typeof (await history("ADMIN")).removeAction, kind === "stay" ? "undefined" : "function");
  }
});
