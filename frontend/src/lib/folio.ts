import type { Prisma, CheckInGuest } from "@prisma/client";

export function guestBenefit(guest: Pick<CheckInGuest,
  "seniorDiscountEligible" | "seniorCitizenIdExpiresOn" | "pwdVerifiedAt" | "pwdExpiresOn">, day: Date) {
  if (guest.seniorDiscountEligible && guest.seniorCitizenIdExpiresOn && guest.seniorCitizenIdExpiresOn >= day) return "senior" as const;
  if (guest.pwdVerifiedAt && guest.pwdExpiresOn && guest.pwdExpiresOn >= day) return "pwd" as const;
  return null;
}

export function outstanding(total: Prisma.Decimal, paid: { amount: Prisma.Decimal }[]) {
  return paid.reduce((balance, payment) => balance.minus(payment.amount), total);
}

export function chargeIds(lines: { id: string }[]) {
  return lines.map(line => line.id).sort().join(",");
}

export const folioQuery = {
  include: { postedBy: { select: { firstName: true, lastName: true } } },
  orderBy: [{ postedAt: "asc" }, { id: "asc" }],
} satisfies Prisma.CheckIn$folioLinesArgs;
