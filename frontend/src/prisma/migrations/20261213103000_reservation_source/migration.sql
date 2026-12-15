CREATE TYPE "ReservationSource" AS ENUM ('DIRECT', 'BOOKING_COM', 'AGODA');

ALTER TABLE "Reservation"
  ADD COLUMN "source" "ReservationSource",
  ADD COLUMN "externalReference" VARCHAR(128),
  ADD CONSTRAINT "reservation_source_reference_check" CHECK (
    CASE WHEN "source" IN ('BOOKING_COM', 'AGODA')
      THEN "externalReference" IS NOT NULL AND length(btrim("externalReference")) > 0
      ELSE "externalReference" IS NULL
    END
  );
