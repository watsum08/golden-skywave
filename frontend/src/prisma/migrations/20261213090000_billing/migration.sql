BEGIN;
ALTER TABLE "CheckInGuest"
  ADD COLUMN "pwdVerifiedAt" TIMESTAMP(3),
  ADD COLUMN "pwdIdNumber" TEXT,
  ADD COLUMN "pwdExpiresOn" DATE,
  ADD CONSTRAINT "valid_pwd_verification" CHECK (
    ("pwdVerifiedAt" IS NULL AND "pwdIdNumber" IS NULL AND "pwdExpiresOn" IS NULL) OR
    ("pwdVerifiedAt" IS NOT NULL AND "pwdIdNumber" IS NOT NULL AND "pwdExpiresOn" IS NOT NULL AND NOT "seniorDiscountEligible")
  );

CREATE TABLE "FolioLine" (
  "id" TEXT PRIMARY KEY,
  "checkInId" TEXT NOT NULL REFERENCES "CheckIn"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "postedById" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "postedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "paymentId" TEXT REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('LEGACY','ROOM','EXTENSION','PRODUCT','SERVICE')),
  "catalogCode" TEXT,
  "beneficiaryId" TEXT REFERENCES "CheckInGuest"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "description" TEXT NOT NULL,
  "startsOn" DATE,
  "endsOn" DATE,
  "quantity" INTEGER NOT NULL CHECK ("quantity" > 0),
  "unitPrice" DECIMAL(10,2) NOT NULL,
  "gross" DECIMAL(10,2) NOT NULL,
  "taxMode" TEXT NOT NULL CHECK ("taxMode" IN ('UNCONFIRMED','NON_VAT','INCLUSIVE','EXCLUSIVE')),
  "seniorDiscount" DECIMAL(10,2) NOT NULL,
  "pwdDiscount" DECIMAL(10,2) NOT NULL,
  "walkInDiscount" DECIMAL(10,2) NOT NULL,
  "vatRemoved" DECIMAL(10,2) NOT NULL,
  "vat" DECIMAL(10,2) NOT NULL,
  "exempt" DECIMAL(10,2) NOT NULL,
  "amount" DECIMAL(10,2) NOT NULL,
  CHECK (("kind" IN ('PRODUCT','SERVICE')) = ("catalogCode" IS NOT NULL)),
  CHECK ("kind" NOT IN ('ROOM','EXTENSION') OR ("startsOn" IS NOT NULL AND "endsOn" IS NOT NULL AND "endsOn" > "startsOn")),
  CHECK ("kind" = 'LEGACY' OR (
    LEAST("unitPrice","amount","seniorDiscount","pwdDiscount","walkInDiscount","vatRemoved","vat","exempt") >= 0
    AND "unitPrice" * "quantity" = "gross"
    AND "amount" = "gross" - "seniorDiscount" - "pwdDiscount" - "walkInDiscount" - "vatRemoved"
      + CASE WHEN "taxMode" = 'EXCLUSIVE' THEN "vat" ELSE 0 END
  ))
);
CREATE INDEX "FolioLine_checkInId_postedAt_idx" ON "FolioLine"("checkInId", "postedAt");
CREATE INDEX "FolioLine_paymentId_idx" ON "FolioLine"("paymentId");
CREATE UNIQUE INDEX "one_initial_room_charge" ON "FolioLine"("checkInId") WHERE "kind" IN ('ROOM','LEGACY');

-- Preserve the original amounts. Never infer a historical tax split or recalculate an old receipt.
INSERT INTO "FolioLine" ("id","checkInId","postedById","postedAt","paymentId","kind","description","startsOn","endsOn",
  "quantity","unitPrice","gross","taxMode","seniorDiscount","pwdDiscount","walkInDiscount","vatRemoved","vat","exempt","amount")
SELECT 'legacy-' || c.id, c.id, c."createdById", c."createdAt",
  (SELECT p.id FROM "Payment" p WHERE p."checkInId" = c.id AND p.status = 'PAID' AND p.amount = c."finalAmount"
   ORDER BY p."paidAt", p.id LIMIT 1),
  'LEGACY', 'Original stay', c."checkInDate"::date, c."checkOutDate"::date, 1, c."subtotalAmount", c."subtotalAmount",
  'UNCONFIRMED', c."seniorDiscountAmount", 0, 0, 0, 0, 0, c."finalAmount"
FROM "CheckIn" c;
COMMIT;
