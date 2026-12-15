CREATE TABLE "PaymentCorrection" (
  "paymentId" TEXT PRIMARY KEY REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "correctedById" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "kind" "PaymentStatus" NOT NULL CHECK ("kind" IN ('VOIDED', 'REFUNDED')),
  "reason" VARCHAR(250) NOT NULL CHECK (length(btrim("reason")) > 0),
  "refundReference" VARCHAR(128),
  "originalLineIds" TEXT[] NOT NULL CHECK (cardinality("originalLineIds") > 0),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "PaymentCorrection_createdAt_idx" ON "PaymentCorrection"("createdAt");
