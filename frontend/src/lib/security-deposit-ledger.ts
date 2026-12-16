import type { Prisma } from "@prisma/client";
import { addCashierMovement } from "./cashier-shifts";
import { keycardDepositRate } from "./keycard-deposit";
import { logEvent } from "./staff";

export async function recordSecurityDeposit(tx: Prisma.TransactionClient, {
  checkInId, guestEntryId, actorId, shiftId,
}: { checkInId: string; guestEntryId: string | null; actorId: string; shiftId: string | undefined }) {
  const deposit = await tx.keycardDeposit.create({ data: {
    checkInId, guestEntryId, amount: guestEntryId ? keycardDepositRate.dorm : keycardDepositRate.private,
    takenById: actorId,
  } });
  await addCashierMovement(tx, shiftId, {
    kind: "DEPOSIT_TAKEN", method: "CASH", amount: deposit.amount, actorId, sourceId: deposit.id,
  });
  await logEvent(tx, actorId, "SECURITY_DEPOSIT_TAKEN", checkInId, "PHP " + deposit.amount.toFixed(2) + " cash");
}
