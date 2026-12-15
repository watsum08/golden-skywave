ALTER TABLE "Guest"
  ADD COLUMN "pwdIdNumber" TEXT,
  ADD COLUMN "pwdExpiresOn" DATE,
  ADD COLUMN "pwdVerifiedAt" TIMESTAMP(3),
  ADD COLUMN "pwdIdFrontFileKey" TEXT,
  ADD COLUMN "pwdIdBackFileKey" TEXT,
  ADD COLUMN "pwdIdImagesRetainUntil" TIMESTAMP(3),
  ADD COLUMN "pwdIdImagesDeletedAt" TIMESTAMP(3);

ALTER TABLE "CheckInGuest"
  ADD COLUMN "pwdIdFrontFileKey" TEXT,
  ADD COLUMN "pwdIdBackFileKey" TEXT,
  ADD COLUMN "pwdIdImagesRetainUntil" TIMESTAMP(3),
  ADD COLUMN "pwdIdImagesDeletedAt" TIMESTAMP(3);
