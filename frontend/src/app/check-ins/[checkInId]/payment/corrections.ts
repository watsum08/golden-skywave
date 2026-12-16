"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { addCashierMovement, lockCashierShift } from "@/lib/cashier-shifts";
import { isOtaPrepayment } from "@/lib/payment-methods";
import { outstanding } from "@/lib/folio";
import { BookingError } from "@/lib/reservations/calendar";
import { inventoryTransaction } from "@/lib/reservations/inventory";
import { logEvent, staffSession } from "@/lib/staff";
import { supervisors } from "@/lib/staff-roles";

export async function correctPayment(_state: string, form: FormData): Promise<string> {
  const read = (field: string) => {
    const value = form.get(field);
    return typeof value === "string" ? value.trim() : "";
  };
  const id = read("checkInId");
  const paymentId = read("paymentId");
  const kind = read("kind");
  const reason = read("reason");
  const refundReference = kind === "REFUNDED" ? read("refundReference") || null : null;

  try {
    const actor = await staffSession();
    if (!actor || actor.mustChangePassword || !supervisors.includes(actor.level))
      throw new BookingError("A manager or admin must record payment corrections.");
    if (!id || !paymentId || (kind !== "VOIDED" && kind !== "REFUNDED"))
      throw new BookingError("Choose a payment and correction type.");
    if (!reason || reason.length > 250 || (refundReference && refundReference.length > 128))
      throw new BookingError("Enter a reason of up to 250 characters and a reference of up to 128 characters.");
    if (read("confirmed") !== "on")
      throw new BookingError("Confirm whether the guest’s funds were received or returned before recording the correction.");

    await inventoryTransaction(async tx => {
      // Settlement, posting and checkout use this same stay lock.
      const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "CheckIn" WHERE id = ${id} FOR UPDATE`;
      if (!locked.length) throw new BookingError("Stay not found.");
      const currentActor = await staffSession(tx);
      if (!currentActor || currentActor.id !== actor.id || currentActor.mustChangePassword ||
          !supervisors.includes(currentActor.level))
        throw new BookingError("Sign in again as a manager or admin.");

      const payment = await tx.payment.findFirst({
        where: { id: paymentId, checkInId: id },
        select: {
          amount: true, status: true, method: true, receiptNumber: true,
          keycardDeposit: { select: { returnedAt: true } },
          checkIn: { select: { status: true } },
          folioLines: { select: { id: true, amount: true } },
        },
      });
      if (!payment || payment.status !== "PAID")
        throw new BookingError("This payment has already been corrected or is unavailable.");
      if (payment.checkIn.status !== "CHECKED_IN")
        throw new BookingError("Only payments for an in-house stay can be corrected.");
      if (payment.method === "KEYCARD_DEPOSIT" &&
          (kind !== "VOIDED" || !payment.keycardDeposit || payment.keycardDeposit.returnedAt))
        throw new BookingError("A deposit application can only be voided while the deposit is still held.");
      if (kind === "REFUNDED" && payment.method !== "CASH" && !refundReference)
        throw new BookingError("Enter the confirmed refund reference from the payment provider.");
      if (!payment.amount.gt(0) || !payment.folioLines.length ||
          !outstanding(payment.amount, payment.folioLines).isZero())
        throw new BookingError("This payment’s original folio lines do not match the amount. Review it with accounting.");

      let shiftId: string | undefined;
      let closedShiftVoid = false;
      if (kind === "REFUNDED") {
        shiftId = await lockCashierShift(tx, !isOtaPrepayment(payment.method));
      } else {
        // A void records an error. Only reverse it in its original, still-open drawer.
        const original = await tx.cashierMovement.findUnique({
          where: { kind_sourceId: { kind: "PAYMENT", sourceId: paymentId } }, select: { shiftId: true },
        });
        if (original) {
          shiftId = await lockCashierShift(tx, false, original.shiftId);
          closedShiftVoid = !shiftId;
        }
      }

      const originalLineIds = payment.folioLines.map(line => line.id);
      await tx.paymentCorrection.create({
        data: { paymentId, correctedById: actor.id, kind, reason, refundReference, originalLineIds },
      });
      const released = await tx.folioLine.updateMany({
        where: { checkInId: id, paymentId, id: { in: originalLineIds } },
        data: { paymentId: null },
      });
      if (released.count !== originalLineIds.length)
        throw new BookingError("The payment changed. Reload and review it again.");
      await tx.payment.update({ where: { id: paymentId }, data: { status: kind } });
      await addCashierMovement(tx, shiftId, {
        kind: kind === "REFUNDED" ? "REFUND" : "VOID", method: payment.method,
        amount: payment.amount, actorId: actor.id, sourceId: paymentId,
      });
      await tx.checkIn.update({ where: { id }, data: { updatedById: actor.id } });
      await logEvent(tx, actor.id, "PAYMENT_" + kind, id,
        payment.receiptNumber + " · PHP " + payment.amount.toFixed(2) + " · " + reason +
        (closedShiftVoid ? " · Original shift was already closed" : ""));
    });
  } catch (error) {
    if (error instanceof BookingError) return error.message;
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
      return "This payment has already been corrected.";
    return "Could not record the correction. Reload and check the payment history before trying again.";
  }

  for (const path of ["/", "/rooms", "/activity", "/cashier", "/check-ins/" + id,
    "/check-ins/" + id + "/payment", "/check-ins/" + id + "/receipt/" + paymentId]) revalidatePath(path);
  revalidatePath("/guests", "layout");
  revalidatePath("/reservations", "layout");
  return "";
}
