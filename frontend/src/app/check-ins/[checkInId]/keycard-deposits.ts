"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { addCashierMovement, lockCashierShift } from "@/lib/cashier-shifts";
import { canApplyKeycardDeposit, refundableKeycardDeposit } from "@/lib/keycard-deposit";
import { recordSecurityDeposit } from "@/lib/security-deposit-ledger";
import { createReceiptNumber } from "@/lib/receipt-number";
import { bookingActor } from "@/lib/reservations/access";
import { BookingError } from "@/lib/reservations/calendar";
import { inventoryTransaction } from "@/lib/reservations/inventory";
import { logEvent } from "@/lib/staff";

export async function changeKeycardDeposit(_previous: string, form: FormData): Promise<string> {
  const read = (field: string) => String(form.get(field) ?? "").trim();
  const checkInId = read("checkInId");
  const operation = read("operation");
  try {
    const user = await bookingActor();
    await inventoryTransaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "CheckIn" WHERE id = ${checkInId} FOR UPDATE`;
      if (await bookingActor(tx) !== user) throw new BookingError("Sign in again to manage deposits.");
      const stay = await tx.checkIn.findUnique({
        where: { id: checkInId },
        select: { status: true, room: { select: { type: true } }, guests: { select: { id: true } } },
      });
      if (stay?.status !== "CHECKED_IN") throw new BookingError("Open an in-house stay to manage deposits.");
      if (operation !== "TAKE" && operation !== "RETURN" && operation !== "APPLY")
        throw new BookingError("Choose a security deposit action.");

      // Update the stay row so a concurrent checkout or folio payment retries against current data.
      await tx.checkIn.update({ where: { id: checkInId }, data: { updatedById: user } });
      if (operation === "TAKE") {
        const dorm = stay.room.type === "DORM";
        const guestEntryId = dorm ? read("guestEntryId") : null;
        if (dorm && !stay.guests.some(guest => guest.id === guestEntryId))
          throw new BookingError("Select a dorm guest on this stay.");
        const shiftId = await lockCashierShift(tx, true);
        await recordSecurityDeposit(tx, { checkInId, guestEntryId, actorId: user, shiftId });
        return;
      }

      const deposit = await tx.keycardDeposit.findFirst({
        where: { id: read("depositId"), checkInId, returnedAt: null },
        include: { payments: { where: { status: "PAID" }, select: { amount: true } } },
      });
      if (!deposit) throw new BookingError("This security deposit has already been settled or is unavailable.");
      const remaining = refundableKeycardDeposit(deposit);
      if (remaining.lt(0) || remaining.toFixed(2) !== read("remaining"))
        throw new BookingError("The amount held has changed. Review the deposit before continuing.");
      const shiftId = await lockCashierShift(tx, operation === "APPLY" || remaining.gt(0));
      if (operation === "RETURN") {
        await tx.keycardDeposit.update({
          where: { id: deposit.id },
          data: { returnedAt: new Date(), returnedById: user, returnedAmount: remaining },
        });
        if (remaining.gt(0)) await addCashierMovement(tx, shiftId, {
          kind: "DEPOSIT_RETURNED", method: "CASH", amount: remaining, actorId: user, sourceId: deposit.id,
        });
        await logEvent(tx, user, "KEYCARD_DEPOSIT_RETURNED", checkInId, "PHP " + remaining.toFixed(2) + " cash returned");
        return;
      }

      const fee = await tx.folioLine.findFirst({ where: { id: read("feeId"), checkInId } });
      if (!fee || !canApplyKeycardDeposit(deposit, fee))
        throw new BookingError("Select an unpaid lost-keycard fee covered by this deposit.");
      const payment = await tx.payment.create({ data: {
        checkInId, keycardDepositId: deposit.id, receivedById: user, receiptNumber: createReceiptNumber(),
        method: "KEYCARD_DEPOSIT", amount: fee.amount, folioLines: { connect: { id: fee.id } },
      } });
      await addCashierMovement(tx, shiftId, {
        kind: "PAYMENT", method: payment.method, amount: payment.amount, actorId: user, sourceId: payment.id,
      });
      await logEvent(tx, user, "KEYCARD_DEPOSIT_APPLIED", checkInId,
        "PHP " + payment.amount.toFixed(2) + " applied · " + payment.receiptNumber);
    });
  } catch (error) {
    if (error instanceof BookingError) return error.message;
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002" && operation === "TAKE")
        return "A security deposit is already recorded for that room stay or dorm guest.";
    return "Could not confirm the deposit change. Reload and review the record before handling cash.";
  }

  revalidatePath("/check-ins/" + checkInId, "layout");
  revalidatePath("/activity");
  revalidatePath("/cashier", "layout");
  revalidatePath("/");
  return "";
}
