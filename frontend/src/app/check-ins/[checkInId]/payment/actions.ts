"use server";

import {
  CheckInStatus,
  PaymentMethod,
  PaymentStatus,
  Prisma,
} from "@prisma/client";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { logEvent } from "@/lib/staff";
import { bookingActor } from "@/lib/reservations/access";
import { chargeIds, outstanding } from "@/lib/folio";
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

    const receivedById = await bookingActor();
    const expected = getRequiredString(formData, "expectedBalance");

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
                payments: { where: { status: "PAID" }, select: { amount: true } },
                folioLines: { where: { paymentId: null }, select: { id: true, amount: true } },
              },
            });

          if (!checkIn) {
            throw new PaymentActionError(
              "The check-in was not found.",
            );
          }

          if (await bookingActor(transaction) !== receivedById)
            throw new PaymentActionError("Sign in again to record payment.");
          if (checkIn.status !== CheckInStatus.PENDING_PAYMENT && checkIn.status !== CheckInStatus.CHECKED_IN)
            throw new PaymentActionError("This stay cannot accept payments.");
          const balance = outstanding(checkIn.finalAmount, checkIn.payments);
          if (balance.lte(0)) throw new PaymentActionError("There is no outstanding balance.");
          if (chargeIds(checkIn.folioLines) !== formData.get("expectedLines") ||
              balance.toFixed(2) !== expected || !outstanding(balance, checkIn.folioLines).isZero())
            throw new PaymentActionError("The balance has changed. Reload and review the folio before collecting payment.");

          const payment =
            await transaction.payment.create({
              data: {
                checkInId,
                amount: balance,
                folioLines: { connect: checkIn.folioLines.map(({ id }) => ({ id })) },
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

          await logEvent(transaction, receivedById, "PAYMENT_RECORDED", checkInId, method + " · PHP " + balance.toFixed(2));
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

  revalidatePath("/");
  revalidatePath("/reservations", "layout");
  revalidatePath(`/check-ins/${checkInId}`);
  revalidatePath("/guests", "layout");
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
