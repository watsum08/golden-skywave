import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { backUpIdPhotos, restoreIdPhotos } from "../lib/id-photo-backup.ts";
import { retentionDeadline } from "../lib/id-documents.ts";
import { deleteIdPhotos, localIdPhotoCaptureTime, readIdPhoto, storeIdPhoto } from "../lib/id-photo-storage.ts";

const prefix = "pms-photo-backup/v1/";
const photoKey = () => `guest-ids/sessions/${randomUUID()}/front-${randomUUID()}.jpg`;
const backupKey = key => prefix + createHash("sha256").update(key).digest("hex");

function memoryBucket() {
  const objects = new Map();
  const client = {
    async send(command) {
      const { Key, Prefix, Metadata, Body, IfMatch } = command.input;
      const object = objects.get(Key);
      switch (command.constructor.name) {
        case "ListObjectsV2Command":
          return { Contents: [...objects.keys()].filter(key => key.startsWith(Prefix)).map(Key => ({ Key })) };
        case "HeadObjectCommand":
          if (!object) throw Object.assign(new Error("Not found"), { $metadata: { httpStatusCode: 404 } });
          return { Metadata: object.metadata, ContentLength: object.bytes.length, ETag: object.etag };
        case "PutObjectCommand":
          objects.set(Key, { bytes: Buffer.from(Body), metadata: Metadata, etag: randomUUID() });
          return {};
        case "GetObjectCommand":
          assert.equal(IfMatch, object.etag);
          return { Body: { transformToByteArray: async () => new Uint8Array(object.bytes) } };
        case "DeleteObjectCommand":
          objects.delete(Key);
          return {};
        default:
          assert.fail(`Unexpected storage command ${command.constructor.name}`);
      }
    },
  };
  return { objects, store: { client, bucket: "private-test", key: randomBytes(32) } };
}

test("photo backup keeps the original deadline and restores only verified, referenced files", async () => {
  const directory = await mkdtemp(join(tmpdir(), "gsw-id-backup-test-"));
  const previous = process.env.PMS_ID_PHOTO_DIRECTORY;
  process.env.PMS_ID_PHOTO_DIRECTORY = directory;
  const { store, objects } = memoryBucket();
  const bytes = Buffer.from("synthetic photo for an encrypted backup test");
  const key = photoKey();
  const unreferenced = photoKey();
  const oldKey = photoKey();
  const capture = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
  capture.setUTCMilliseconds(0);
  const reference = { key, until: retentionDeadline(new Date(), "12"), legacy: false };
  try {
    for (const file of [key, unreferenced]) await storeIdPhoto(file, bytes, "image/jpeg");
    await utimes(join(directory, key), capture, capture);
    const oldCapture = new Date("2020-01-01T00:00:00.000Z");
    objects.set(backupKey(oldKey), {
      bytes,
      metadata: { "captured-at": oldCapture.toISOString(), "expires-at": retentionDeadline(oldCapture, "12").toISOString(),
        "key-id": "expired-test-fixture" },
    });

    assert.deepEqual(await backUpIdPhotos(store, [reference]), { uploaded: 1, alreadyBackedUp: 0, expiredRemoved: 1 });
    assert.deepEqual([...objects.keys()], [backupKey(key)]);
    const object = objects.get(backupKey(key));
    assert.equal(object.metadata["captured-at"], capture.toISOString());
    assert.equal(object.metadata["expires-at"], retentionDeadline(capture, "12").toISOString());
    assert.equal(object.bytes.includes(bytes), false);
    assert.deepEqual(await backUpIdPhotos(store, [reference]), { uploaded: 0, alreadyBackedUp: 1, expiredRemoved: 0 });

    const shorter = { ...reference, until: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) };
    assert.equal((await backUpIdPhotos(store, [shorter])).uploaded, 1);
    const updated = objects.get(backupKey(key));
    assert.equal(updated.metadata["expires-at"], shorter.until.toISOString());
    assert.deepEqual(await restoreIdPhotos(store, [shorter]), { restored: 0, alreadyLocal: 1, missing: 0 });
    await deleteIdPhotos([key]);
    await assert.rejects(backUpIdPhotos(store, [shorter]), /missing locally/);
    await assert.rejects(restoreIdPhotos({ ...store, key: randomBytes(32) }, [shorter]), /key does not match/);
    updated.bytes[28] ^= 1;
    await assert.rejects(restoreIdPhotos(store, [shorter]));
    assert.equal(await localIdPhotoCaptureTime(key), undefined);
    updated.bytes[28] ^= 1;
    assert.deepEqual(await restoreIdPhotos(store, [shorter]), { restored: 1, alreadyLocal: 0, missing: 0 });
    assert.deepEqual(await readIdPhoto(key), bytes);
    assert.equal(+(await localIdPhotoCaptureTime(key)), +capture);
  } finally {
    if (previous === undefined) delete process.env.PMS_ID_PHOTO_DIRECTORY;
    else process.env.PMS_ID_PHOTO_DIRECTORY = previous;
    await rm(directory, { recursive: true, force: true });
  }
});
