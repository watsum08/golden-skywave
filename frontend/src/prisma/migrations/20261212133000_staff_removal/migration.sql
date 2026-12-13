BEGIN;

-- Keep the employee's name and primary key for historical transactions.
ALTER TABLE "User"
  ADD COLUMN "removedAt" TIMESTAMP(3),
  ALTER COLUMN "email" DROP NOT NULL,
  ALTER COLUMN "password" DROP NOT NULL,
  ADD CONSTRAINT "User_removal_credentials" CHECK (
    ("removedAt" IS NULL AND "email" IS NOT NULL AND "password" IS NOT NULL)
    OR
    ("removedAt" IS NOT NULL AND NOT "active" AND "level" <> 'ADMIN'
      AND "email" IS NULL AND "password" IS NULL)
  );

-- Also covers concurrent first-time setup attempts. Never demote existing admins.
CREATE UNIQUE INDEX "User_one_active_admin" ON "User" ("level")
  WHERE "level" = 'ADMIN' AND "active";

COMMIT;
