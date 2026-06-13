/*
  Data-preserving migration for guest identity documents.

  Existing columns are renamed instead of dropped so current R2 file keys
  remain attached to their Guest and CheckInGuest records.
*/

-- Rename existing CheckInGuest document columns.

ALTER TABLE "CheckInGuest"
RENAME COLUMN "idFrontFileKey"
TO "primaryIdFrontFileKey";

ALTER TABLE "CheckInGuest"
RENAME COLUMN "idBackFileKey"
TO "primaryIdBackFileKey";

ALTER TABLE "CheckInGuest"
RENAME COLUMN "seniorCitizenIdImagePath"
TO "seniorCitizenIdFrontFileKey";

-- Add new CheckInGuest document metadata and retention columns.

ALTER TABLE "CheckInGuest"
ADD COLUMN "primaryIdType" "IdType",
ADD COLUMN "primaryIdNumber" TEXT,
ADD COLUMN "seniorCitizenIdBackFileKey" TEXT,
ADD COLUMN "idImagesRetainUntil" TIMESTAMP(3),
ADD COLUMN "idImagesDeletedAt" TIMESTAMP(3);

-- The application now uses private R2 file keys instead of stored URLs.

ALTER TABLE "CheckInGuest"
DROP COLUMN "idFrontUrl",
DROP COLUMN "idBackUrl";

-- Rename existing Guest document columns.

ALTER TABLE "Guest"
RENAME COLUMN "primaryIdImagePath"
TO "primaryIdFrontFileKey";

ALTER TABLE "Guest"
RENAME COLUMN "seniorCitizenIdImagePath"
TO "seniorCitizenIdFrontFileKey";

-- Add back-image and retention columns to Guest.

ALTER TABLE "Guest"
ADD COLUMN "primaryIdBackFileKey" TEXT,
ADD COLUMN "seniorCitizenIdBackFileKey" TEXT,
ADD COLUMN "idImagesRetainUntil" TIMESTAMP(3),
ADD COLUMN "idImagesDeletedAt" TIMESTAMP(3);

-- Add lookup indexes.

CREATE INDEX "CheckIn_roomId_checkInDate_idx"
ON "CheckIn"("roomId", "checkInDate");

CREATE INDEX "CheckInGuest_guestId_idx"
ON "CheckInGuest"("guestId");

CREATE INDEX "Guest_lastName_firstName_idx"
ON "Guest"("lastName", "firstName");

CREATE INDEX "Guest_primaryIdType_primaryIdNumber_idx"
ON "Guest"("primaryIdType", "primaryIdNumber");

CREATE INDEX "IdUploadSession_expiresAt_idx"
ON "IdUploadSession"("expiresAt");