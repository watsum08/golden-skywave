CREATE TYPE "CashierMovementKind" AS ENUM (
  'PAYMENT', 'REFUND', 'VOID', 'DEPOSIT_TAKEN', 'DEPOSIT_RETURNED', 'DEPOSIT_FORFEITED'
);

CREATE TABLE "CashierShift" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "openingCash" DECIMAL(10,2) NOT NULL CHECK ("openingCash" >= 0),
  "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "openedById" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "version" INTEGER NOT NULL DEFAULT 0 CHECK ("version" >= 0),
  "closedAt" TIMESTAMP(3),
  "closedById" TEXT REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "expectedCash" DECIMAL(14,2),
  "countedCash" DECIMAL(10,2) CHECK ("countedCash" >= 0),
  "variance" DECIMAL(14,2),
  "varianceReason" VARCHAR(250),
  CONSTRAINT "CashierShift_close_check" CHECK (
    ("closedAt" IS NULL AND "closedById" IS NULL AND "expectedCash" IS NULL AND
      "countedCash" IS NULL AND "variance" IS NULL AND "varianceReason" IS NULL)
    OR ("closedAt" IS NOT NULL AND "closedAt" >= "openedAt" AND "closedById" IS NOT NULL AND
      "expectedCash" IS NOT NULL AND "countedCash" IS NOT NULL AND "variance" IS NOT NULL AND
      "variance" = "countedCash" - "expectedCash" AND
      ("variance" = 0 OR ("varianceReason" IS NOT NULL AND length(btrim("varianceReason")) > 0)))
  )
);
CREATE UNIQUE INDEX "CashierShift_single_open" ON "CashierShift" ((1)) WHERE "closedAt" IS NULL;
CREATE INDEX "CashierShift_openedAt_idx" ON "CashierShift"("openedAt");

CREATE TABLE "CashierMovement" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "shiftId" TEXT NOT NULL REFERENCES "CashierShift"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "actorId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "kind" "CashierMovementKind" NOT NULL,
  "method" "PaymentMethod" NOT NULL,
  "amount" DECIMAL(10,2) NOT NULL CHECK ("amount" > 0),
  "sourceId" TEXT NOT NULL,
  "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK ("kind" NOT IN ('DEPOSIT_TAKEN', 'DEPOSIT_RETURNED', 'DEPOSIT_FORFEITED') OR "method" = 'CASH')
);
CREATE UNIQUE INDEX "CashierMovement_kind_sourceId_key" ON "CashierMovement"("kind","sourceId");
CREATE INDEX "CashierMovement_shiftId_recordedAt_idx" ON "CashierMovement"("shiftId","recordedAt");
