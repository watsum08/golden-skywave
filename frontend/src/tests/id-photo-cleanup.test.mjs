import assert from "node:assert/strict";
import { test } from "node:test";
import { DeleteObjectsCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";

process.env.NODE_ENV = "development";
process.env.R2_BUCKET_NAME = "test-id-bucket";
process.env.CRON_SECRET = "cleanup-test-secret";
const db = {};
globalThis.prisma = db;
assert.equal((await import("../lib/prisma.ts")).prisma, db);
const { r2 } = await import("../lib/r2.ts");
const { cleanIdPhotos } = await import("../lib/id-photo-cleanup.ts");
const { GET } = await import("../app/api/jobs/id-photo-cleanup/route.ts");

const key = (token, side = "front") => `guest-ids/sessions/${token}/${side}-photo.jpg`;
const now = new Date("2026-12-14T03:00:00Z");
const lastWeek = new Date("2026-12-07T03:00:00Z");
const nextWeek = new Date("2026-12-21T03:00:00Z");
const yesterday = new Date("2026-12-13T02:59:59Z");
const old = new Date("2025-11-01T03:00:00Z");

function matches(row, where) {
  return Object.entries(where).every(([field, condition]) => {
    if (field === "AND") return condition.every(clause => matches(row, clause));
    if (field === "OR") return condition.some(clause => matches(row, clause));
    const value = row[field] ?? null;
    if (condition === null || typeof condition !== "object") return value === condition;
    if ("in" in condition) return condition.in.includes(value);
    if ("not" in condition) return value !== condition.not;
    if (condition.gt !== undefined) return value !== null && value > condition.gt;
    if (condition.lte !== undefined) return value !== null && value <= condition.lte;
    return true;
  });
}

function setup({ guests = [], stays = [], sessions = [], pages = [], fail = [] } = {}) {
  const events = [];
  const deletes = [];
  let page = 0;
  function model(rows) {
    return {
      findMany: ({ where, take }) => rows.filter(row => matches(row, where)).slice(0, take ?? rows.length).map(row => ({ ...row })),
      updateMany: ({ where, data }) => {
        const matching = rows.filter(row => matches(row, where));
        matching.forEach(row => Object.assign(row, data));
        return { count: matching.length };
      },
    };
  }
  Object.assign(db, {
    guest: model(guests), checkInGuest: model(stays),
    idUploadSession: {
      ...model(sessions), count: ({ where }) => sessions.filter(row => matches(row, where)).length,
      deleteMany: ({ where }) => {
        const remaining = sessions.filter(row => !matches(row, where));
        const count = sessions.length - remaining.length;
        sessions.splice(0, sessions.length, ...remaining);
        return { count };
      },
    },
    staffEvent: { create: ({ data }) => events.push(data) },
    $transaction: operation => typeof operation === "function" ? operation(db) : Promise.all(operation),
  });
  r2.send = async command => {
    assert.equal(command.input.Bucket, "test-id-bucket");
    if (command instanceof ListObjectsV2Command) {
      assert.equal(command.input.Prefix, "guest-ids/sessions/");
      assert.equal(command.input.ContinuationToken, page ? String(page) : undefined);
      const items = pages[page++] ?? [];
      return { Contents: items.map(([Key, LastModified]) => ({ Key, LastModified })),
        IsTruncated: page < pages.length, NextContinuationToken: String(page) };
    }
    assert.ok(command instanceof DeleteObjectsCommand);
    const items = command.input.Delete.Objects;
    deletes.push(...items.map(item => item.Key));
    return { Deleted: items.filter(item => !fail.includes(item.Key)), Errors: items.filter(item => fail.includes(item.Key)) };
  };
  return { events, deletes };
}

test("cleanup protects shared and live photos and deletes expired and abandoned photos across pages", async () => {
  const shared = { id: "g1", primaryIdFrontFileKey: key("shared"), idImagesRetainUntil: lastWeek };
  const expired = { id: "g2", primaryIdFrontFileKey: key("expired"), idImagesRetainUntil: lastWeek };
  const senior = { id: "g3", seniorCitizenIdFrontFileKey: key("senior"), seniorCitizenIdBackFileKey: key("senior", "back"),
    seniorIdImagesRetainUntil: lastWeek, primaryIdFrontFileKey: key("valid"), idImagesRetainUntil: nextWeek };
  const legacy = { id: "g4", pwdIdFrontFileKey: key("old-pwd") };
  const valid = { id: "s1", primaryIdFrontFileKey: key("shared"), idImagesRetainUntil: nextWeek };
  const legacyRecent = { id: "s2", primaryIdFrontFileKey: key("unknown-recent") };
  const sessions = [{ token: "pending", expiresAt: nextWeek }, { token: "abandoned", expiresAt: lastWeek }];
  const { deletes, events } = setup({
    guests: [shared, expired, senior, legacy], stays: [valid, legacyRecent], sessions,
    pages: [
      [[key("shared"), old], [key("pending"), old], [key("fresh"), now], [key("unknown-recent"), lastWeek]],
      [[key("old-pwd"), old], [key("abandoned"), yesterday], [key("valid"), old], ["other-bucket-asset.jpg", old]],
    ],
  });
  const result = await cleanIdPhotos({ now, dryRun: false });
  assert.deepEqual(new Set(deletes), new Set([key("expired"), key("senior"), key("senior", "back"), key("abandoned"), key("old-pwd")]));
  assert.deepEqual(result, { dryRun: false, eligibleObjects: 5, deletedObjects: 5, failedObjects: 0, expiredSessions: 1 });
  assert.equal(shared.primaryIdFrontFileKey, key("shared"));
  assert.equal(valid.primaryIdFrontFileKey, key("shared"));
  assert.equal(expired.primaryIdFrontFileKey, null);
  assert.equal(expired.idImagesDeletedAt, now);
  assert.equal(senior.primaryIdFrontFileKey, key("valid"));
  assert.equal(senior.seniorCitizenIdBackFileKey, null);
  assert.equal(senior.seniorIdImagesDeletedAt, now);
  assert.equal(legacy.pwdIdFrontFileKey, null);
  assert.equal(sessions.length, 1);
  assert.equal(events.length, 1);
  assert.equal(events[0].action, "ID_PHOTO_CLEANUP");
  assert.doesNotMatch(JSON.stringify(events), /guest-ids|photo\.jpg/);
});

test("a dry run changes nothing and a partial storage failure leaves its pointer for retry", async () => {
  const entry = { id: "g1", primaryIdFrontFileKey: key("pair"), primaryIdBackFileKey: key("pair", "back"), idImagesRetainUntil: lastWeek };
  const sessions = [{ token: "abandoned", expiresAt: lastWeek }];
  let result = setup({ guests: [entry], sessions });
  assert.deepEqual(await cleanIdPhotos({ now }), { dryRun: true, eligibleObjects: 2, deletedObjects: 0, failedObjects: 0, expiredSessions: 1 });
  assert.deepEqual(result.deletes, []);
  assert.deepEqual(result.events, []);
  assert.equal(sessions.length, 1);
  assert.equal(entry.primaryIdFrontFileKey, key("pair"));

  result = setup({ guests: [entry], fail: [key("pair", "back")] });
  assert.equal((await cleanIdPhotos({ now, dryRun: false })).failedObjects, 1);
  assert.equal(entry.primaryIdFrontFileKey, null);
  assert.equal(entry.primaryIdBackFileKey, key("pair", "back"));
  assert.equal(entry.idImagesDeletedAt, undefined);
  setup({ guests: [entry] });
  assert.equal((await cleanIdPhotos({ now, dryRun: false })).deletedObjects, 1);
  assert.equal(entry.primaryIdBackFileKey, null);
  assert.equal(entry.idImagesDeletedAt, now);
});

test("scheduled cleanup requires authentication and supports a read-only preview", async () => {
  const { deletes } = setup();
  const url = "https://pms.example/api/jobs/id-photo-cleanup?dryRun=1";
  assert.equal((await GET(new Request(url))).status, 401);
  const result = await GET(new Request(url, { headers: { Authorization: "Bearer cleanup-test-secret" } }));
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("cache-control"), "no-store");
  assert.equal((await result.json()).dryRun, true);
  assert.deepEqual(deletes, []);
});
