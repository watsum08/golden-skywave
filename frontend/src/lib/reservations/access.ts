import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { staffSession, requireStaff } from "@/lib/staff";
import { deskRoles } from "@/lib/staff-roles";
import { BookingError } from "./calendar";

export async function bookingActor(db: Pick<Prisma.TransactionClient, "staffSession"> = prisma) {
  const actor = await staffSession(db);
  if (!actor || actor.mustChangePassword || !deskRoles.includes(actor.level))
    throw new BookingError("Sign in with a front desk account.");
  return actor.id;
}

export function requireBookingPage() {
  return requireStaff(deskRoles);
}
