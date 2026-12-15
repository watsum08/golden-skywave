import { Prisma, type CashierMovementKind, type FolioLine, type PaymentMethod, type PaymentStatus } from "@prisma/client";
import { isOtaPrepayment } from "./payment-methods";
import { dateOnly } from "./reservations/calendar";

export function cebuBusinessDay(day: string) {
  dateOnly(day);
  const start = new Date(day + "T00:00:00+08:00");
  return { start, end: new Date(+start + 86_400_000) };
}

export const salesLineSelect = {
  id: true, checkInId: true, kind: true, taxMode: true, amount: true, vat: true, exempt: true,
  seniorDiscount: true, pwdDiscount: true, walkInDiscount: true, vatRemoved: true,
} as const satisfies Prisma.FolioLineSelect;
type Line = Pick<FolioLine, keyof typeof salesLineSelect>;

type Payment = {
  id: string; checkInId: string; receiptNumber: string; amount: Prisma.Decimal; method: PaymentMethod;
  paidAt: Date; status: PaymentStatus; folioLines: Line[];
  correction: { kind: PaymentStatus; createdAt: Date; originalLineIds: string[] } | null;
};
type EntryKind = "PAYMENT" | "REFUND" | "VOID";
type PaymentMovement = { kind: CashierMovementKind; sourceId: string; shiftId: string };

const zero = new Prisma.Decimal(0);
const totals = () => ({
  amount: zero, vatable: zero, vat: zero, exempt: zero, nonVat: zero, unclassified: zero,
  senior: zero, pwd: zero, direct: zero, vatRemoved: zero,
});
type Totals = ReturnType<typeof totals>;
const totalKeys = Object.keys(totals()) as (keyof Totals)[];

function breakdown(amount: Prisma.Decimal, lines: Line[]) {
  const result = totals();
  result.amount = amount;
  if (!lines.length || !lines.reduce((sum, line) => sum.plus(line.amount), zero).eq(amount)) {
    result.unclassified = amount;
    return result;
  }
  for (const line of lines) {
    result.senior = result.senior.plus(line.seniorDiscount);
    result.pwd = result.pwd.plus(line.pwdDiscount);
    result.direct = result.direct.plus(line.walkInDiscount);
    result.vatRemoved = result.vatRemoved.plus(line.vatRemoved);
    if (line.kind === "LEGACY" || line.taxMode === "UNCONFIRMED") {
      result.unclassified = result.unclassified.plus(line.amount);
      continue;
    }
    result.exempt = result.exempt.plus(line.exempt);
    result.vat = result.vat.plus(line.vat);
    const base = line.amount.minus(line.exempt).minus(line.vat);
    if (line.taxMode === "NON_VAT") result.nonVat = result.nonVat.plus(base);
    else result.vatable = result.vatable.plus(base);
  }
  return result;
}

export function dailySales(day: ReturnType<typeof cebuBusinessDay>, payments: Payment[], originalLines: Line[], movements: PaymentMovement[]) {
  const originalById = new Map(originalLines.map(line => [line.id, line]));
  const shiftByEntry = new Map(movements.map(movement => [movement.kind + ":" + movement.sourceId, movement.shiftId]));
  const withinDay = (date: Date) => date >= day.start && date < day.end;
  const byKind = { PAYMENT: totals(), REFUND: totals(), VOID: totals() };
  const byMethod = new Map<PaymentMethod, Record<EntryKind, Prisma.Decimal>>();
  const entries = [];
  let missingCorrections = 0;

  for (const payment of payments) {
    const correction = payment.correction;
    // Corrections release lines for future settlement. The audit keeps the original IDs.
    const lines = correction ? correction.originalLineIds.flatMap(id => {
      const line = originalById.get(id);
      return line?.checkInId === payment.checkInId ? [line] : [];
    }) : payment.folioLines;
    const detail = breakdown(payment.amount, correction && lines.length !== correction.originalLineIds.length ? [] : lines);
    const events: { kind: EntryKind; time: Date }[] = [];
    if (withinDay(payment.paidAt)) {
      events.push({ kind: "PAYMENT", time: payment.paidAt });
      if (payment.status !== "PAID" && !correction) missingCorrections++;
    }
    if (correction && correction.kind !== "PAID" && withinDay(correction.createdAt)) {
      events.push({ kind: correction.kind === "REFUNDED" ? "REFUND" : "VOID", time: correction.createdAt });
    }
    for (const { kind, time } of events) {
      const bucket = byKind[kind];
      for (const key of totalKeys) bucket[key] = bucket[key].plus(detail[key]);
      const methods = byMethod.get(payment.method) ?? { PAYMENT: zero, REFUND: zero, VOID: zero };
      methods[kind] = methods[kind].plus(payment.amount);
      byMethod.set(payment.method, methods);
      entries.push({ kind, time, payment, detail, shiftId: shiftByEntry.get(kind + ":" + payment.id) });
    }
  }
  const net = totals();
  for (const key of totalKeys) net[key] = byKind.PAYMENT[key].minus(byKind.REFUND[key]).minus(byKind.VOID[key]);
  let deskNet = zero;
  let otaNet = zero;
  for (const [method, amount] of byMethod) {
    const netAmount = amount.PAYMENT.minus(amount.REFUND).minus(amount.VOID);
    if (isOtaPrepayment(method)) otaNet = otaNet.plus(netAmount);
    else deskNet = deskNet.plus(netAmount);
  }
  entries.sort((a, b) => +a.time - +b.time || a.payment.id.localeCompare(b.payment.id) || a.kind.localeCompare(b.kind));
  return { entries, byKind, byMethod, net, deskNet, otaNet, missingCorrections };
}
