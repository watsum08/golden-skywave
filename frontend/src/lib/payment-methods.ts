import type { PaymentMethod } from "@prisma/client";

export const paymentLabels = {
  CASH: "Cash",
  CREDIT_CARD: "Credit card",
  GCASH: "GCash",
  BOOKING_COM_PREPAID: "Booking.com prepaid",
  AGODA_PREPAID: "Agoda prepaid",
  KEYCARD_DEPOSIT: "Security deposit applied",
} satisfies Record<PaymentMethod, string>;

export function isOtaPrepayment(method: string) {
  return method === "BOOKING_COM_PREPAID" || method === "AGODA_PREPAID";
}

export function canRecordOtaPrepayment(
  status: string, reserved: boolean, paidCount: number, correctionCount: number, lines: { kind: string }[],
) {
  return reserved && paidCount === 0 && (status === "PENDING_PAYMENT" ||
    (status === "CHECKED_IN" && correctionCount > 0 && lines.length === 1 && lines[0].kind === "ROOM"));
}
