import type { Prisma } from "@prisma/client";
import { cents, money } from "./billing";
import { lostKeycardFee } from "./billing-catalog";
import { outstanding } from "./folio";

export const keycardDepositRate = { private: "1000.00", dorm: "500.00" } as const;

export function securityDepositAmount(dorm: boolean, guests: number) {
  return dorm ? money(cents(keycardDepositRate.dorm) * guests) : keycardDepositRate.private;
}

export function refundableKeycardDeposit(deposit: {
  amount: Prisma.Decimal;
  payments: { amount: Prisma.Decimal }[];
}) {
  return outstanding(deposit.amount, deposit.payments);
}

export function canApplyKeycardDeposit(deposit: {
  guestEntryId: string | null;
  returnedAt: Date | null;
  amount: Prisma.Decimal;
  payments: { amount: Prisma.Decimal }[];
}, line: {
  catalogCode: string | null;
  beneficiaryId: string | null;
  paymentId: string | null;
  amount: Prisma.Decimal;
}) {
  return !deposit.returnedAt && !line.paymentId && line.catalogCode === lostKeycardFee.code &&
    !!line.beneficiaryId && (!deposit.guestEntryId || deposit.guestEntryId === line.beneficiaryId) &&
    line.amount.eq(lostKeycardFee.rate) && refundableKeycardDeposit(deposit).gte(line.amount);
}
