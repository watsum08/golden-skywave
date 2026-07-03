-- Add a distinct full state for dorm rooms.
ALTER TYPE "RoomStatus" ADD VALUE 'FULL';

-- Add lifecycle states for check-ins.
CREATE TYPE "CheckInStatus" AS ENUM (
  'PENDING_PAYMENT',
  'CHECKED_IN',
  'CHECKED_OUT',
  'CANCELLED'
);

-- Add supported payment methods and payment-record states.
CREATE TYPE "PaymentMethod" AS ENUM (
  'CASH',
  'CREDIT_CARD',
  'GCASH'
);

CREATE TYPE "PaymentStatus" AS ENUM (
  'PAID',
  'VOIDED',
  'REFUNDED'
);

-- New check-ins start pending payment.
ALTER TABLE "CheckIn"
ADD COLUMN "status" "CheckInStatus" NOT NULL DEFAULT 'PENDING_PAYMENT',
ADD COLUMN "actualCheckOutAt" TIMESTAMP(3);

-- Existing test/legacy check-ins were created before the payment step existed.
-- Treat those existing stays as already checked in.
UPDATE "CheckIn"
SET "status" = 'CHECKED_IN';

-- Payment records are separate from stays so the POS can later support
-- receipts, voids, refunds, and reporting without overwriting check-in data.
CREATE TABLE "Payment" (
  "id" TEXT NOT NULL,
  "checkInId" TEXT NOT NULL,
  "amount" DECIMAL(10,2) NOT NULL,
  "method" "PaymentMethod" NOT NULL,
  "status" "PaymentStatus" NOT NULL DEFAULT 'PAID',
  "referenceNumber" TEXT,
  "receiptNumber" TEXT NOT NULL,
  "receivedById" TEXT NOT NULL,
  "paidAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "receiptEmailedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "Payment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Payment_receiptNumber_key"
ON "Payment"("receiptNumber");

CREATE INDEX "Payment_checkInId_paidAt_idx"
ON "Payment"("checkInId", "paidAt");

CREATE INDEX "CheckIn_roomId_status_idx"
ON "CheckIn"("roomId", "status");

ALTER TABLE "Payment"
ADD CONSTRAINT "Payment_checkInId_fkey"
FOREIGN KEY ("checkInId")
REFERENCES "CheckIn"("id")
ON DELETE RESTRICT
ON UPDATE CASCADE;

ALTER TABLE "Payment"
ADD CONSTRAINT "Payment_receivedById_fkey"
FOREIGN KEY ("receivedById")
REFERENCES "User"("id")
ON DELETE RESTRICT
ON UPDATE CASCADE;
