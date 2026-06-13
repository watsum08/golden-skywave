-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "public"."IdType" AS ENUM ('PASSPORT', 'DRIVER_LICENSE', 'NATIONAL_ID', 'UMID', 'PHILHEALTH', 'SENIOR_CITIZEN_CARD', 'OTHER');

-- CreateEnum
CREATE TYPE "public"."RoomStatus" AS ENUM ('AVAILABLE', 'OCCUPIED', 'CLEANING', 'MAINTENANCE', 'OUT_OF_ORDER');

-- CreateEnum
CREATE TYPE "public"."RoomType" AS ENUM ('STANDARD', 'DELUXE', 'DORM', 'OTHER');

-- CreateEnum
CREATE TYPE "public"."UserLevel" AS ENUM ('VIEWER', 'RECEPTIONIST', 'ADMIN');

-- CreateTable
CREATE TABLE "public"."CheckIn" (
    "id" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "roomRatePerNight" DECIMAL(10,2) NOT NULL,
    "checkInDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "checkOutDate" TIMESTAMP(3),
    "adults" INTEGER NOT NULL DEFAULT 1,
    "children" INTEGER NOT NULL DEFAULT 0,
    "totalGuests" INTEGER NOT NULL DEFAULT 1,
    "seniorGuestCount" INTEGER NOT NULL DEFAULT 0,
    "seniorDiscountRate" DECIMAL(5,4) NOT NULL DEFAULT 0.20,
    "seniorDiscountAmount" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "subtotalAmount" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "finalAmount" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "notes" TEXT,
    "createdById" TEXT NOT NULL,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CheckIn_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."CheckInGuest" (
    "id" TEXT NOT NULL,
    "checkInId" TEXT NOT NULL,
    "guestId" TEXT NOT NULL,
    "isPrimaryGuest" BOOLEAN NOT NULL DEFAULT false,
    "seniorDiscountEligible" BOOLEAN NOT NULL DEFAULT false,
    "seniorCitizenIdNumber" TEXT,
    "seniorCitizenIdImagePath" TEXT,
    "seniorCitizenVerifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "idBackFileKey" TEXT,
    "idBackUrl" TEXT,
    "idFrontFileKey" TEXT,
    "idFrontUrl" TEXT,

    CONSTRAINT "CheckInGuest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."Guest" (
    "id" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "middleName" TEXT,
    "lastName" TEXT NOT NULL,
    "phoneNumber" TEXT,
    "email" TEXT,
    "nationality" TEXT,
    "dateOfBirth" TIMESTAMP(3),
    "addressLine" TEXT,
    "city" TEXT,
    "province" TEXT,
    "country" TEXT,
    "primaryIdType" "public"."IdType",
    "primaryIdNumber" TEXT,
    "primaryIdImagePath" TEXT,
    "isSeniorCitizen" BOOLEAN NOT NULL DEFAULT false,
    "seniorCitizenIdNumber" TEXT,
    "seniorCitizenIdImagePath" TEXT,
    "seniorCitizenVerifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Guest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."IdUploadSession" (
    "id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "idFrontFileKey" TEXT,
    "idBackFileKey" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IdUploadSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."Room" (
    "id" TEXT NOT NULL,
    "roomNumber" TEXT NOT NULL,
    "name" TEXT,
    "type" "public"."RoomType" NOT NULL DEFAULT 'STANDARD',
    "floor" INTEGER,
    "capacityAdults" INTEGER NOT NULL DEFAULT 2,
    "capacityChildren" INTEGER NOT NULL DEFAULT 0,
    "baseRatePerNight" DECIMAL(10,2) NOT NULL,
    "status" "public"."RoomStatus" NOT NULL DEFAULT 'AVAILABLE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Room_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."User" (
    "id" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password" TEXT NOT NULL,
    "level" "public"."UserLevel" NOT NULL DEFAULT 'VIEWER',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CheckInGuest_checkInId_guestId_key" ON "public"."CheckInGuest"("checkInId" ASC, "guestId" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "IdUploadSession_token_key" ON "public"."IdUploadSession"("token" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "Room_roomNumber_key" ON "public"."Room"("roomNumber" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "public"."User"("email" ASC);

-- AddForeignKey
ALTER TABLE "public"."CheckIn" ADD CONSTRAINT "CheckIn_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "public"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."CheckIn" ADD CONSTRAINT "CheckIn_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "public"."Room"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."CheckIn" ADD CONSTRAINT "CheckIn_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "public"."User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."CheckInGuest" ADD CONSTRAINT "CheckInGuest_checkInId_fkey" FOREIGN KEY ("checkInId") REFERENCES "public"."CheckIn"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."CheckInGuest" ADD CONSTRAINT "CheckInGuest_guestId_fkey" FOREIGN KEY ("guestId") REFERENCES "public"."Guest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
