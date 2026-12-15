"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { addCashierMovement, lockCashierShift } from "@/lib/cashier-shifts";
import { staffSession, logEvent } from "@/lib/staff";
import { supervisors, deskRoles } from "@/lib/staff-roles";
import { bookingActor } from "@/lib/reservations/access";
import { BookingError } from "@/lib/reservations/calendar";
import { inventoryTransaction } from "@/lib/reservations/inventory";

export async function changeDeposit(_: string, form: FormData) {
  const read = (key: string) => String(form.get(key) ?? "").trim();
  const checkInId = read("checkInId");
  const operation = read("operation");
  try {
    const user = await bookingActor();
    await inventoryTransaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "CheckIn" WHERE id = ${checkInId} FOR UPDATE`;
      const actor = await staffSession(tx);
      if (!actor || actor.id !== user || actor.mustChangePassword || !deskRoles.includes(actor.level))
        throw new BookingError("Sign in again to manage deposits.");
      const stay = await tx.checkIn.findUnique({
        where: { id: checkInId },
        select: { status: true, guests: { select: { id: true } }, _count: { select: { deposits: true } } },
      });
      if (stay?.status !== "CHECKED_IN") throw new BookingError("Open an in-house stay to manage deposits.");
      // Make a concurrent checkout retry if it read an older deposit list.
      await tx.checkIn.update({ where: { id: checkInId }, data: { updatedById: user } });
      if (operation === "TAKE") {
        const lockNumber = read("lockNumber").toUpperCase();
        const guestEntryId = read("guestEntryId");
        if (!/^[A-Z0-9-]{1,32}$/.test(lockNumber) || !stay.guests.some(g => g.id === guestEntryId))
          throw new BookingError("Select a guest on this stay and enter the lock number.");
        if (String(stay._count.deposits) !== read("version"))
          throw new BookingError("The deposit list changed. Reload before taking another deposit.");
        const shiftId = await lockCashierShift(tx, true);
        const deposit = await tx.lockerDeposit.create({ data: { checkInId, guestEntryId, lockNumber, takenById: user, amount: 100 } });
        await addCashierMovement(tx, shiftId, {
          kind: "DEPOSIT_TAKEN", method: "CASH", amount: deposit.amount, actorId: user, sourceId: deposit.id,
        });
        await logEvent(tx, user, "LOCK_DEPOSIT_TAKEN", checkInId, "Lock " + lockNumber + " · PHP 100 cash");
        return;
      }
      if (operation !== "RETURNED" && operation !== "LOST") throw new BookingError("Choose a deposit action.");
      const reason = operation === "LOST" ? read("reason") : null;
      if (operation === "LOST" && (!supervisors.includes(actor.level) || !reason || reason.length > 250))
        throw new BookingError("A manager must record why the lock is lost.");
      const where = { id: read("depositId"), checkInId, status: "HELD" };
      const held = await tx.lockerDeposit.findUnique({ where, select: { id: true, amount: true, lockNumber: true } });
      if (!held) throw new BookingError("This deposit is no longer held. Do not return cash twice.");
      const shiftId = await lockCashierShift(tx, operation === "RETURNED");
      const changed = await tx.lockerDeposit.updateMany({
        where, data: { status: operation, reason, closedAt: new Date(), closedById: user },
      });
      if (changed.count !== 1) throw new BookingError("Reload and review the deposit.");
      await addCashierMovement(tx, shiftId, {
        kind: operation === "RETURNED" ? "DEPOSIT_RETURNED" : "DEPOSIT_FORFEITED",
        method: "CASH", amount: held.amount, actorId: user, sourceId: held.id,
      });
      await logEvent(tx, user, "LOCK_DEPOSIT_" + operation, checkInId,
        "Lock " + held.lockNumber + " · PHP 100" + (reason ? " · " + reason : " cash returned"));
    });
  } catch (error) {
    if (error instanceof BookingError) return error.message;
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
      return "This lock already has an open deposit.";
    return "Could not confirm the deposit change. Reload and review the record before handling cash.";
  }
  revalidatePath("/check-ins/" + checkInId);
  revalidatePath("/activity");
  revalidatePath("/cashier");
  revalidatePath("/");
  return "";
}
