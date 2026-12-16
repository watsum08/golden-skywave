import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client,
} from "@aws-sdk/client-s3";
import { parse } from "dotenv";
import type { Client } from "pg";
import { retentionDeadline } from "./id-documents";
import {
  localIdPhotoCaptureTime, maxIdPhotoBytes, readIdPhoto, restoreLocalIdPhoto,
} from "./id-photo-storage";

const prefix = "pms-photo-backup/v1/";
const extraBytes = 28; // 12-byte AES-GCM nonce and 16-byte authentication tag.

export type PhotoReference = { key: string; until: Date | null; legacy: boolean };
type PhotoBackupStore = { client: Pick<S3Client, "send">; bucket: string; key: Buffer };
type PhotoTimes = { capturedAt: Date; expiresAt: Date };

export async function photoBackupStore(): Promise<PhotoBackupStore | null> {
  const settings = await readFile(".env.photo-backup.local").catch(error => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return Buffer.alloc(0);
    throw error;
  });
  const env = parse(settings);
  const bucket = env.PMS_R2_PHOTO_BACKUP_BUCKET?.trim();
  const accessKeyId = env.PMS_R2_PHOTO_BACKUP_ACCESS_KEY_ID?.trim();
  const secretAccessKey = env.PMS_R2_PHOTO_BACKUP_SECRET_ACCESS_KEY?.trim();
  if (!bucket && !accessKeyId && !secretAccessKey) return null;
  if (!process.env.PMS_ID_PHOTO_DIRECTORY?.trim())
    throw new Error("Configure the private local ID photo directory before using the recovery bucket.");
  const endpoint = env.PMS_R2_PHOTO_BACKUP_ENDPOINT?.trim() ||
    `https://${process.env.R2_ACCOUNT_ID ?? ""}.r2.cloudflarestorage.com`;
  const key = Buffer.from(env.PMS_PHOTO_BACKUP_KEY?.trim() ?? "", "base64");
  if (!bucket || bucket === process.env.R2_BUCKET_NAME || !accessKeyId || !secretAccessKey ||
      key.length !== 32 || !/^https:\/\/[a-f0-9]{32}(?:\.(?:eu|us|fedramp))?\.r2\.cloudflarestorage\.com\/?$/i.test(endpoint))
    throw new Error("Configure the separate R2 backup bucket, bucket credentials, endpoint and 32-byte photo backup key.");
  return { bucket, key, client: new S3Client({ region: "auto", endpoint, requestChecksumCalculation: "WHEN_REQUIRED",
    credentials: { accessKeyId, secretAccessKey },
  }) };
}

export async function backupPhotoReferences(db: Client) {
  const { rows } = await db.query<PhotoReference>(`
    WITH references_by_document AS (
      SELECT refs.*
      FROM (
        SELECT "primaryIdFrontFileKey", "primaryIdBackFileKey", "idImagesRetainUntil", "idImagesDeletedAt",
          "seniorCitizenIdFrontFileKey", "seniorCitizenIdBackFileKey", "seniorIdImagesRetainUntil", "seniorIdImagesDeletedAt",
          "pwdIdFrontFileKey", "pwdIdBackFileKey", "pwdIdImagesRetainUntil", "pwdIdImagesDeletedAt"
        FROM "Guest"
        UNION ALL
        SELECT "primaryIdFrontFileKey", "primaryIdBackFileKey", "idImagesRetainUntil", "idImagesDeletedAt",
          "seniorCitizenIdFrontFileKey", "seniorCitizenIdBackFileKey", "seniorIdImagesRetainUntil", "seniorIdImagesDeletedAt",
          "pwdIdFrontFileKey", "pwdIdBackFileKey", "pwdIdImagesRetainUntil", "pwdIdImagesDeletedAt"
        FROM "CheckInGuest"
      ) guest
      CROSS JOIN LATERAL (VALUES
        ("primaryIdFrontFileKey", "primaryIdBackFileKey", "idImagesRetainUntil", "idImagesDeletedAt"),
        ("seniorCitizenIdFrontFileKey", "seniorCitizenIdBackFileKey", "seniorIdImagesRetainUntil", "seniorIdImagesDeletedAt"),
        ("pwdIdFrontFileKey", "pwdIdBackFileKey", "pwdIdImagesRetainUntil", "pwdIdImagesDeletedAt")
      ) AS refs(front, back, until, deleted)
      WHERE refs.deleted IS NULL
    )
    SELECT key, max(until) AS until, bool_or(until IS NULL) AS legacy
    FROM references_by_document CROSS JOIN LATERAL (VALUES (front), (back)) AS keys(key)
    WHERE key IS NOT NULL AND (until IS NULL OR until > transaction_timestamp())
    GROUP BY key
  `);
  return rows;
}

function objectKey(key: string) {
  return prefix + createHash("sha256").update(key).digest("hex");
}

function keyFingerprint(key: Buffer) {
  return createHash("sha256").update(key).digest("hex").slice(0, 24);
}

function associatedData(fileKey: string, { capturedAt, expiresAt }: PhotoTimes) {
  return Buffer.from(JSON.stringify([fileKey, capturedAt.toISOString(), expiresAt.toISOString()]));
}

function encrypt(store: PhotoBackupStore, fileKey: string, times: PhotoTimes, bytes: Uint8Array) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", store.key, nonce);
  cipher.setAAD(associatedData(fileKey, times));
  const body = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), body]);
}

function decrypt(store: PhotoBackupStore, fileKey: string, times: PhotoTimes, bytes: Uint8Array) {
  if (bytes.length <= extraBytes || bytes.length > maxIdPhotoBytes + extraBytes) throw new Error("Invalid backup photo size.");
  const cipher = createDecipheriv("aes-256-gcm", store.key, bytes.subarray(0, 12));
  cipher.setAAD(associatedData(fileKey, times));
  cipher.setAuthTag(bytes.subarray(12, extraBytes));
  return Buffer.concat([cipher.update(bytes.subarray(extraBytes)), cipher.final()]);
}

function deadline(reference: PhotoReference, capturedAt: Date) {
  const maximum = retentionDeadline(capturedAt, "12");
  return reference.legacy || !reference.until || reference.until > maximum ? maximum : reference.until;
}

function photoMetadata(metadata: Record<string, string> | undefined) {
  const capturedAt = new Date(metadata?.["captured-at"] ?? "");
  const expiresAt = new Date(metadata?.["expires-at"] ?? "");
  if (!Number.isFinite(+capturedAt) || !Number.isFinite(+expiresAt) || expiresAt <= capturedAt ||
      expiresAt > retentionDeadline(capturedAt, "12") || !metadata?.["key-id"])
    throw new Error("Invalid photo backup metadata.");
  return { capturedAt, expiresAt, keyId: metadata["key-id"] };
}

function missingObject(error: unknown) {
  return (error as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode === 404;
}

async function existingPhoto(store: PhotoBackupStore, key: string) {
  try {
    return await store.client.send(new HeadObjectCommand({ Bucket: store.bucket, Key: key }));
  } catch (error) {
    if (missingObject(error)) return null;
    throw error;
  }
}

export async function backUpIdPhotos(store: PhotoBackupStore, references: PhotoReference[]) {
  const keyId = keyFingerprint(store.key);
  const summary = { uploaded: 0, alreadyBackedUp: 0, expiredRemoved: 0 };
  let cursor: string | undefined;
  do {
    const page = await store.client.send(new ListObjectsV2Command({ Bucket: store.bucket, Prefix: prefix, ContinuationToken: cursor }));
    for (const { Key } of page.Contents ?? []) {
      if (!Key?.startsWith(prefix) || !/^[a-f0-9]{64}$/.test(Key.slice(prefix.length))) continue;
      const object = await existingPhoto(store, Key);
      if (object && photoMetadata(object.Metadata).expiresAt <= new Date()) {
        await store.client.send(new DeleteObjectCommand({ Bucket: store.bucket, Key }));
        summary.expiredRemoved++;
      }
    }
    if (page.IsTruncated && (!page.NextContinuationToken || page.NextContinuationToken === cursor))
      throw new Error("Could not finish listing the ID photo backup bucket.");
    cursor = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (cursor);

  for (const reference of references) {
    if (!reference.legacy && reference.until && reference.until <= new Date()) continue;
    const Key = objectKey(reference.key);
    const object = await existingPhoto(store, Key);
    const capturedAt = await localIdPhotoCaptureTime(reference.key);
    if (!capturedAt) throw new Error("A saved ID photo is missing locally. Restore it before publishing the new recovery copy.");
    const expiresAt = deadline(reference, capturedAt);
    if (expiresAt <= new Date()) continue;
    if (object) {
      const previous = photoMetadata(object.Metadata);
      if (previous.keyId !== keyId) throw new Error("The photo backup key differs from the key already used for this bucket.");
      if (+previous.expiresAt === +expiresAt && +previous.capturedAt === +capturedAt) {
        summary.alreadyBackedUp++;
        continue;
      }
    }
    const bytes = await readIdPhoto(reference.key);
    if (expiresAt <= new Date()) continue;
    await store.client.send(new PutObjectCommand({
      Bucket: store.bucket, Key, Body: encrypt(store, reference.key, { capturedAt, expiresAt }, bytes),
      ContentType: "application/octet-stream",
      Metadata: { "captured-at": capturedAt.toISOString(), "expires-at": expiresAt.toISOString(), "key-id": keyId },
    }));
    summary.uploaded++;
  }
  return summary;
}

export async function restoreIdPhotos(store: PhotoBackupStore, references: PhotoReference[]) {
  const keyId = keyFingerprint(store.key);
  const summary = { restored: 0, alreadyLocal: 0, missing: 0 };
  for (const reference of references) {
    if (await localIdPhotoCaptureTime(reference.key)) {
      summary.alreadyLocal++;
      continue;
    }
    const Key = objectKey(reference.key);
    const head = await existingPhoto(store, Key);
    if (!head) { summary.missing++; continue; }
    const times = photoMetadata(head.Metadata);
    if (times.expiresAt <= new Date() || deadline(reference, times.capturedAt) <= new Date()) continue;
    if (times.keyId !== keyId) throw new Error("The photo backup key does not match the stored backups.");
    if (!head.ContentLength || head.ContentLength > maxIdPhotoBytes + extraBytes)
      throw new Error("Invalid backup photo size.");
    const file = await store.client.send(new GetObjectCommand({ Bucket: store.bucket, Key, IfMatch: head.ETag }));
    if (!file.Body) throw new Error("The photo backup object had no body.");
    const bytes = decrypt(store, reference.key, times, await file.Body.transformToByteArray());
    if (times.expiresAt > new Date() && deadline(reference, times.capturedAt) > new Date() &&
        await restoreLocalIdPhoto(reference.key, bytes, times.capturedAt)) summary.restored++;
  }
  return summary;
}
