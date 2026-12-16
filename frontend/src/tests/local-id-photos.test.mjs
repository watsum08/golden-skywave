import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import sharp from "sharp";
import { markedPhoto } from "../lib/id-view.ts";
import { r2 } from "../lib/r2.ts";
import {
  deleteIdPhotos, idPhotoSize, listIdPhotos, readIdPhoto, storeIdPhoto,
} from "../lib/id-photo-storage.ts";

test("local photos support upload, reuse, watermarked viewing and retention without R2", async () => {
  const directory = await mkdtemp(join(tmpdir(), "gsw-local-photos-"));
  const originalDirectory = process.env.PMS_ID_PHOTO_DIRECTORY;
  const send = r2.send;
  process.env.PMS_ID_PHOTO_DIRECTORY = directory;
  r2.send = () => assert.fail("Local storage contacted R2");
  try {
    const session = randomUUID();
    const photo = await sharp({ create: { width: 900, height: 600, channels: 3, background: "white" } }).jpeg().toBuffer();
    const keys = [randomUUID(), randomUUID()].sort().map(id => `guest-ids/sessions/${session}/front-${id}.jpg`);
    for (const key of keys) await storeIdPhoto(key, photo, "image/jpeg");

    assert.equal(await idPhotoSize(keys[0]), photo.length);
    assert.deepEqual(await readIdPhoto(keys[0]), photo);
    const viewed = await markedPhoto(keys[0], { firstName: "Staff", lastName: "Test" });
    assert.equal(viewed.headers.get("Content-Type"), "image/jpeg");
    assert.notDeepEqual(Buffer.from(await viewed.arrayBuffer()), photo);

    const first = await listIdPhotos(1);
    assert.equal(first.Contents[0].Key, keys[0]);
    assert.equal(first.IsTruncated, true);
    assert.deepEqual((await deleteIdPhotos([keys[0]])).Deleted, [{ Key: keys[0] }]);
    const next = await listIdPhotos(1, first.NextContinuationToken);
    assert.deepEqual(next.Contents.map(item => item.Key), [keys[1]]);
    assert.equal(next.IsTruncated, false);
    assert.equal(await idPhotoSize(keys[0]), 0);
    await assert.rejects(storeIdPhoto("guest-ids/sessions/../../../front.jpg", photo, "image/jpeg"), /Invalid local ID photo key/);
  } finally {
    r2.send = send;
    if (originalDirectory === undefined) delete process.env.PMS_ID_PHOTO_DIRECTORY;
    else process.env.PMS_ID_PHOTO_DIRECTORY = originalDirectory;
    await rm(directory, { recursive: true, force: true });
  }
});
