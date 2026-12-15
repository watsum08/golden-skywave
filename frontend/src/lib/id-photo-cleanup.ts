import { DeleteObjectsCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { Prisma } from "@prisma/client";
import { retentionDeadline } from "./id-documents";
import { prisma } from "./prisma";
import { r2, R2_BUCKET_NAME } from "./r2";

const prefix = "guest-ids/sessions/";
const pageSize = 200;
const graceMs = 24 * 60 * 60_000;
const documents = [
  { front: "primaryIdFrontFileKey", back: "primaryIdBackFileKey", until: "idImagesRetainUntil", deleted: "idImagesDeletedAt" },
  { front: "seniorCitizenIdFrontFileKey", back: "seniorCitizenIdBackFileKey", until: "seniorIdImagesRetainUntil", deleted: "seniorIdImagesDeletedAt" },
  { front: "pwdIdFrontFileKey", back: "pwdIdBackFileKey", until: "pwdIdImagesRetainUntil", deleted: "pwdIdImagesDeletedAt" },
] as const;
type Document = (typeof documents)[number];
const select = {
  id: true, primaryIdFrontFileKey: true, primaryIdBackFileKey: true, idImagesRetainUntil: true, idImagesDeletedAt: true,
  seniorCitizenIdFrontFileKey: true, seniorCitizenIdBackFileKey: true, seniorIdImagesRetainUntil: true, seniorIdImagesDeletedAt: true,
  pwdIdFrontFileKey: true, pwdIdBackFileKey: true, pwdIdImagesRetainUntil: true, pwdIdImagesDeletedAt: true,
} as const;
type PhotoRecord = Prisma.GuestGetPayload<{ select: typeof select }>;
type PhotoWhere = Prisma.GuestWhereInput & Prisma.CheckInGuestWhereInput;
type PhotoUpdate = Prisma.GuestUpdateManyMutationInput & Prisma.CheckInGuestUpdateManyMutationInput;

function sessionToken(key: string) {
  // All versions of the QR uploader used this dedicated namespace for front/back images.
  return /^guest-ids\/sessions\/([^/]+)\/(?:front|back)-[^/]+$/.exec(key)?.[1];
}

function readKeys(row: PhotoRecord, doc: Document) {
  return [row[doc.front], row[doc.back]].filter((key): key is string => !!key && !!sessionToken(key));
}

export async function cleanIdPhotos({ dryRun = true, now = new Date() }: { dryRun?: boolean; now?: Date } = {}) {
  if (!R2_BUCKET_NAME) throw new Error("ID photo storage is not configured.");
  const cutoff = new Date(+now - graceMs);
  const summary = { dryRun, eligibleObjects: 0, deletedObjects: 0, failedObjects: 0, expiredSessions: 0 };
  const seen = new Set<string>();

  async function process(candidates: Map<string, Date | null>) {
    const keys = [...candidates.keys()].filter(key => !seen.has(key));
    if (!keys.length) return;
    const keySet = new Set(keys);
    const tokens = [...new Set(keys.map(sessionToken).filter((token): token is string => !!token))];
    const where = { OR: documents.flatMap(doc => [{ [doc.front]: { in: keys } }, { [doc.back]: { in: keys } }]) };
    // A consumed upload disappears in the same transaction that creates the saved references.
    const [guests, stays, sessions] = await prisma.$transaction([
      prisma.guest.findMany({ where, select }),
      prisma.checkInGuest.findMany({ where, select }),
      prisma.idUploadSession.findMany({ where: { token: { in: tokens }, expiresAt: { gt: cutoff } }, select: { token: true } }),
    ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    const guardedTokens = new Set(sessions.map(session => session.token));
    const protectedKeys = new Set(keys.filter(key => guardedTokens.has(sessionToken(key)!)));

    for (const row of [...guests, ...stays]) {
      for (const doc of documents) {
        if (row[doc.deleted]) continue;
        for (const key of readKeys(row, doc)) {
          if (!keySet.has(key)) continue;
          const storedAt = candidates.get(key);
          const deadline = row[doc.until] ?? (storedAt ? retentionDeadline(storedAt, "12") : null);
          if (!deadline || deadline > now) protectedKeys.add(key);
        }
      }
    }
    const eligible = keys.filter(key => !protectedKeys.has(key));
    if (!eligible.length) return;
    for (const key of eligible) seen.add(key);
    summary.eligibleObjects += eligible.length;
    if (dryRun) return;

    const result = await r2.send(new DeleteObjectsCommand({
      Bucket: R2_BUCKET_NAME, Delete: { Objects: eligible.map(Key => ({ Key })), Quiet: false },
    }));
    const eligibleSet = new Set(eligible);
    const failures = new Set(result.Errors?.map(item => item.Key));
    const deleted = new Set((result.Deleted ?? []).flatMap(item =>
      item.Key && !failures.has(item.Key) && eligibleSet.has(item.Key) ? [item.Key] : []));
    summary.deletedObjects += deleted.size;
    summary.failedObjects += eligible.length - deleted.size;
    if (!deleted.size) return;

    await prisma.$transaction(async tx => {
      const targets = [
        { records: guests, update: (where: PhotoWhere, data: PhotoUpdate) => tx.guest.updateMany({ where, data }) },
        { records: stays, update: (where: PhotoWhere, data: PhotoUpdate) => tx.checkInGuest.updateMany({ where, data }) },
      ];
      for (const { records, update } of targets) {
        for (const doc of documents) {
          const affected = records.filter(row => readKeys(row, doc).some(key => deleted.has(key)));
          if (!affected.length) continue;
          const ids = affected.map(row => row.id);
          const expired = { OR: [{ [doc.deleted]: { not: null } }, { [doc.until]: { lte: now } }, { [doc.until]: null }] };
          // Match the actual deleted keys, so a new upload cannot be cleared by this job.
          for (const field of [doc.front, doc.back]) {
            await update({ id: { in: ids }, [field]: { in: [...deleted] }, ...expired }, { [field]: null });
          }
          await update({ id: { in: ids }, [doc.front]: null, [doc.back]: null, [doc.deleted]: null }, { [doc.deleted]: now });
        }
      }
    });
  }

  // Pick up previously expired references even if a past run deleted their objects but stopped before clearing the pointers.
  const expired = { OR: documents.map(doc => ({
    AND: [
      { OR: [{ [doc.until]: { lte: now } }, { [doc.deleted]: { not: null } }] },
      { OR: [{ [doc.front]: { not: null } }, { [doc.back]: { not: null } }] },
    ],
  })) };
  const pageQuery = (after: string | undefined) => ({
    where: { ...expired, id: { gt: after } }, select, take: pageSize, orderBy: { id: "asc" as const },
  });
  const readPages = [
    (after: string | undefined) => prisma.guest.findMany(pageQuery(after)),
    (after: string | undefined) => prisma.checkInGuest.findMany(pageQuery(after)),
  ];
  for (const readPage of readPages) {
    let after: string | undefined;
    for (;;) {
      const rows = await readPage(after);
      const keys = new Set(rows.flatMap(row => documents.flatMap(doc =>
        row[doc.deleted] || (row[doc.until] && row[doc.until]! <= now) ? readKeys(row, doc) : [])));
      const list = [...keys];
      for (let i = 0; i < list.length; i += pageSize) await process(new Map(list.slice(i, i + pageSize).map(key => [key, null])));
      if (rows.length < pageSize) break;
      after = rows.at(-1)!.id;
    }
  }

  // Listing also catches uploads that never made it into the database, including a lost race to save a QR upload.
  let cursor: string | undefined;
  do {
    const page = await r2.send(new ListObjectsV2Command({
      Bucket: R2_BUCKET_NAME, Prefix: prefix, MaxKeys: pageSize, ContinuationToken: cursor,
    }));
    const candidates = new Map<string, Date | null>();
    for (const { Key, LastModified } of page.Contents ?? []) {
      if (Key && sessionToken(Key) && LastModified && LastModified <= cutoff) candidates.set(Key, LastModified);
    }
    await process(candidates);
    if (page.IsTruncated && (!page.NextContinuationToken || page.NextContinuationToken === cursor))
      throw new Error("ID photo list could not be paginated.");
    cursor = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (cursor);

  const expiredSessions = { expiresAt: { lte: cutoff } };
  summary.expiredSessions = dryRun ? await prisma.idUploadSession.count({ where: expiredSessions }) :
    (await prisma.idUploadSession.deleteMany({ where: expiredSessions })).count;
  if (!dryRun && (summary.deletedObjects || summary.expiredSessions || summary.failedObjects)) {
    await prisma.staffEvent.create({ data: { action: "ID_PHOTO_CLEANUP", reason:
      `${summary.deletedObjects} photos deleted · ${summary.expiredSessions} expired sessions removed · ${summary.failedObjects} photo deletions to retry` } });
  }
  return summary;
}
