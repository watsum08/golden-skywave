"use server";

import { IdType, Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { prisma } from "@/lib/prisma";

type CreateCheckInState = {
  error: string | null;
};

type CompleteUploadSession = {
  token: string;
  idFrontFileKey: string;
  idBackFileKey: string;
};

class CheckInActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CheckInActionError";
  }
}

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

function getRequiredString(formData: FormData, fieldName: string): string {
  const value = formData.get(fieldName);

  if (typeof value !== "string" || !value.trim()) {
    throw new CheckInActionError(`${fieldName} is required.`);
  }

  return value.trim();
}

function getOptionalString(
  formData: FormData,
  fieldName: string,
): string | null {
  const value = formData.get(fieldName);

  if (typeof value !== "string") {
    return null;
  }

  const trimmedValue = value.trim();

  return trimmedValue || null;
}

function parseDateOnly(value: string, label: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new CheckInActionError(`${label} is invalid.`);
  }

  const date = new Date(`${value}T00:00:00.000Z`);

  if (
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw new CheckInActionError(`${label} is invalid.`);
  }

  return date;
}

function parsePositiveInteger(value: string, label: string): number {
  const parsedValue = Number(value);

  if (!Number.isInteger(parsedValue) || parsedValue < 1) {
    throw new CheckInActionError(`${label} must be at least 1.`);
  }

  return parsedValue;
}

function parseIdType(value: string): IdType {
  const validIdTypes = Object.values(IdType) as string[];

  if (!validIdTypes.includes(value)) {
    throw new CheckInActionError("Please select a valid ID type.");
  }

  return value as IdType;
}

function getRetentionMonths(): number {
  const configuredValue = process.env.ID_IMAGE_RETENTION_MONTHS ?? "12";
  const retentionMonths = Number(configuredValue);

  if (
    !Number.isInteger(retentionMonths) ||
    retentionMonths < 1 ||
    retentionMonths > 120
  ) {
    throw new CheckInActionError(
      "ID_IMAGE_RETENTION_MONTHS must be an integer between 1 and 120.",
    );
  }

  return retentionMonths;
}

function addMonths(date: Date, months: number): Date {
  const result = new Date(date);
  result.setUTCMonth(result.getUTCMonth() + months);

  return result;
}

function laterDate(firstDate: Date | null, secondDate: Date): Date {
  if (!firstDate) {
    return secondDate;
  }

  return firstDate > secondDate ? firstDate : secondDate;
}

async function getDevelopmentUserId(): Promise<string> {
  const email = process.env.PMS_DEV_USER_EMAIL?.trim();

  if (!email) {
    throw new CheckInActionError(
      "PMS_DEV_USER_EMAIL is missing from .env.local.",
    );
  }

  const user = await prisma.user.findUnique({
    where: {
      email,
    },
    select: {
      id: true,
    },
  });

  if (!user) {
    throw new CheckInActionError(
      `No User exists with the email ${email}. Create the temporary development user in Prisma Studio.`,
    );
  }

  return user.id;
}

async function getCompleteUploadSession(
  transaction: Prisma.TransactionClient,
  token: string,
  label: string,
): Promise<CompleteUploadSession> {
  const session = await transaction.idUploadSession.findUnique({
    where: {
      token,
    },
    select: {
      token: true,
      idFrontFileKey: true,
      idBackFileKey: true,
      expiresAt: true,
    },
  });

  if (!session) {
    throw new CheckInActionError(`${label} upload session was not found.`);
  }

  if (session.expiresAt < new Date()) {
    throw new CheckInActionError(
      `${label} upload session has expired. Generate a new QR code.`,
    );
  }

  if (!session.idFrontFileKey || !session.idBackFileKey) {
    throw new CheckInActionError(
      `Upload both the front and back of the ${label}.`,
    );
  }

  return {
    token: session.token,
    idFrontFileKey: session.idFrontFileKey,
    idBackFileKey: session.idBackFileKey,
  };
}

export async function createCheckInAction(
  _previousState: CreateCheckInState,
  formData: FormData,
): Promise<CreateCheckInState> {
  let createdCheckInId = "";

  try {
    const firstName = getRequiredString(formData, "firstName");
    const lastName = getRequiredString(formData, "lastName");
    const phoneNumber = getRequiredString(formData, "phone");
    const nationality = getRequiredString(formData, "nationality");

    const email = getOptionalString(formData, "email")?.toLowerCase() ?? null;

    const primaryIdType = parseIdType(getRequiredString(formData, "idType"));

    const primaryIdNumber = getRequiredString(
      formData,
      "idNumber",
    ).toUpperCase();

    const roomId = getRequiredString(formData, "roomId");

    const checkInDate = parseDateOnly(
      getRequiredString(formData, "checkInDate"),
      "Check-in date",
    );

    const expectedCheckOutDate = parseDateOnly(
      getRequiredString(formData, "expectedCheckOutDate"),
      "Expected check-out date",
    );

    if (expectedCheckOutDate <= checkInDate) {
      throw new CheckInActionError(
        "Expected check-out date must be after the check-in date.",
      );
    }

    const guestCount = parsePositiveInteger(
      getRequiredString(formData, "guestCount"),
      "Number of guests",
    );

    const isSeniorCitizen = formData.get("isSeniorCitizen") === "on";

    const seniorCitizenIdNumber = isSeniorCitizen
      ? getRequiredString(formData, "seniorCitizenIdNumber").toUpperCase()
      : null;

    const guestUploadSessionToken = getRequiredString(
      formData,
      "guestUploadSessionToken",
    );

    const seniorUploadSessionToken = isSeniorCitizen
      ? getRequiredString(formData, "seniorUploadSessionToken")
      : null;

    if (
      seniorUploadSessionToken &&
      seniorUploadSessionToken === guestUploadSessionToken
    ) {
      throw new CheckInActionError(
        "The guest ID and Senior Citizen ID must use separate upload sessions.",
      );
    }

    const actorUserId = await getDevelopmentUserId();
    const retentionMonths = getRetentionMonths();

    const totalNights = Math.ceil(
      (expectedCheckOutDate.getTime() - checkInDate.getTime()) /
        MILLISECONDS_PER_DAY,
    );

    const verifiedAt = new Date();
    const idImagesRetainUntil = addMonths(
      expectedCheckOutDate,
      retentionMonths,
    );

    createdCheckInId = await prisma.$transaction(
      async (transaction) => {
        const room = await transaction.room.findUnique({
          where: {
            id: roomId,
          },
          select: {
            id: true,
            status: true,
            baseRatePerNight: true,
            capacityAdults: true,
            capacityChildren: true,
          },
        });

        if (!room) {
          throw new CheckInActionError("The selected room was not found.");
        }

        if (room.status !== "AVAILABLE") {
          throw new CheckInActionError(
            "The selected room is no longer available.",
          );
        }

        const totalRoomCapacity = room.capacityAdults + room.capacityChildren;

        if (guestCount > totalRoomCapacity) {
          throw new CheckInActionError(
            `This room has a maximum capacity of ${totalRoomCapacity} guests.`,
          );
        }

        const guestIdUploadSession = await getCompleteUploadSession(
          transaction,
          guestUploadSessionToken,
          "guest ID",
        );

        const seniorIdUploadSession =
          isSeniorCitizen && seniorUploadSessionToken
            ? await getCompleteUploadSession(
                transaction,
                seniorUploadSessionToken,
                "Senior Citizen ID",
              )
            : null;

        /*
         * Atomically claim the room.
         *
         * Even if two receptionists loaded the room while it was available,
         * only one update can change it from AVAILABLE to OCCUPIED.
         */
        const roomClaimResult = await transaction.room.updateMany({
          where: {
            id: roomId,
            status: "AVAILABLE",
          },
          data: {
            status: "OCCUPIED",
          },
        });

        if (roomClaimResult.count !== 1) {
          throw new CheckInActionError(
            "The selected room was taken by another check-in.",
          );
        }

        const existingGuest = await transaction.guest.findFirst({
          where: {
            primaryIdType,
            primaryIdNumber,
          },
          orderBy: {
            createdAt: "asc",
          },
          select: {
            id: true,
            idImagesRetainUntil: true,
          },
        });

        const guestRetentionDate = laterDate(
          existingGuest?.idImagesRetainUntil ?? null,
          idImagesRetainUntil,
        );

        let guestId: string;

        if (existingGuest) {
          const guestUpdateData: Prisma.GuestUpdateInput = {
            firstName,
            lastName,
            phoneNumber,
            email,
            nationality,

            primaryIdType,
            primaryIdNumber,
            primaryIdFrontFileKey: guestIdUploadSession.idFrontFileKey,
            primaryIdBackFileKey: guestIdUploadSession.idBackFileKey,

            idImagesRetainUntil: guestRetentionDate,
            idImagesDeletedAt: null,

            ...(isSeniorCitizen && seniorIdUploadSession
              ? {
                  isSeniorCitizen: true,
                  seniorCitizenIdNumber,
                  seniorCitizenIdFrontFileKey:
                    seniorIdUploadSession.idFrontFileKey,
                  seniorCitizenIdBackFileKey:
                    seniorIdUploadSession.idBackFileKey,
                  seniorCitizenVerifiedAt: verifiedAt,
                }
              : {}),
          };

          const updatedGuest = await transaction.guest.update({
            where: {
              id: existingGuest.id,
            },
            data: guestUpdateData,
            select: {
              id: true,
            },
          });

          guestId = updatedGuest.id;
        } else {
          const createdGuest = await transaction.guest.create({
            data: {
              firstName,
              lastName,
              phoneNumber,
              email,
              nationality,

              primaryIdType,
              primaryIdNumber,
              primaryIdFrontFileKey: guestIdUploadSession.idFrontFileKey,
              primaryIdBackFileKey: guestIdUploadSession.idBackFileKey,

              isSeniorCitizen,
              seniorCitizenIdNumber,
              seniorCitizenIdFrontFileKey:
                seniorIdUploadSession?.idFrontFileKey ?? null,
              seniorCitizenIdBackFileKey:
                seniorIdUploadSession?.idBackFileKey ?? null,
              seniorCitizenVerifiedAt: isSeniorCitizen ? verifiedAt : null,

              idImagesRetainUntil,
              idImagesDeletedAt: null,
            },
            select: {
              id: true,
            },
          });

          guestId = createdGuest.id;
        }

        const roomRatePerNight = room.baseRatePerNight;

        const subtotalAmount = roomRatePerNight
          .mul(totalNights)
          .toDecimalPlaces(2);

        const seniorDiscountRate = new Prisma.Decimal("0.20");

        /*
         * Existing Golden Sky Wave business rule:
         *
         * Room subtotal × 20% × eligible senior guests / total guests.
         *
         * The current form registers only the main guest, so the eligible
         * senior count is currently either 0 or 1.
         */
        const seniorDiscountAmount = isSeniorCitizen
          ? subtotalAmount
              .mul(seniorDiscountRate)
              .div(guestCount)
              .toDecimalPlaces(2)
          : new Prisma.Decimal(0);

        const finalAmount = subtotalAmount
          .minus(seniorDiscountAmount)
          .toDecimalPlaces(2);

        const checkIn = await transaction.checkIn.create({
          data: {
            roomId,
            roomRatePerNight,

            checkInDate,

            /*
             * Your current schema calls this checkOutDate.
             * For now it stores the expected checkout date entered by
             * reception.
             */
            checkOutDate: expectedCheckOutDate,

            adults: guestCount,
            children: 0,

            totalGuests: guestCount,
            seniorGuestCount: isSeniorCitizen ? 1 : 0,

            seniorDiscountRate,
            seniorDiscountAmount,

            subtotalAmount,
            finalAmount,

            createdById: actorUserId,

            guests: {
              create: {
                guestId,
                isPrimaryGuest: true,

                primaryIdType,
                primaryIdNumber,
                primaryIdFrontFileKey: guestIdUploadSession.idFrontFileKey,
                primaryIdBackFileKey: guestIdUploadSession.idBackFileKey,

                seniorDiscountEligible: isSeniorCitizen,
                seniorCitizenIdNumber,
                seniorCitizenIdFrontFileKey:
                  seniorIdUploadSession?.idFrontFileKey ?? null,
                seniorCitizenIdBackFileKey:
                  seniorIdUploadSession?.idBackFileKey ?? null,
                seniorCitizenVerifiedAt: isSeniorCitizen ? verifiedAt : null,

                idImagesRetainUntil,
                idImagesDeletedAt: null,
              },
            },
          },
          select: {
            id: true,
          },
        });

        const consumedTokens = [
          guestIdUploadSession.token,
          ...(seniorIdUploadSession ? [seniorIdUploadSession.token] : []),
        ];

        await transaction.idUploadSession.deleteMany({
          where: {
            token: {
              in: consumedTokens,
            },
          },
        });

        return checkIn.id;
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        maxWait: 5_000,
        timeout: 10_000,
      },
    );
  } catch (error: unknown) {
    if (error instanceof CheckInActionError) {
      return {
        error: error.message,
      };
    }

    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2034"
    ) {
      return {
        error:
          "Another database operation conflicted with this check-in. Please submit it again.",
      };
    }

    console.error("Failed to create check-in:", error);

    return {
      error:
        "The check-in could not be created because of an unexpected server error.",
    };
  }

  revalidatePath("/rooms");
  revalidatePath("/check-ins");

  redirect(`/rooms?checkInCreated=${encodeURIComponent(createdCheckInId)}`);
}
