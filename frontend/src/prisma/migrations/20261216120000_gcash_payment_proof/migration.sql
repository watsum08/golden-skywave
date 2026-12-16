BEGIN;

CREATE TABLE "GcashPaymentProof" (
  "id" UUID PRIMARY KEY,
  "checkInId" TEXT NOT NULL REFERENCES "CheckIn"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "createdById" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "paymentId" TEXT REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "image" BYTEA,
  "uploadedAt" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3) NOT NULL,
  CHECK (("image" IS NULL) = ("uploadedAt" IS NULL)),
  CHECK ("paymentId" IS NULL OR "image" IS NOT NULL),
  CHECK ("image" IS NULL OR octet_length("image") BETWEEN 1 AND 716800)
);

CREATE UNIQUE INDEX "GcashPaymentProof_paymentId_key" ON "GcashPaymentProof"("paymentId");
CREATE INDEX "GcashPaymentProof_expiresAt_idx" ON "GcashPaymentProof"("expiresAt");

COMMIT;
