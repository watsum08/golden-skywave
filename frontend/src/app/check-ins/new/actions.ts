"use server";

import {
  CheckInStatus,
  IdType,
  Prisma,
  RoomStatus,
  RoomType,
} from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { prisma } from "@/lib/prisma";

export type CreateCheckInState = {
  error: string | null;
};

type CompleteUploadSession = {
  token: string;
  idFrontFileKey: string;
  idBackFileKey: string;
};

type ParsedGuest = {
  firstName: string;
  lastName: string;
  phoneNumber: string | null;
  email: string | null;
  nationality: string;
  primaryIdType: IdType;
  primaryIdNumber: string;
  primaryUploadSessionToken: string;
  isSeniorCitizen: boolean;
  seniorCitizenIdNumber: string | null;
  seniorUploadSessionToken: string | null;
};

class CheckInActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CheckInActionError";
  }
}

const ACTIVE_CHECK_IN_STATUSES: CheckInStatus[] = [
  CheckInStatus.PENDING_PAYMENT,
  CheckInStatus.CHECKED_IN,
];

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

  return value.trim() || null;
}

function parsePositiveInteger(value: string, label: string): number {
  const parsedValue = Number(value);

  if (!Number.isInteger(parsedValue) || parsedValue < 1) {
    throw new CheckInActionError(`${label} must be at least 1.`);
  }

  return parsedValue;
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

function parseIdType(value: string): IdType {
  const validIdTypes = Object.values(IdType) as string[];

  if (!validIdTypes.includes(value)) {
    throw new CheckInActionError("Please select a valid ID type.");
  }

  return value as IdType;
}

function parseGuests(formData: FormData, guestCount: number): ParsedGuest[] {
  const guests: ParsedGuest[] = [];

  for (let index = 0; index < guestCount; index += 1) {
    const prefix = `guests.${index}`;
    const label = index === 0 ? "Primary guest" : `Guest ${index + 1}`;

    const isSeniorCitizen =
      formData.get(`${prefix}.isSeniorCitizen`) === "on";

    guests.push({
      firstName: getRequiredString(
        formData,
        `${prefix}.firstName`,
      ),
      lastName: getRequiredString(
        formData,
        `${prefix}.lastName`,
      ),
      phoneNumber:
        index === 0
          ? getRequiredString(formData, `${prefix}.phone`)
          : null,
      email:
        index === 0
          ? getOptionalString(
              formData,
              `${prefix}.email`,
            )?.toLowerCase() ?? null
          : null,
      nationality: getRequiredString(
        formData,
        `${prefix}.nationality`,
      ),
      primaryIdType: parseIdType(
        getRequiredString(
          formData,
          `${prefix}.primaryIdType`,
        ),
      ),
      primaryIdNumber: getRequiredString(
        formData,
        `${prefix}.primaryIdNumber`,
      ).toUpperCase(),
      primaryUploadSessionToken: getRequiredString(
        formData,
        `${prefix}.primaryUploadSessionToken`,
      ),
      isSeniorCitizen,
      seniorCitizenIdNumber: isSeniorCitizen
        ? getRequiredString(
            formData,
            `${prefix}.seniorCitizenIdNumber`,
          ).toUpperCase()
        : null,
      seniorUploadSessionToken: isSeniorCitizen
        ? getRequiredString(
            formData,
            `${prefix}.seniorUploadSessionToken`,
          )
        : null,
    });

    if (
      guests[index].seniorUploadSessionToken ===
      guests[index].primaryUploadSessionToken
    ) {
      throw new CheckInActionError(
        `${label} must use separate upload sessions for the primary ID and Senior Citizen ID.`,
      );
    }
  }

  const identityKeys = new Set<string>();
  const uploadTokens = new Set<string>();

  for (const [index, guest] of guests.entries()) {
    const identityKey =
      `${guest.primaryIdType}:${guest.primaryIdNumber}`;

    if (identityKeys.has(identityKey)) {
      throw new CheckInActionError(
        `Guest ${index + 1} uses an ID that was already entered for another guest.`,
      );
    }

    identityKeys.add(identityKey);

    const tokens = [
      guest.primaryUploadSessionToken,
      ...(guest.seniorUploadSessionToken
        ? [guest.seniorUploadSessionToken]
        : []),
    ];

    for (const token of tokens) {
      if (uploadTokens.has(token)) {
        throw new CheckInActionError(
          "Each ID document must use its own QR upload session.",
        );
      }

      uploadTokens.add(token);
    }
  }

  return guests;
}

function getRetentionMonths(): number {
  const configuredValue =
    process.env.ID_IMAGE_RETENTION_MONTHS ?? "12";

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
      `No User exists with the email ${email}.`,
    );
  }

  return user.id;
}

async function getCompleteUploadSession(
  transaction: Prisma.TransactionClient,
  token: string,
  label: string,
): Promise<CompleteUploadSession> {
  const session =
    await transaction.idUploadSession.findUnique({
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
    throw new CheckInActionError(
      `${label} upload session was not found.`,
    );
  }

  if (session.expiresAt < new Date()) {
    throw new CheckInActionError(
      `${label} upload session expired. Generate a new QR code.`,
    );
  }

  if (!session.idFrontFileKey || !session.idBackFileKey) {
    throw new CheckInActionError(
      `Upload both the front and back of ${label}.`,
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
    const roomId = getRequiredString(formData, "roomId");

    const checkInDate = parseDateOnly(
      getRequiredString(formData, "checkInDate"),
      "Check-in date",
    );

    const checkOutDate = parseDateOnly(
      getRequiredString(
        formData,
        "expectedCheckOutDate",
      ),
      "Expected check-out date",
    );

    if (checkOutDate <= checkInDate) {
      throw new CheckInActionError(
        "Expected check-out date must be after the check-in date.",
      );
    }

    const guestCount = parsePositiveInteger(
      getRequiredString(formData, "guestCount"),
      "Number of guests",
    );

    const guests = parseGuests(formData, guestCount);
    const actorUserId = await getDevelopmentUserId();
    const retentionMonths = getRetentionMonths();

    const totalNights = Math.ceil(
      (checkOutDate.getTime() -
        checkInDate.getTime()) /
        MILLISECONDS_PER_DAY,
    );

    const verifiedAt = new Date();
    const idImagesRetainUntil = addMonths(
      checkOutDate,
      retentionMonths,
    );

    createdCheckInId = await prisma.$transaction(
      async (transaction) => {
        /*
         * Lock this room row so two receptionists cannot sell the same
         * private room or the same final dorm beds concurrently.
         */
        const lockedRows =
          await transaction.$queryRaw<
            Array<{ id: string }>
          >`
            SELECT "id"
            FROM "Room"
            WHERE "id" = ${roomId}
            FOR UPDATE
          `;

        if (lockedRows.length !== 1) {
          throw new CheckInActionError(
            "The selected room was not found.",
          );
        }

        const room = await transaction.room.findUnique({
          where: {
            id: roomId,
          },
          select: {
            id: true,
            type: true,
            status: true,
            baseRatePerNight: true,
            capacityAdults: true,
            capacityChildren: true,
          },
        });

        if (!room) {
          throw new CheckInActionError(
            "The selected room was not found.",
          );
        }

        const totalCapacity =
          room.capacityAdults +
          room.capacityChildren;

        if (guests.length > totalCapacity) {
          throw new CheckInActionError(
            `This room has a maximum capacity of ${totalCapacity} guests.`,
          );
        }

        const occupancy =
          await transaction.checkIn.aggregate({
            where: {
              roomId,
              status: {
                in: ACTIVE_CHECK_IN_STATUSES,
              },
            },
            _sum: {
              totalGuests: true,
            },
          });

        const occupiedGuests =
          occupancy._sum.totalGuests ?? 0;

        if (room.type === RoomType.DORM) {
          if (
            room.status !== RoomStatus.AVAILABLE &&
            room.status !== RoomStatus.OCCUPIED
          ) {
            throw new CheckInActionError(
              "This dorm is not currently available for check-in.",
            );
          }

          const remainingBeds =
            totalCapacity - occupiedGuests;

          if (guests.length > remainingBeds) {
            throw new CheckInActionError(
              `This dorm has only ${remainingBeds} bed${
                remainingBeds === 1 ? "" : "s"
              } remaining.`,
            );
          }
        } else {
          if (
            room.status !== RoomStatus.AVAILABLE ||
            occupiedGuests > 0
          ) {
            throw new CheckInActionError(
              "The selected room is no longer available.",
            );
          }
        }

        const checkInGuestData:
          Prisma.CheckInGuestCreateWithoutCheckInInput[] =
          [];

        const consumedTokens: string[] = [];
        let seniorGuestCount = 0;

        for (const [index, guest] of guests.entries()) {
          const guestLabel =
            index === 0
              ? "the primary guest ID"
              : `guest ${index + 1}'s ID`;

          const primaryUpload =
            await getCompleteUploadSession(
              transaction,
              guest.primaryUploadSessionToken,
              guestLabel,
            );

          const seniorUpload =
            guest.isSeniorCitizen &&
            guest.seniorUploadSessionToken
              ? await getCompleteUploadSession(
                  transaction,
                  guest.seniorUploadSessionToken,
                  `guest ${index + 1}'s Senior Citizen ID`,
                )
              : null;

          consumedTokens.push(primaryUpload.token);

          if (seniorUpload) {
            consumedTokens.push(seniorUpload.token);
            seniorGuestCount += 1;
          }

          const existingGuest =
            await transaction.guest.findFirst({
              where: {
                primaryIdType:
                  guest.primaryIdType,
                primaryIdNumber:
                  guest.primaryIdNumber,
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
            existingGuest?.idImagesRetainUntil ??
              null,
            idImagesRetainUntil,
          );

          let guestId: string;

          if (existingGuest) {
            const updateData:
              Prisma.GuestUpdateInput = {
              firstName: guest.firstName,
              lastName: guest.lastName,
              nationality: guest.nationality,

              primaryIdType:
                guest.primaryIdType,
              primaryIdNumber:
                guest.primaryIdNumber,
              primaryIdFrontFileKey:
                primaryUpload.idFrontFileKey,
              primaryIdBackFileKey:
                primaryUpload.idBackFileKey,

              idImagesRetainUntil:
                guestRetentionDate,
              idImagesDeletedAt: null,

              ...(guest.phoneNumber
                ? {
                    phoneNumber:
                      guest.phoneNumber,
                  }
                : {}),

              ...(guest.email
                ? {
                    email: guest.email,
                  }
                : {}),

              ...(guest.isSeniorCitizen &&
              seniorUpload
                ? {
                    isSeniorCitizen: true,
                    seniorCitizenIdNumber:
                      guest.seniorCitizenIdNumber,
                    seniorCitizenIdFrontFileKey:
                      seniorUpload.idFrontFileKey,
                    seniorCitizenIdBackFileKey:
                      seniorUpload.idBackFileKey,
                    seniorCitizenVerifiedAt:
                      verifiedAt,
                  }
                : {}),
            };

            const updatedGuest =
              await transaction.guest.update({
                where: {
                  id: existingGuest.id,
                },
                data: updateData,
                select: {
                  id: true,
                },
              });

            guestId = updatedGuest.id;
          } else {
            const createdGuest =
              await transaction.guest.create({
                data: {
                  firstName: guest.firstName,
                  lastName: guest.lastName,
                  phoneNumber:
                    guest.phoneNumber,
                  email: guest.email,
                  nationality:
                    guest.nationality,

                  primaryIdType:
                    guest.primaryIdType,
                  primaryIdNumber:
                    guest.primaryIdNumber,
                  primaryIdFrontFileKey:
                    primaryUpload.idFrontFileKey,
                  primaryIdBackFileKey:
                    primaryUpload.idBackFileKey,

                  isSeniorCitizen:
                    guest.isSeniorCitizen,
                  seniorCitizenIdNumber:
                    guest.seniorCitizenIdNumber,
                  seniorCitizenIdFrontFileKey:
                    seniorUpload?.idFrontFileKey ??
                    null,
                  seniorCitizenIdBackFileKey:
                    seniorUpload?.idBackFileKey ??
                    null,
                  seniorCitizenVerifiedAt:
                    guest.isSeniorCitizen
                      ? verifiedAt
                      : null,

                  idImagesRetainUntil,
                  idImagesDeletedAt: null,
                },
                select: {
                  id: true,
                },
              });

            guestId = createdGuest.id;
          }

          checkInGuestData.push({
            isPrimaryGuest: index === 0,

            guest: {
              connect: {
                id: guestId,
              },
            },

            primaryIdType:
              guest.primaryIdType,
            primaryIdNumber:
              guest.primaryIdNumber,
            primaryIdFrontFileKey:
              primaryUpload.idFrontFileKey,
            primaryIdBackFileKey:
              primaryUpload.idBackFileKey,

            seniorDiscountEligible:
              guest.isSeniorCitizen,
            seniorCitizenIdNumber:
              guest.seniorCitizenIdNumber,
            seniorCitizenIdFrontFileKey:
              seniorUpload?.idFrontFileKey ??
              null,
            seniorCitizenIdBackFileKey:
              seniorUpload?.idBackFileKey ??
              null,
            seniorCitizenVerifiedAt:
              guest.isSeniorCitizen
                ? verifiedAt
                : null,

            idImagesRetainUntil,
            idImagesDeletedAt: null,
          });
        }

        const roomRatePerNight =
          room.baseRatePerNight;

        /*
         * Assumption:
         * - Private room rates are per room/night.
         * - Dorm rates are per guest (bed)/night.
         */
        const billableUnits =
          room.type === RoomType.DORM
            ? guests.length
            : 1;

        const subtotalAmount =
          roomRatePerNight
            .mul(totalNights)
            .mul(billableUnits)
            .toDecimalPlaces(2);

        const seniorDiscountRate =
          new Prisma.Decimal("0.20");

        const seniorDiscountAmount =
          seniorGuestCount > 0
            ? subtotalAmount
                .mul(seniorDiscountRate)
                .mul(seniorGuestCount)
                .div(guests.length)
                .toDecimalPlaces(2)
            : new Prisma.Decimal(0);

        const finalAmount = subtotalAmount
          .minus(seniorDiscountAmount)
          .toDecimalPlaces(2);

        const checkIn =
          await transaction.checkIn.create({
            data: {
              roomId,
              status:
                CheckInStatus.PENDING_PAYMENT,
              roomRatePerNight,

              checkInDate,
              checkOutDate,

              adults: guests.length,
              children: 0,

              totalGuests: guests.length,
              seniorGuestCount,

              seniorDiscountRate,
              seniorDiscountAmount,
              subtotalAmount,
              finalAmount,

              createdById: actorUserId,

              guests: {
                create: checkInGuestData,
              },
            },
            select: {
              id: true,
            },
          });

        const newOccupiedGuests =
          occupiedGuests + guests.length;

        await transaction.room.update({
          where: {
            id: roomId,
          },
          data: {
            status:
              room.type === RoomType.DORM
                ? newOccupiedGuests >=
                  totalCapacity
                  ? RoomStatus.FULL
                  : RoomStatus.OCCUPIED
                : RoomStatus.OCCUPIED,
          },
        });

        await transaction.idUploadSession.deleteMany(
          {
            where: {
              token: {
                in: consumedTokens,
              },
            },
          },
        );

        return checkIn.id;
      },
      {
        isolationLevel:
          Prisma.TransactionIsolationLevel
            .Serializable,
        maxWait: 5_000,
        timeout: 20_000,
      },
    );
  } catch (error: unknown) {
    if (error instanceof CheckInActionError) {
      return {
        error: error.message,
      };
    }

    if (
      error instanceof
        Prisma.PrismaClientKnownRequestError &&
      error.code === "P2034"
    ) {
      return {
        error:
          "Another receptionist changed this room at the same time. Please submit again.",
      };
    }

    console.error(
      "Failed to create check-in:",
      error,
    );

    return {
      error:
        "The check-in could not be created because of an unexpected server error.",
    };
  }

  revalidatePath("/rooms");
  revalidatePath("/check-ins");

  redirect(
    `/check-ins/${encodeURIComponent(
      createdCheckInId,
    )}/payment`,
  );
}
