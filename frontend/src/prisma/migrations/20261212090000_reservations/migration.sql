BEGIN;

CREATE TYPE "ReservationStatus" AS ENUM ('CONFIRMED', 'CONVERTED', 'CANCELLED', 'NO_SHOW');

CREATE TABLE "Reservation" (
  "id" TEXT PRIMARY KEY,
  "confirmationCode" TEXT NOT NULL UNIQUE,
  "requestId" UUID NOT NULL UNIQUE,
  "requestHash" TEXT NOT NULL,
  "status" "ReservationStatus" NOT NULL DEFAULT 'CONFIRMED',
  "version" INTEGER NOT NULL DEFAULT 1,
  "roomId" TEXT NOT NULL REFERENCES "Room"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "arrival" DATE NOT NULL,
  "departure" DATE NOT NULL,
  "guestCount" INTEGER NOT NULL CHECK ("guestCount" > 0),
  "leadFirstName" TEXT NOT NULL,
  "leadLastName" TEXT NOT NULL,
  "phone" TEXT,
  "email" TEXT,
  "nightlyRate" DECIMAL(10,2) NOT NULL CHECK ("nightlyRate" >= 0),
  "createdById" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CHECK ("departure" > "arrival"),
  CHECK (COALESCE(btrim("email"), '') <> '' OR COALESCE(btrim("phone"), '') <> '')
);

CREATE INDEX "Reservation_roomId_status_arrival_departure_idx" ON "Reservation" ("roomId", "status", "arrival", "departure");
CREATE INDEX "Reservation_status_arrival_idx" ON "Reservation" ("status", "arrival");
CREATE INDEX "Reservation_leadLastName_leadFirstName_idx" ON "Reservation" ("leadLastName", "leadFirstName");

CREATE TABLE "ReservationEvent" (
  "id" TEXT PRIMARY KEY,
  "reservationId" TEXT NOT NULL REFERENCES "Reservation"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "actorId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "version" INTEGER NOT NULL,
  "status" "ReservationStatus" NOT NULL,
  "reason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("reservationId", "version")
);

ALTER TABLE "CheckIn" ADD COLUMN "reservationId" TEXT REFERENCES "Reservation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "CheckIn_reservationId_idx" ON "CheckIn" ("reservationId");
CREATE UNIQUE INDEX "CheckIn_one_conversion" ON "CheckIn" ("reservationId")
  WHERE "reservationId" IS NOT NULL AND "status" <> 'CANCELLED';

COMMIT;
