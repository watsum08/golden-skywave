BEGIN;

CREATE TABLE "SignedCheckInForm" (
  "id" UUID PRIMARY KEY,
  "checkInId" TEXT NOT NULL REFERENCES "CheckIn"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "createdById" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "image" BYTEA,
  "uploadedAt" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3) NOT NULL,
  CHECK (("image" IS NULL) = ("uploadedAt" IS NULL)),
  CHECK ("image" IS NULL OR octet_length("image") BETWEEN 1 AND 1572864)
);

CREATE INDEX "SignedCheckInForm_checkInId_uploadedAt_idx" ON "SignedCheckInForm"("checkInId", "uploadedAt");
CREATE INDEX "SignedCheckInForm_expiresAt_idx" ON "SignedCheckInForm"("expiresAt");

COMMIT;
