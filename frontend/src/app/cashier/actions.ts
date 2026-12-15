"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { cents, money } from "@/lib/billing";
import { drawerTotals } from "@/lib/cashier-balance";
import { lockCashierShift } from "@/lib/cashier-shifts";
import { BookingError } from "@/lib/reservations/calendar";
import { inventoryTransaction } from "@/lib/reservations/inventory";
import { logEvent, staffSession } from "@/lib/staff";
import { deskRoles, supervisors } from "@/lib/staff-roles";

function field(form: FormData, name: string) {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
}

async function cashier(tx: Prisma.TransactionClient) {
  const actor = await staffSession(tx);
  if (!actor || actor.mustChangePassword || !deskRoles.includes(actor.level))
    throw new BookingError("Sign in with a front desk account.");
  return actor;
}

function refresh() {
  revalidatePath("/");
  revalidatePath("/cashier");
  revalidatePath("/cashier/review");
  revalidatePath("/activity");
}

export async function openCashierShift(_state: string, form: FormData): Promise<string> {
  try {
    await inventoryTransaction(async tx => {
      const actor = await cashier(tx);
      const openingCash = money(cents(field(form, "openingCash")));
      if (await lockCashierShift(tx, false))
        throw new BookingError("The front desk already has an open shift.");
      const shift = await tx.cashierShift.create({ data: { openingCash, openedById: actor.id }, select: { id: true } });
      await logEvent(tx, actor.id, "CASHIER_SHIFT_OPENED", shift.id, "Opening cash PHP " + openingCash);
    });
    refresh();
    return "";
  } catch (error) {
    if (error instanceof BookingError) return error.message;
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
      return "The front desk already has an open shift.";
    return "The shift could not be opened. Reload to check its status before trying again.";
  }
}

export async function closeCashierShift(_state: string, form: FormData): Promise<string> {
  try {
    await inventoryTransaction(async tx => {
      const actor = await cashier(tx);
      const id = field(form, "shiftId");
      if (!id || !await lockCashierShift(tx, false, id))
        throw new BookingError("This shift is no longer open. Reload to see the latest shift.");
      const shift = await tx.cashierShift.findUniqueOrThrow({
        where: { id }, include: { movements: { select: { kind: true, method: true, amount: true } } },
      });
      if (shift.openedById !== actor.id && !supervisors.includes(actor.level))
        throw new BookingError("The cashier who opened the shift or a supervisor must close it.");
      if (String(shift.version) !== field(form, "version"))
        throw new BookingError("The drawer activity changed. Reload and review the new total before closing.");
      const countedCash = new Prisma.Decimal(money(cents(field(form, "countedCash"))));
      const { expectedCash } = drawerTotals(shift.openingCash, shift.movements);
      const variance = countedCash.minus(expectedCash);
      const reason = field(form, "varianceReason");
      if (reason.length > 250 || (!variance.isZero() && !reason))
        throw new BookingError("Explain any cash difference in 250 characters or fewer.");

      await tx.cashierShift.update({ where: { id }, data: {
        closedAt: new Date(), closedById: actor.id, expectedCash, countedCash, variance,
        varianceReason: reason || null,
      } });
      await logEvent(tx, actor.id, "CASHIER_SHIFT_CLOSED", id,
        "Expected PHP " + expectedCash.toFixed(2) + " · Counted PHP " + countedCash.toFixed(2) +
        " · Variance PHP " + variance.toFixed(2) + (reason ? " · " + reason : ""));
    });
    refresh();
    return "";
  } catch (error) {
    if (error instanceof BookingError) return error.message;
    return "The shift could not be closed. Reload to check its status before trying again.";
  }
}

export async function reviewCashierShift(_state: string, form: FormData): Promise<string> {
  const id = field(form, "shiftId");
  const note = field(form, "note");
  try {
    await inventoryTransaction(async tx => {
      const actor = await cashier(tx);
      if (!supervisors.includes(actor.level)) throw new BookingError("A manager or admin must review the shift.");
      if (!id || !note || note.length > 500) throw new BookingError("Enter a review note of up to 500 characters.");

      const shift = await tx.cashierShift.findUnique({
        where: { id }, select: { closedAt: true, variance: true, review: { select: { shiftId: true } } },
      });
      if (!shift?.closedAt || !shift.variance || shift.variance.isZero())
        throw new BookingError("Only closed shifts with a cash difference need review.");
      if (shift.review) throw new BookingError("This shift has already been reviewed.");

      await tx.cashierShiftReview.create({ data: { shiftId: id, reviewedById: actor.id, note } });
      await logEvent(tx, actor.id, "CASHIER_SHIFT_REVIEWED", id,
        "Difference PHP " + shift.variance.toFixed(2) + " · " + note);
    });
    refresh();
    return "";
  } catch (error) {
    if (error instanceof BookingError) return error.message;
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
      return "This shift has already been reviewed.";
    return "Could not save the review. Reload the shift and check whether it was recorded.";
  }
}
