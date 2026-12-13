import type { Prisma } from "@prisma/client";
import { HeadObjectCommand } from "@aws-sdk/client-s3";
import { BookingError, iso, today } from "./reservations/calendar";
import { masked } from "./guests";

export const documentFields = {
  primaryIdType: true, primaryIdNumber: true, primaryIdExpiresOn: true,
  primaryIdFrontFileKey: true, primaryIdBackFileKey: true,
  idImagesRetainUntil: true, idImagesDeletedAt: true,
  seniorCitizenIdNumber: true, seniorCitizenIdExpiresOn: true,
  seniorCitizenIdFrontFileKey: true, seniorCitizenIdBackFileKey: true,
  seniorIdImagesRetainUntil: true, seniorIdImagesDeletedAt: true,
  seniorCitizenVerifiedAt: true,
} satisfies Prisma.GuestSelect;

export type Documents = Prisma.GuestGetPayload<{ select: typeof documentFields }>;
export type Side = "primary" | "senior";

export function retentionDeadline(start: Date, configured = process.env.ID_IMAGE_RETENTION_MONTHS ?? "12") {
  const months = Number(configured);
  if (!Number.isInteger(months) || months < 1)
    throw new BookingError("ID_IMAGE_RETENTION_MONTHS must be a positive whole number.");
  // Clamp end-of-month dates, including February 29, rather than rolling into March.
  const end = new Date(start);
  end.setUTCMonth(end.getUTCMonth() + Math.min(12, months), 1);
  const last = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
  end.setUTCDate(Math.min(start.getUTCDate(), last));
  return end;
}

export function documentFor(guest: Documents, side: Side) {
  return side === "primary" ? {
    type: guest.primaryIdType, number: guest.primaryIdNumber, expiry: guest.primaryIdExpiresOn,
    front: guest.primaryIdFrontFileKey, back: guest.primaryIdBackFileKey,
    until: guest.idImagesRetainUntil, deleted: guest.idImagesDeletedAt,
  } : {
    type: "SENIOR_CITIZEN_CARD" as const, number: guest.seniorCitizenIdNumber,
    expiry: guest.seniorCitizenIdExpiresOn, front: guest.seniorCitizenIdFrontFileKey,
    back: guest.seniorCitizenIdBackFileKey, until: guest.seniorIdImagesRetainUntil,
    deleted: guest.seniorIdImagesDeletedAt,
  };
}

type Document = ReturnType<typeof documentFor>;

export function documentProblem(doc: Document, now = new Date()) {
  if (!doc.type || !doc.number?.trim()) return "No complete ID on file.";
  if (!doc.expiry) return "The previous ID has no recorded expiry date.";
  if (doc.expiry < today(now)) return "ID expired on " + iso(doc.expiry) + ". A valid replacement is required.";
  if (doc.deleted || !doc.front || !doc.back || doc.front === doc.back) return "Saved photos are missing or deleted.";
  if (!doc.until || doc.until <= now) return "The photo retention period has ended.";
  return null;
}

export const stayDocumentFields = {
  ...documentFields, seniorDiscountEligible: true,
} satisfies Prisma.CheckInGuestSelect;

// A profile can retain a senior card even when the guest did not use it on this stay.
export function matchesStayDocument(
  entry: Prisma.CheckInGuestGetPayload<{ select: typeof stayDocumentFields }>,
  kind: Side, current: Document,
) {
  if (kind === "senior" && !entry.seniorDiscountEligible) return false;
  const snapshot = documentFor(entry, kind);
  return !documentProblem(current) && !documentProblem(snapshot) &&
    snapshot.front === current.front && snapshot.back === current.back;
}

async function photosExist(front: string, back: string) {
  const { r2, R2_BUCKET_NAME } = await import("./r2");
  try {
    const objects = await Promise.all([front, back].map(Key =>
      r2.send(new HeadObjectCommand({ Bucket: R2_BUCKET_NAME, Key }))));
    return objects.every(obj => (obj.ContentLength ?? 0) > 0);
  } catch (error) {
    if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404)
      return false;
    throw new BookingError("Could not verify ID storage. Retry before taking new photos.");
  }
}

export async function documentSummary(doc: Document, checkFiles = photosExist) {
  let reason = documentProblem(doc);
  if (!reason) {
    try {
      if (!await checkFiles(doc.front!, doc.back!)) reason = "Saved photos are no longer available.";
    } catch (error) {
      if (!(error instanceof BookingError)) throw error;
      reason = error.message;
    }
  }
  return {
    type: doc.type, maskedNumber: masked(doc.number), expiresOn: doc.expiry ? iso(doc.expiry) : null,
    deadline: doc.until?.getTime() ?? 0, reason,
  };
}

export type SavedId = Awaited<ReturnType<typeof documentSummary>>;

export function savedPair(guest: Documents, side: Side, number: string, expiry: Date, label: string) {
  const doc = documentFor(guest, side);
  const reason = documentProblem(doc);
  if (reason) throw new BookingError(label + ": " + reason + " Upload both sides again.");
  if (doc.number!.trim().toUpperCase() !== number || +doc.expiry! !== +expiry)
    throw new BookingError(label + " has changed. Review the saved profile or take new photos.");
  return { idFrontFileKey: doc.front!, idBackFileKey: doc.back!, retainUntil: doc.until! };
}
