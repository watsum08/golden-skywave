CREATE TABLE "StaffNote" (
  "id" UUID NOT NULL PRIMARY KEY,
  "body" VARCHAR(1500) NOT NULL CHECK (length(btrim("body")) > 0),
  "authorId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "checkInId" TEXT REFERENCES "CheckIn"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "guestId" TEXT REFERENCES "Guest"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "roomId" TEXT REFERENCES "Room"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "StaffNote_one_target" CHECK (num_nonnulls("checkInId", "guestId", "roomId") = 1)
);
CREATE INDEX "StaffNote_checkInId_createdAt_id_idx" ON "StaffNote"("checkInId", "createdAt", "id");
CREATE INDEX "StaffNote_guestId_createdAt_id_idx" ON "StaffNote"("guestId", "createdAt", "id");
CREATE INDEX "StaffNote_roomId_createdAt_id_idx" ON "StaffNote"("roomId", "createdAt", "id");
