CREATE TABLE "AiosellSandboxReservation" (
    "hotelCode" VARCHAR(160) NOT NULL,
    "channel" VARCHAR(160) NOT NULL,
    "bookingId" VARCHAR(160) NOT NULL,
    "action" VARCHAR(6) NOT NULL,
    "snapshot" JSONB,
    "fingerprint" VARCHAR(64),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AiosellSandboxReservation_pkey" PRIMARY KEY ("hotelCode", "channel", "bookingId"),
    CONSTRAINT "AiosellSandboxReservation_hotel_check" CHECK ("hotelCode" = 'sandbox-pms'),
    CONSTRAINT "AiosellSandboxReservation_state_check" CHECK (
        ("action" IN ('book', 'modify') AND "snapshot" IS NOT NULL AND "fingerprint" IS NOT NULL)
        OR ("action" = 'cancel' AND "snapshot" IS NULL AND "fingerprint" IS NULL)
    )
);
