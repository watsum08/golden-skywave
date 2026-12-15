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
import { canRecordOtaPrepayment, isOtaPrepayment, paymentLabels } from "@/lib/payment-methods";
import { addCashierMovement, lockCashierShift } from "@/lib/cashier-shifts";
import { BookingError } from "@/lib/reservations/calendar";
import { cashChange } from "@/lib/tender";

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
    const reference = method === PaymentMethod.CASH ? null : referenceNumber;
    const prepaid = isOtaPrepayment(method);

    if (
      method !== PaymentMethod.CASH &&
      !referenceNumber
    ) {
      throw new PaymentActionError(
        prepaid ? "Enter the OTA booking reference." : "Enter the card approval or GCash reference.",
      );
    }

    if (reference && reference.length > 128)
      throw new PaymentActionError("Enter a payment reference of at most 128 characters.");
    const receivedById = await bookingActor();
    const expected = getRequiredString(formData, "expectedBalance");
    const expectedLines = getRequiredString(formData, "expectedLines");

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
                reservationId: true,
                finalAmount: true,
                payments: { where: { status: "PAID" }, select: { amount: true } },
                folioLines: { where: { paymentId: null }, select: { id: true, amount: true, kind: true } },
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
          const correctionCount = await transaction.payment.count({
            where: { checkInId, correction: { isNot: null } },
          });
          if ((formData.get("correctionCount") ?? "0") !== String(correctionCount))
            throw new PaymentActionError("A payment was corrected. Reload and review the current balance before collecting.");

          const balance = outstanding(checkIn.finalAmount, checkIn.payments);
          if (chargeIds(checkIn.folioLines) !== expectedLines || balance.toFixed(2) !== expected) {
            // Each line belongs to at most one payment. Match the complete set before replaying.
            const recorded = await transaction.payment.findFirst({
              where: {
                checkInId, status: PaymentStatus.PAID, method, referenceNumber: reference, receivedById,
                folioLines: { some: { id: expectedLines.split(",")[0] } },
              },
              select: { id: true, amount: true, folioLines: { select: { id: true } } },
            });
            if (recorded?.amount.toFixed(2) === expected && chargeIds(recorded.folioLines) === expectedLines)
              return recorded.id;
            throw new PaymentActionError("The balance has changed. Reload and review the folio before collecting payment.");
          }
          if (balance.lte(0) || !outstanding(balance, checkIn.folioLines).isZero())
            throw new PaymentActionError("The balance has changed. Reload and review the folio before collecting payment.");

          if (prepaid && !canRecordOtaPrepayment(
            checkIn.status, !!checkIn.reservationId, checkIn.payments.length, correctionCount, checkIn.folioLines,
          )) throw new PaymentActionError("OTA prepayment can only settle the original balance of a pending reservation check-in or replace a corrected room payment.");

          if (prepaid) {
            const verified = getOptionalString(formData, "otaAmount") ?? "";
            const match = cashChange(verified, balance.toFixed(2));
            if (match?.change !== "0.00")
              throw new PaymentActionError("The verified guest prepayment must match the full balance. Review the booking before proceeding.");
          }

          const cash = method === PaymentMethod.CASH
            ? cashChange(getOptionalString(formData, "cashTendered") ?? "", balance.toFixed(2))
            : null;
          if (method === PaymentMethod.CASH && !cash)
            throw new PaymentActionError("Enter the cash received. It must cover the balance and have at most two decimal places.");

          const shiftId = await lockCashierShift(transaction, !prepaid);
          const receiptNumber = createReceiptNumber();

          const payment =
            await transaction.payment.create({
              data: {
                checkInId,
                amount: balance,
                folioLines: { connect: checkIn.folioLines.map(({ id }) => ({ id })) },
                method,
                status:
                  PaymentStatus.PAID,
                referenceNumber: reference,
                receiptNumber,
                receivedById,
              },
              select: {
                id: true,
              },
            });

          await addCashierMovement(transaction, shiftId, {
            kind: "PAYMENT", method, amount: balance, actorId: receivedById, sourceId: payment.id,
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

          const details = [
            paymentLabels[method], "PHP " + balance.toFixed(2), receiptNumber,
            ...(cash ? ["Cash received PHP " + cash.tendered, "Change PHP " + cash.change] : []),
          ];
          await logEvent(transaction, receivedById, "PAYMENT_RECORDED", checkInId, details.join(" · "));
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
      error instanceof PaymentActionError || error instanceof BookingError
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
          "Another payment operation changed this check-in. Check the stay’s latest payment before collecting again.",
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
  revalidatePath("/cashier");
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
