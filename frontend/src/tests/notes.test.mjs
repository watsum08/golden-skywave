import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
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
    create: ({ data }) => {
      if ([data.checkInId, data.guestId, data.roomId].includes("missing"))
        throw new Prisma.PrismaClientKnownRequestError("Missing target", { code: "P2003", clientVersion: "7.8.0" });
      notes.push(data);
      return data;
    },
  },
};
const session = mockSession(db);
globalThis.prisma = db;
const { addStaffNote } = await import("../app/notes/actions.ts");

const post = (kind, target, text, id = randomUUID()) => {
  const form = new FormData();
  form.set("requestId", id);
  form.set("body", text);
  return addStaffNote(kind, target, { requestId: id }, form);
};

test("front desk can write separate stay, guest and room notes with audited authors", async () => {
  user = { id: "desk", level: "RECEPTIONIST" };
  for (const [kind, column] of [["stay","checkInId"], ["guest","guestId"], ["room","roomId"]]) {
    const id = randomUUID();
    assert.equal((await post(kind, "example", "  Internal note\nFollow up tomorrow.  ", id)).saved, true);
    assert.deepEqual(notes.at(-1), { id, body: "Internal note\nFollow up tomorrow.", authorId: "desk", [column]: "example" });
    assert.equal(session.events.at(-1).action, kind.toUpperCase() + "_NOTE_ADDED");
    assert.equal(session.events.at(-1).actorId, "desk");
    assert.equal(session.events.at(-1).target, "example");
    assert.doesNotMatch(session.events.at(-1).reason, /Follow up/);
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
