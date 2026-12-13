BEGIN;
CREATE TABLE "LockerDeposit" (
  "id" TEXT PRIMARY KEY,
  "checkInId" TEXT NOT NULL REFERENCES "CheckIn"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "guestEntryId" TEXT NOT NULL REFERENCES "CheckInGuest"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "lockNumber" TEXT NOT NULL CHECK ("lockNumber" ~ '^[A-Z0-9-]{1,32}$'),
  "amount" DECIMAL(10,2) NOT NULL DEFAULT 100 CHECK ("amount" = 100),
  "status" TEXT NOT NULL DEFAULT 'HELD',
  "takenById" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "takenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "closedById" TEXT REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "closedAt" TIMESTAMP(3),
  "reason" TEXT,
  CHECK (
    ("status" = 'HELD' AND "closedAt" IS NULL AND "closedById" IS NULL AND "reason" IS NULL)
    OR ("closedById" IS NOT NULL AND "closedAt" IS NOT NULL AND "closedAt" >= "takenAt"
      AND (("status" = 'RETURNED' AND "reason" IS NULL) OR
           ("status" = 'LOST' AND "reason" IS NOT NULL AND length(trim("reason")) BETWEEN 1 AND 250)))
  )
);
CREATE INDEX "LockerDeposit_checkInId_status_idx" ON "LockerDeposit"("checkInId", "status");
CREATE UNIQUE INDEX "one_open_deposit_per_lock" ON "LockerDeposit"("lockNumber") WHERE "status" = 'HELD';
COMMIT;
