import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import sharp from "sharp";
import { mockSession } from "./session.mjs";

process.env.NODE_ENV = "development";
const db = {};
const session = mockSession(db);
globalThis.prisma = db;
assert.equal((await import("../lib/prisma.ts")).prisma, db);
const { updateHousekeeping } = await import("../app/housekeeping/actions.ts");
const { WorkBoard } = await import("../app/housekeeping/work-board.tsx");
const { GET: readPhoto } = await import("../app/api/housekeeping/[id]/photo/route.ts");
const { bedInventory } = await import("../lib/housekeeping.ts");

function setup() {
  const actor = { id: "reception", level: "RECEPTIONIST" };
  const room = { id: "r", roomNumber: "204", type: "STANDARD", status: "AVAILABLE",
    capacityAdults: 2, capacityChildren: 0, checkIns: [], cleaningTasks: [] };
  const tasks = [];
  const reports = [];
  const match = (row, where) => Object.entries(where).every(([k, v]) => row[k] === v);
  const update = rows => ({ where, data }) => Object.assign(rows.find(t => match(t, where)), data);
  Object.assign(db, {
    user: { findUnique: args => !args ? actor : args.where.id === "worker" ? { firstName: "Test", lastName: "Cleaner" } : null },
    $transaction: fn => fn(db),
    $queryRaw: () => [{ id: room.id }],
    room: {
      findUniqueOrThrow: () => ({ ...room, cleaningTasks: tasks.filter(t => t.stage !== "READY") }),
      update: ({ data }) => Object.assign(room, data),
    },
    cleaningTask: {
      findUnique: ({ where }) => tasks.find(t => match(t, where)),
      update: update(tasks),
      create: ({ data }) => tasks.push({ ...data, id: "task", stage: "NEEDED", version: 1, assigneeId: null }),
    },
    maintenanceReport: {
      create: ({ data }) => reports.push({ ...data, id: "issue", blocksRoom: false, resolvedAt: null }),
      findUnique: ({ where }) => reports.find(r => match(r, where)),
      update: update(reports),
    },
  });
  const act = (operation, changes = {}) => {
    const data = new FormData();
    for (const [k, v] of Object.entries({ operation, roomId: room.id, itemId: "task", version: tasks[0]?.version ?? 1, ...changes }))
      data.set(k, v);
    return updateHousekeeping("", data);
  };
  return { room, tasks, actor, reports, act };
}

test("a cleaner can claim assigned work, cannot approve it, and a rejected inspection keeps the room blocked", async () => {
  const { room, tasks, actor, act } = setup();
  assert.equal(await act("request", { bed: 0 }), "");
  assert.equal(room.status, "CLEANING");
  assert.match(await act("request", { bed: 0 }), /vacant/);
  assert.match(await act("approve"), /changed/);
  assert.match(await act("assign", { assignee: "unknown" }), /active housekeeper/);
  assert.equal(await act("assign", { assignee: "worker" }), "");
  Object.assign(actor, { level: "HOUSEKEEPING", id: "other" });
  assert.match(await act("start"), /another employee/);
  actor.id = "worker";
  assert.equal(await act("start"), "");
  assert.match(await act("start", { version: 2 }), /changed/);
  assert.ok(tasks[0].startedAt instanceof Date);
  assert.equal(await act("finish"), "");
  assert.ok(tasks[0].finishedAt instanceof Date);
  assert.equal(tasks[0].stage, "INSPECTION");
  assert.match(await act("approve"), /Front desk/);
  assert.match(await act("assign"), /Front desk/);
  Object.assign(actor, { level: "MANAGER", id: "manager" });
  assert.equal(await act("return"), "");
  assert.equal(tasks[0].stage, "NEEDED");
  assert.equal(room.status, "CLEANING");
  assert.equal(await act("start"), "");
  assert.equal(tasks[0].assigneeId, "worker");
  assert.equal(await act("finish"), "");
  assert.equal(await act("approve"), "");
  assert.equal(room.status, "AVAILABLE");
  assert.ok(tasks[0].readyAt instanceof Date);
  assert.equal(session.events.at(-1).action, "HOUSEKEEPING_APPROVE");
  assert.match(await act("approve"), /changed/);
});

test("front desk records cleaning for a housekeeper and the audit identifies who recorded it", async () => {
  const { tasks, actor, act } = setup();
  assert.equal(await act("request", { bed: 0 }), "");
  assert.match(await act("start"), /Select the housekeeper/);
  assert.match(await act("start", { assignee: "reception" }), /active housekeeper/);
  assert.equal(await act("start", { assignee: "worker" }), "");
  const { startedAt } = tasks[0];
  assert.ok(startedAt instanceof Date);
  assert.equal(tasks[0].assigneeId, "worker");
  assert.equal(session.events.at(-1).actorId, "reception");
  assert.equal(session.events.at(-1).reason, "Housekeeper Test Cleaner");

  Object.assign(actor, { level: "ADMIN", id: "admin" });
  assert.equal(await act("finish"), "");
  assert.equal(tasks[0].stage, "INSPECTION");
  assert.equal(tasks[0].assigneeId, "worker");
  assert.equal(tasks[0].startedAt, startedAt);
  assert.ok(tasks[0].finishedAt instanceof Date);
  assert.equal(session.events.at(-1).actorId, "admin");
  assert.equal(session.events.at(-1).reason, "Housekeeper Test Cleaner");
});

test("an unassigned task can be claimed once. Dorm work preserves occupied beds and independent availability", async () => {
  const { room, actor, tasks, act } = setup();
  Object.assign(room, { type: "DORM", capacityAdults: 9, checkIns: [{ totalGuests: 1, guests: [{ bedNumber: 3 }] }] });
  assert.match(await act("request", { bed: 3 }), /vacant/);
  assert.equal(await act("request", { bed: 4 }), "");
  assert.equal(room.status, "OCCUPIED");
  assert.deepEqual(bedInventory({ ...room, cleaningTasks: tasks }).ready, [1,2,5,6,7,8,9]);
  Object.assign(actor, { id: "first", level: "HOUSEKEEPING" });
  assert.equal(await act("start"), "");
  actor.id = "second";
  assert.match(await act("start", { version: 1 }), /changed/);
  assert.match(await act("finish"), /another employee/);
  assert.equal(tasks[0].assigneeId, "first");
});

test("maintenance photos are private, re-encoded and cleared when resolved. A maintenance block survives cleaning", async () => {
  const { actor, act, room, reports } = setup();
  const image = await sharp({ create: { width: 10, height: 10, channels: 3, background: "blue" } }).png().toBuffer();
  const photo = new File([image], "test.png", { type: "image/png" });
  const issue = { itemId: "issue" };
  const read = () => readPhoto(null, { params: Promise.resolve({ id: issue.itemId }) });
  actor.level = "HOUSEKEEPING";
  assert.match(await act("report", { note: "Test", photo: new File(["bad"], "bad.png") }), /JPEG/);
  assert.equal(await act("report", { note: "Tap leak", photo }), "");
  assert.equal(room.status, "AVAILABLE");
  assert.match(await act("block", issue), /Front desk/);
  assert.match(await act("resolve", issue), /Front desk/);
  const response = await read();
  assert.equal(response.status, 200);
  assert.equal((await sharp(await response.arrayBuffer()).metadata()).format, "jpeg");
  assert.match(response.headers.get("cache-control"), /no-store/);
  actor.mustChangePassword = true;
  assert.equal((await read()).status, 403);
  assert.match(await act("report", { note: "Test" }), /sign in/);
  Object.assign(actor, { level: "RECEPTIONIST", mustChangePassword: false });
  assert.equal(await act("block", issue), "");
  assert.equal(room.status, "MAINTENANCE");
  assert.equal(await act("request", { bed: 0 }), "");
  assert.equal(await act("start", { assignee: "worker" }), "");
  for (const action of ["finish", "approve"]) assert.equal(await act(action), "");
  assert.equal(room.status, "MAINTENANCE");
  assert.equal(await act("resolve", { ...issue, note: "Replaced the tap washer." }), "");
  assert.equal(room.status, "AVAILABLE");
  assert.equal(reports[0].photo, null);
  assert.equal(session.events.at(-1).actorId, actor.id);
  assert.equal(session.events.at(-1).reason, "Issue: Tap leak\nFix: Replaced the tap washer.");
  assert.equal((await read()).status, 404);
});

test("storage and occupied private rooms cannot be queued", async () => {
  const { room, act } = setup();
  room.checkIns = [{ totalGuests: 1 }];
  assert.match(await act("request", { bed: 0 }), /vacant/);
  room.capacityAdults = 0;
  assert.match(await act("request", { bed: 0 }), /Storage/);
});

test("board prioritizes arrivals and hides desk actions from housekeeping", () => {
  const rooms = ["201", "302"].map(number => ({ id: number, number, priority: number === "302", units: [] }));
  const tasks = rooms.map(({ id }, index) => ({ roomId: id, id, bed: index, version: 1,
    stage: index ? "INSPECTION" : "NEEDED", queued: "8 AM" }));
  const render = desk => renderToStaticMarkup(createElement(WorkBoard, {
    desk, employee: "worker", rooms, tasks, workers: [{ id: "worker", firstName: "Test", lastName: "Cleaner" }], issues: [],
  }));
  const staff = render(false);
  assert.match(staff, /Start cleaning/);
  assert.match(staff, /Report issue/);
  assert.doesNotMatch(staff, /Approve cleaning|Send back|Request cleaning|Assign housekeeper/);
  assert.ok(staff.indexOf("Arrival today") < staff.indexOf("Start cleaning"));
  const reception = render(true);
  assert.match(reception, /Approve cleaning/);
  assert.match(reception, /Assign housekeeper/);
  assert.match(reception, /Assign only/);
  assert.match(reception, /Bed 1/);
});
