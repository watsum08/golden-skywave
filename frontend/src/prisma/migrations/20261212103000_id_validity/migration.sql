BEGIN;

ALTER TABLE "Guest"
  ADD COLUMN "primaryIdExpiresOn" DATE,
  ADD COLUMN "seniorCitizenIdExpiresOn" DATE,
  ADD COLUMN "seniorIdImagesRetainUntil" TIMESTAMP(3),
  ADD COLUMN "seniorIdImagesDeletedAt" TIMESTAMP(3);

-- Preserve existing senior photo metadata. No expiry can be inferred for legacy IDs.
UPDATE "Guest"
SET "seniorIdImagesRetainUntil" = "idImagesRetainUntil",
    "seniorIdImagesDeletedAt" = "idImagesDeletedAt"
WHERE "seniorCitizenIdFrontFileKey" IS NOT NULL OR "seniorCitizenIdBackFileKey" IS NOT NULL;

ALTER TABLE "CheckInGuest"
  ADD COLUMN "primaryIdExpiresOn" DATE,
  ADD COLUMN "seniorCitizenIdExpiresOn" DATE,
  ADD COLUMN "seniorIdImagesRetainUntil" TIMESTAMP(3),
  ADD COLUMN "seniorIdImagesDeletedAt" TIMESTAMP(3);

-- Preserve existing senior photo metadata. No expiry can be inferred for legacy IDs.
UPDATE "CheckInGuest"
SET "seniorIdImagesRetainUntil" = "idImagesRetainUntil",
    "seniorIdImagesDeletedAt" = "idImagesDeletedAt"
WHERE "seniorCitizenIdFrontFileKey" IS NOT NULL OR "seniorCitizenIdBackFileKey" IS NOT NULL;

COMMIT;
