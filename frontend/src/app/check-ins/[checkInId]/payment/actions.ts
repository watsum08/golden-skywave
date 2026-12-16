"use server";

import {
  CheckInStatus,
  PaymentMethod,
  PaymentStatus,
  Prisma,
} from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { logEvent } from "@/lib/staff";
import { bookingActor } from "@/lib/reservations/access";
import { chargeIds, outstanding } from "@/lib/folio";
import { prisma } from "@/lib/prisma";
import { canRecordOtaPrepayment, isOtaPrepayment, paymentLabels } from "@/lib/payment-methods";
import { addCashierMovement, lockCashierShift } from "@/lib/cashier-shifts";
import { BookingError, iso, today } from "@/lib/reservations/calendar";
import { cashChange, cashCollection } from "@/lib/tender";
import { createReceiptNumber } from "@/lib/receipt-number";
import { securityDepositAmount } from "@/lib/keycard-deposit";
import { recordSecurityDeposit } from "@/lib/security-deposit-ledger";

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

  if (!methods.includes(value) || value === PaymentMethod.KEYCARD_DEPOSIT) {
    throw new PaymentActionError(
      "Select a valid payment method.",
    );
  }

  return value as PaymentMethod;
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
                totalGuests: true,
                checkOutDate: true,
                room: { select: { type: true } },
                guests: { select: { id: true, primaryIdExpiresOn: true } },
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

          const proofId = method === PaymentMethod.GCASH
            ? z.uuid().safeParse(formData.get("gcashProofId"))
            : null;
          if (proofId && !proofId.success) throw new PaymentActionError("Upload the GCash transaction receipt before recording payment.");
          const unattachedProof = proofId?.success ? {
            id: proofId.data, checkInId, createdById: receivedById,
            paymentId: null, uploadedAt: { not: null }, expiresAt: { gt: new Date() },
          } : null;
          if (unattachedProof && !await transaction.gcashPaymentProof.findFirst({
            where: unattachedProof, select: { id: true },
          })) throw new PaymentActionError("This GCash proof is unavailable. Upload the transaction receipt again.");

          if (prepaid && !canRecordOtaPrepayment(
            checkIn.status, !!checkIn.reservationId, checkIn.payments.length, correctionCount, checkIn.folioLines,
          )) throw new PaymentActionError("OTA prepayment can only settle the original balance of a pending reservation check-in or replace a corrected room payment.");

          if (prepaid) {
            const verified = getOptionalString(formData, "otaAmount") ?? "";
            const match = cashChange(verified, balance.toFixed(2));
            if (match?.change !== "0.00")
              throw new PaymentActionError("The verified guest prepayment must match the full balance. Review the booking before proceeding.");
          }

          const isCash = method === PaymentMethod.CASH;
          const pending = checkIn.status === CheckInStatus.PENDING_PAYMENT;
          const dorm = pending && checkIn.room.type === "DORM";
          const deposit = pending ? securityDepositAmount(dorm, checkIn.totalGuests) : undefined;
          if (pending) {
            const businessDay = today();
            const invalid = checkIn.guests.find(guest => guest.primaryIdExpiresOn &&
              (guest.primaryIdExpiresOn < businessDay || (checkIn.checkOutDate && guest.primaryIdExpiresOn < checkIn.checkOutDate)));
            if (invalid?.primaryIdExpiresOn)
              throw new PaymentActionError("A guest's primary ID is valid through " + iso(invalid.primaryIdExpiresOn) +
                ". Review the stay dates and ID before completing check-in.");
            if (checkIn.guests.length !== checkIn.totalGuests)
              throw new PaymentActionError("Review the linked guests before collecting the security deposit.");
            if (formData.get("securityDepositAmount") !== deposit ||
                (!isCash && formData.get("securityDepositConfirmed") !== "on"))
              throw new PaymentActionError("Confirm receipt of the PHP " + deposit + " cash security deposit before completing check-in.");
          }

          const cash = isCash
            ? cashCollection(getOptionalString(formData, "cashTendered") ?? "", balance.toFixed(2), deposit)
            : null;
          if (isCash && !cash)
            throw new PaymentActionError(deposit
              ? "Enter the total cash received. It must cover the stay and refundable deposit, with at most two decimal places."
              : "Enter the cash received. It must cover the balance and have at most two decimal places.");
          if (isCash && formData.get("cashReceivedConfirmed") !== "on")
            throw new PaymentActionError("Tick the box to confirm how much cash you received.");
          if ((isCash || deposit) && formData.get("expectedCashierId") !== receivedById)
            throw new PaymentActionError("Reload the payment page and confirm the cash received under your staff account.");

          const shiftId = await lockCashierShift(transaction, pending || !prepaid);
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

          if (unattachedProof) {
            const attached = await transaction.gcashPaymentProof.updateMany({
              where: { ...unattachedProof, expiresAt: { gt: new Date() } },
              data: { paymentId: payment.id },
            });
            if (attached.count !== 1) throw new PaymentActionError("This GCash proof expired or was already used. Upload it again.");
            await logEvent(transaction, receivedById, "GCASH_PROOF_ATTACHED", checkInId, receiptNumber);
          }

          await addCashierMovement(transaction, shiftId, {
            kind: "PAYMENT", method, amount: balance, actorId: receivedById, sourceId: payment.id,
          });

          if (pending) {
            const guests = dorm ? checkIn.guests.map(guest => guest.id) : [null];
            for (const guestEntryId of guests) {
              await recordSecurityDeposit(transaction, { checkInId, guestEntryId, actorId: receivedById, shiftId });
            }
          }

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

          // The receipt uses the cash portion for the stay. The confirmation records the full handover.
          const details = [
            paymentLabels[method], "PHP " + balance.toFixed(2), receiptNumber,
            ...(cash ? ["Cash received PHP " + cash.payment.tendered, "Change PHP " + cash.payment.change] : []),
          ];
          await logEvent(transaction, receivedById, "PAYMENT_RECORDED", checkInId, details.join(" · "));
          if (cash || deposit) {
            await logEvent(transaction, receivedById, "CASH_COLLECTION_CONFIRMED", checkInId, [
              receiptNumber, "Cash received PHP " + (cash?.tendered ?? deposit),
              ...(deposit ? ["Refundable deposit PHP " + deposit] : []),
              "Change PHP " + (cash?.payment.change ?? "0.00"),
            ].join(" · "));
          }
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
  revalidatePath("/activity");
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
