import {
  DeleteObjectsCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand,
} from "@aws-sdk/client-s3";
import { randomUUID } from "node:crypto";
import { link, lstat, mkdir, readFile, readdir, rm, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { r2, R2_BUCKET_NAME } from "./r2";

export const idPhotoPrefix = "guest-ids/sessions/";
export const maxIdPhotoBytes = 20 * 1024 * 1024;
const sessionPattern = /^[a-f0-9-]{36}$/i;
const keyPattern = /^guest-ids\/sessions\/([a-f0-9-]{36})\/(?:front|back)-[a-f0-9-]{36}\.(?:jpg|png|webp|heic|heif)$/i;
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === "ENOENT";

function localRoot() {
  const directory = process.env.PMS_ID_PHOTO_DIRECTORY?.trim();
  if (!directory) return null;
  if (!path.isAbsolute(directory)) throw new Error("The local ID photo directory must be an absolute path.");
  const root = path.resolve(directory);
  const relative = path.relative(process.cwd(), root);
  if (relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep)))
    throw new Error("Use a private ID photo directory outside the PMS application.");
  return root;
}

function filePath(root: string, key: string) {
  if (!keyPattern.test(key)) throw new Error("Invalid local ID photo key.");
  return path.join(root, ...key.split("/"));
}

async function fileInfo(file: string) {
  try {
    const info = await lstat(file);
    if (!info.isFile()) throw new Error("Invalid local ID photo file.");
    return info;
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

export function requireIdPhotoStorage() {
  if (!localRoot() && !R2_BUCKET_NAME) throw new Error("ID photo storage is not configured.");
}

function localIdPhotoPath(key: string) {
  const root = localRoot();
  if (!root) throw new Error("Set PMS_ID_PHOTO_DIRECTORY to the private local photo store.");
  return filePath(root, key);
}

export async function localIdPhotoCaptureTime(key: string) {
  return (await fileInfo(localIdPhotoPath(key)))?.mtime;
}

export async function restoreLocalIdPhoto(key: string, bytes: Buffer, capturedAt: Date) {
  const file = localIdPhotoPath(key);
  if (await fileInfo(file)) return false;
  if (!bytes.length || bytes.length > maxIdPhotoBytes) throw new Error("Invalid photo backup size.");
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const partial = file + "." + randomUUID() + ".partial";
  try {
    await writeFile(partial, bytes, { flag: "wx", mode: 0o600, flush: true });
    await utimes(partial, capturedAt, capturedAt);
    try { await link(partial, file); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST" && await fileInfo(file)) return false;
      throw error;
    }
    return true;
  } finally {
    await rm(partial, { force: true });
  }
}

export async function storeIdPhoto(key: string, bytes: Buffer, contentType: string) {
  const root = localRoot();
  if (!root) {
    await r2.send(new PutObjectCommand({ Bucket: R2_BUCKET_NAME, Key: key, Body: bytes, ContentType: contentType }));
    return;
  }
  const file = filePath(root, key);
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  // The upload session only receives this unique key after the write completes.
  await writeFile(file, bytes, { flag: "wx", mode: 0o600, flush: true });
}

export async function idPhotoSize(key: string) {
  const root = localRoot();
  if (root) return (await fileInfo(filePath(root, key)))?.size ?? 0;
  try {
    const photo = await r2.send(new HeadObjectCommand({ Bucket: R2_BUCKET_NAME, Key: key }));
    return photo.ContentLength ?? 0;
  } catch (error) {
    if ((error as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode === 404) return 0;
    throw error;
  }
}

export async function readIdPhoto(key: string) {
  const root = localRoot();
  if (root) {
    const file = filePath(root, key);
    const info = await fileInfo(file);
    if (!info?.size || info.size > maxIdPhotoBytes) throw new Error("Invalid photo.");
    return readFile(file);
  }
  const file = await r2.send(new GetObjectCommand({ Bucket: R2_BUCKET_NAME, Key: key }));
  if (!file.Body || (file.ContentLength ?? 0) > maxIdPhotoBytes) throw new Error("Invalid photo.");
  return file.Body.transformToByteArray();
}

export async function deleteIdPhotos(keys: string[]) {
  const root = localRoot();
  if (!root) return r2.send(new DeleteObjectsCommand({
    Bucket: R2_BUCKET_NAME, Delete: { Objects: keys.map(Key => ({ Key })), Quiet: false },
  }));
  const Deleted = [];
  const Errors = [];
  for (const Key of keys) {
    try {
      await rm(filePath(root, Key), { force: true });
      Deleted.push({ Key });
    } catch {
      Errors.push({ Key });
    }
  }
  return { Deleted, Errors };
}

async function entries(directory: string) {
  try {
    return await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (missing(error)) return [];
    throw error;
  }
}

export async function listIdPhotos(limit: number, cursor?: string) {
  const root = localRoot();
  if (!root) return r2.send(new ListObjectsV2Command({
    Bucket: R2_BUCKET_NAME, Prefix: idPhotoPrefix, MaxKeys: limit, ContinuationToken: cursor,
  }));
  const sessions = path.join(root, idPhotoPrefix);
  const folders = (await entries(sessions)).filter(folder => folder.isDirectory() && sessionPattern.test(folder.name));
  const Contents: { Key: string; LastModified: Date }[] = [];
  for (const session of folders.map(folder => folder.name).sort()) {
    const prefix = idPhotoPrefix + session + "/";
    if (cursor && prefix < cursor && !cursor.startsWith(prefix)) continue;
    const files = await entries(path.join(sessions, session));
    for (const name of files.filter(file => file.isFile()).map(file => file.name).sort()) {
      const Key = prefix + name;
      if (!keyPattern.test(Key) || (cursor && Key <= cursor)) continue;
      const info = await fileInfo(filePath(root, Key));
      if (!info) continue;
      if (Contents.length === limit)
        return { Contents, IsTruncated: true, NextContinuationToken: Contents.at(-1)?.Key };
      Contents.push({ Key, LastModified: info.mtime });
    }
  }
  return { Contents, IsTruncated: false, NextContinuationToken: undefined };
}
