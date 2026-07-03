"use server";

import {
  CheckInStatus,
  PaymentMethod,
  PaymentStatus,
  Prisma,
  RoomStatus,
  RoomType,
} from "@prisma/client";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { prisma } from "@/lib/prisma";

export type PaymentActionState = {
  error: string | null;
};

class PaymentActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PaymentActionError";
  }
}

const OCCUPYING_STATUSES: CheckInStatus[] = [
  CheckInStatus.PENDING_PAYMENT,
  CheckInStatus.CHECKED_IN,
];

function getRequiredString(
  formData: FormData,
  fieldName: string,
): string {
  const value = formData.get(fieldName);

  if (
    typeof value !== "string" ||
    !value.trim()
  ) {
    throw new PaymentActionError(
      `${fieldName} is required.`,
    );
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

function parsePaymentMethod(
  value: string,
): PaymentMethod {
  const methods = Object.values(
    PaymentMethod,
  ) as string[];

  if (!methods.includes(value)) {
    throw new PaymentActionError(
      "Select a valid payment method.",
    );
  }

  return value as PaymentMethod;
}

function createReceiptNumber(): string {
  const date = new Date()
    .toISOString()
    .slice(0, 10)
    .replaceAll("-", "");

  const suffix = randomUUID()
    .replaceAll("-", "")
    .slice(0, 10)
    .toUpperCase();

  return `GSW-${date}-${suffix}`;
}

async function getDevelopmentUserId(): Promise<string> {
  const email =
    process.env.PMS_DEV_USER_EMAIL?.trim();

  if (!email) {
    throw new PaymentActionError(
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
    throw new PaymentActionError(
      `No User exists with the email ${email}.`,
    );
  }

  return user.id;
}

export async function recordPaymentAction(
  _previousState: PaymentActionState,
  formData: FormData,
): Promise<PaymentActionState> {
  let createdPaymentId = "";
  let checkInId = "";

  try {
    checkInId = getRequiredString(
      formData,
      "checkInId",
    );

    const method = parsePaymentMethod(
      getRequiredString(
        formData,
        "paymentMethod",
      ),
    );

    const referenceNumber =
      getOptionalString(
        formData,
        "referenceNumber",
      );

    if (
      method !== PaymentMethod.CASH &&
      !referenceNumber
    ) {
      throw new PaymentActionError(
        "A transaction or approval reference is required for card and GCash payments.",
      );
    }

    const receivedById =
      await getDevelopmentUserId();

    createdPaymentId =
      await prisma.$transaction(
        async (transaction) => {
          const lockedRows =
            await transaction.$queryRaw<
              Array<{ id: string }>
            >`
              SELECT "id"
              FROM "CheckIn"
              WHERE "id" = ${checkInId}
              FOR UPDATE
            `;

          if (lockedRows.length !== 1) {
            throw new PaymentActionError(
              "The check-in was not found.",
            );
          }

          const checkIn =
            await transaction.checkIn.findUnique({
              where: {
                id: checkInId,
              },
              select: {
                id: true,
                status: true,
                finalAmount: true,
                payments: {
                  where: {
                    status:
                      PaymentStatus.PAID,
                  },
                  select: {
                    id: true,
                  },
                  take: 1,
                },
              },
            });

          if (!checkIn) {
            throw new PaymentActionError(
              "The check-in was not found.",
            );
          }

          if (checkIn.payments.length > 0) {
            throw new PaymentActionError(
              "This check-in has already been paid.",
            );
          }

          if (
            checkIn.status !==
            CheckInStatus.PENDING_PAYMENT
          ) {
            throw new PaymentActionError(
              "Only a pending-payment check-in can be paid.",
            );
          }

          const payment =
            await transaction.payment.create({
              data: {
                checkInId,
                amount:
                  checkIn.finalAmount,
                method,
                status:
                  PaymentStatus.PAID,
                referenceNumber:
                  method ===
                  PaymentMethod.CASH
                    ? null
                    : referenceNumber,
                receiptNumber:
                  createReceiptNumber(),
                receivedById,
              },
              select: {
                id: true,
              },
            });

          await transaction.checkIn.update({
            where: {
              id: checkInId,
            },
            data: {
              status:
                CheckInStatus.CHECKED_IN,
              updatedById: receivedById,
            },
          });

          return payment.id;
        },
        {
          isolationLevel:
            Prisma.TransactionIsolationLevel
              .Serializable,
          maxWait: 5_000,
          timeout: 10_000,
        },
      );
  } catch (error: unknown) {
    if (
      error instanceof PaymentActionError
    ) {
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
          "Another payment operation changed this check-in. Reload and try again.",
      };
    }

    console.error(
      "Failed to record payment:",
      error,
    );

    return {
      error:
        "The payment could not be recorded because of an unexpected server error.",
    };
  }

  revalidatePath("/rooms");
  revalidatePath("/check-ins");
  revalidatePath(
    `/check-ins/${checkInId}/payment`,
  );

  redirect(
    `/check-ins/${encodeURIComponent(
      checkInId,
    )}/receipt/${encodeURIComponent(
      createdPaymentId,
    )}`,
  );
}

export async function cancelPendingCheckInAction(
  formData: FormData,
): Promise<void> {
  const checkInId = getRequiredString(
    formData,
    "checkInId",
  );

  const actorUserId =
    await getDevelopmentUserId();

  try {
    await prisma.$transaction(
      async (transaction) => {
        const checkInRows =
          await transaction.$queryRaw<
            Array<{
              id: string;
              roomId: string;
            }>
          >`
            SELECT "id", "roomId"
            FROM "CheckIn"
            WHERE "id" = ${checkInId}
            FOR UPDATE
          `;

        const lockedCheckIn =
          checkInRows[0];

        if (!lockedCheckIn) {
          throw new PaymentActionError(
            "The check-in was not found.",
          );
        }

        await transaction.$queryRaw<
          Array<{ id: string }>
        >`
          SELECT "id"
          FROM "Room"
          WHERE "id" = ${lockedCheckIn.roomId}
          FOR UPDATE
        `;

        const checkIn =
          await transaction.checkIn.findUnique({
            where: {
              id: checkInId,
            },
            select: {
              status: true,
              roomId: true,
              payments: {
                where: {
                  status:
                    PaymentStatus.PAID,
                },
                select: {
                  id: true,
                },
                take: 1,
              },
            },
          });

        if (!checkIn) {
          throw new PaymentActionError(
            "The check-in was not found.",
          );
        }

        if (checkIn.payments.length > 0) {
          throw new PaymentActionError(
            "A paid check-in cannot be cancelled from the payment page.",
          );
        }

        if (
          checkIn.status !==
          CheckInStatus.PENDING_PAYMENT
        ) {
          throw new PaymentActionError(
            "Only a pending-payment check-in can be cancelled.",
          );
        }

        await transaction.checkIn.update({
          where: {
            id: checkInId,
          },
          data: {
            status:
              CheckInStatus.CANCELLED,
            updatedById: actorUserId,
          },
        });

        const room =
          await transaction.room.findUnique({
            where: {
              id: checkIn.roomId,
            },
            select: {
              id: true,
              type: true,
              status: true,
              capacityAdults: true,
              capacityChildren: true,
            },
          });

        if (!room) {
          throw new PaymentActionError(
            "The room was not found.",
          );
        }

        const occupancy =
          await transaction.checkIn.aggregate({
            where: {
              roomId: room.id,
              status: {
                in: OCCUPYING_STATUSES,
              },
            },
            _sum: {
              totalGuests: true,
            },
          });

        const occupiedGuests =
          occupancy._sum.totalGuests ?? 0;

        const totalCapacity =
          room.capacityAdults +
          room.capacityChildren;

        let nextStatus: RoomStatus;

        if (room.type === RoomType.DORM) {
          if (occupiedGuests <= 0) {
            nextStatus =
              RoomStatus.AVAILABLE;
          } else if (
            occupiedGuests >= totalCapacity
          ) {
            nextStatus = RoomStatus.FULL;
          } else {
            nextStatus =
              RoomStatus.OCCUPIED;
          }
        } else {
          nextStatus =
            occupiedGuests > 0
              ? RoomStatus.OCCUPIED
              : RoomStatus.AVAILABLE;
        }

        await transaction.room.update({
          where: {
            id: room.id,
          },
          data: {
            status: nextStatus,
          },
        });
      },
      {
        isolationLevel:
          Prisma.TransactionIsolationLevel
            .Serializable,
        maxWait: 5_000,
        timeout: 10_000,
      },
    );
  } catch (error: unknown) {
    console.error(
      "Failed to cancel pending check-in:",
      error,
    );

    redirect(
      `/check-ins/${encodeURIComponent(
        checkInId,
      )}/payment?cancelError=1`,
    );
  }

  revalidatePath("/rooms");
  revalidatePath("/check-ins");

  redirect("/rooms");
}
