BEGIN;
ALTER TYPE "UserLevel" ADD VALUE 'MANAGER';
ALTER TYPE "UserLevel" ADD VALUE 'HOUSEKEEPING';

-- No legacy credential grants access. Provision the first admin at the local console.
ALTER TABLE "User"
  ADD COLUMN "active" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "mustChangePassword" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "failedLogins" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "lockedUntil" TIMESTAMP(3);
CREATE UNIQUE INDEX "User_normalized_email" ON "User" (lower(btrim("email")));

CREATE TABLE "StaffSession" (
  "tokenHash" TEXT PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "lastActive" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "StaffSession_userId_idx" ON "StaffSession"("userId");
CREATE INDEX "StaffSession_expiresAt_idx" ON "StaffSession"("expiresAt");

CREATE TABLE "StaffEvent" (
  "id" TEXT PRIMARY KEY,
  "actorId" TEXT REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "action" TEXT NOT NULL,
  "target" TEXT,
  "reason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "StaffEvent_createdAt_idx" ON "StaffEvent"("createdAt");
CREATE INDEX "StaffEvent_actorId_createdAt_idx" ON "StaffEvent"("actorId","createdAt");
ALTER TABLE "IdUploadSession" ADD COLUMN "ownerId" TEXT REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
COMMIT;
