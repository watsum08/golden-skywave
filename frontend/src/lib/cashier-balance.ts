import { Prisma, type CashierMovementKind, type PaymentMethod } from "@prisma/client";

type Movement = {
  kind: CashierMovementKind;
  method: PaymentMethod;
  amount: Prisma.Decimal;
};

export function drawerTotals(openingCash: Prisma.Decimal, movements: Movement[]) {
  const zero = new Prisma.Decimal(0);
  const methods = new Map<PaymentMethod, { collected: Prisma.Decimal; refunds: Prisma.Decimal; voids: Prisma.Decimal }>();
  let depositTaken = zero;
  let depositReturned = zero;
  let depositForfeited = zero;

  for (const movement of movements) {
    switch (movement.kind) {
      case "DEPOSIT_TAKEN": depositTaken = depositTaken.plus(movement.amount); break;
      case "DEPOSIT_RETURNED": depositReturned = depositReturned.plus(movement.amount); break;
      case "DEPOSIT_FORFEITED": depositForfeited = depositForfeited.plus(movement.amount); break;
      default: {
        const totals = methods.get(movement.method) ?? { collected: zero, refunds: zero, voids: zero };
        if (movement.kind === "PAYMENT") totals.collected = totals.collected.plus(movement.amount);
        else if (movement.kind === "REFUND") totals.refunds = totals.refunds.plus(movement.amount);
        else totals.voids = totals.voids.plus(movement.amount);
        methods.set(movement.method, totals);
      }
    }
  }

  const cash = methods.get("CASH") ?? { collected: zero, refunds: zero, voids: zero };
  const expectedCash = openingCash.plus(cash.collected).minus(cash.voids).minus(cash.refunds)
    .plus(depositTaken).minus(depositReturned);
  return { expectedCash, cash, methods, depositTaken, depositReturned, depositForfeited };
}
