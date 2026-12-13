BEGIN;
ALTER TABLE "CheckInGuest" ADD COLUMN "bedNumber" INTEGER CHECK ("bedNumber" > 0);
CREATE TYPE "CleaningStage" AS ENUM ('NEEDED', 'CLEANING', 'INSPECTION', 'READY');
CREATE TABLE "CleaningTask" (
  "id" TEXT PRIMARY KEY,
  "roomId" TEXT NOT NULL REFERENCES "Room"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "bedNumber" INTEGER NOT NULL DEFAULT 0 CHECK ("bedNumber" >= 0),
  "checkInId" TEXT REFERENCES "CheckIn"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "stage" "CleaningStage" NOT NULL DEFAULT 'NEEDED',
  "assigneeId" TEXT REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "version" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "startedAt" TIMESTAMP(3),
  "finishedAt" TIMESTAMP(3),
  "readyAt" TIMESTAMP(3)
);
CREATE INDEX "CleaningTask_roomId_stage_idx" ON "CleaningTask"("roomId","stage");
CREATE INDEX "CleaningTask_checkInId_idx" ON "CleaningTask"("checkInId");
CREATE UNIQUE INDEX "CleaningTask_open_unit" ON "CleaningTask"("roomId","bedNumber") WHERE "stage" <> 'READY';

CREATE TABLE "MaintenanceReport" (
  "id" TEXT PRIMARY KEY,
  "roomId" TEXT NOT NULL REFERENCES "Room"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "reporterId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "note" TEXT NOT NULL,
  "photo" BYTEA,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resolvedAt" TIMESTAMP(3),
  "blocksRoom" BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX "MaintenanceReport_roomId_resolvedAt_idx" ON "MaintenanceReport"("roomId","resolvedAt");
CREATE UNIQUE INDEX "MaintenanceReport_room_block" ON "MaintenanceReport"("roomId") WHERE "blocksRoom" AND "resolvedAt" IS NULL;
COMMIT;
