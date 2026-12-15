import type { CashierMovementKind, PaymentMethod, Prisma } from "@prisma/client";
import { BookingError } from "./reservations/calendar";

// All money actions and shift closing lock the same row.
export async function lockCashierShift(tx: Prisma.TransactionClient, required: boolean, shiftId?: string) {
  const [shift] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "CashierShift"
    WHERE "closedAt" IS NULL AND (${shiftId ?? null}::text IS NULL OR id = ${shiftId ?? null})
    FOR UPDATE
  `;
  if (!shift && required) throw new BookingError("Open a cashier shift before recording this transaction.");
  return shift?.id;
}

export async function addCashierMovement(tx: Prisma.TransactionClient, shiftId: string | undefined, movement: {
  kind: CashierMovementKind;
  method: PaymentMethod;
  amount: Prisma.Decimal;
  actorId: string;
  sourceId: string;
}) {
  if (!shiftId) return;
  await tx.cashierMovement.create({ data: { ...movement, shiftId } });
  await tx.cashierShift.update({ where: { id: shiftId }, data: { version: { increment: 1 } } });
}
