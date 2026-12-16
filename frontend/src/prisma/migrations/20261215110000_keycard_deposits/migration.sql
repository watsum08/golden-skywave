ALTER TYPE "PaymentMethod" ADD VALUE 'KEYCARD_DEPOSIT';

CREATE TABLE "KeycardDeposit" (
  "id" TEXT PRIMARY KEY,
  "checkInId" TEXT NOT NULL REFERENCES "CheckIn"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "guestEntryId" TEXT REFERENCES "CheckInGuest"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "amount" DECIMAL(10, 2) NOT NULL,
  "takenById" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "takenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "returnedById" TEXT REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "returnedAt" TIMESTAMP(3),
  "returnedAmount" DECIMAL(10, 2),
  CHECK (("guestEntryId" IS NULL AND "amount" = 1000) OR ("guestEntryId" IS NOT NULL AND "amount" = 500)),
  CHECK (
    ("returnedAt" IS NULL AND "returnedById" IS NULL AND "returnedAmount" IS NULL) OR
    ("returnedAt" IS NOT NULL AND "returnedAt" >= "takenAt" AND "returnedById" IS NOT NULL AND
      "returnedAmount" IS NOT NULL AND "returnedAmount" BETWEEN 0 AND "amount")
  )
);
CREATE INDEX "KeycardDeposit_checkInId_idx" ON "KeycardDeposit"("checkInId");
CREATE UNIQUE INDEX "KeycardDeposit_guestEntryId_key" ON "KeycardDeposit"("guestEntryId");
CREATE UNIQUE INDEX "KeycardDeposit_one_per_private_stay" ON "KeycardDeposit"("checkInId") WHERE "guestEntryId" IS NULL;

ALTER TABLE "Payment" ADD COLUMN "keycardDepositId" TEXT REFERENCES "KeycardDeposit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Payment" ADD CHECK (("method"::text = 'KEYCARD_DEPOSIT') = ("keycardDepositId" IS NOT NULL));
CREATE INDEX "Payment_keycardDepositId_idx" ON "Payment"("keycardDepositId");
