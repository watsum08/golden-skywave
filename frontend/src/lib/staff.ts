import { createHash } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { Prisma, UserLevel } from "@prisma/client";
import { prisma } from "./prisma";
import { idleMs } from "./staff-roles";
export const sessionCookie = process.env.NODE_ENV === "production" ? "__Host-gsw" : "gsw-session";
export const digest = (value: string) => createHash("sha256").update(value).digest("hex");
export const sessionHours = 12;

export async function staffSession(db: Pick<Prisma.TransactionClient, "staffSession"> = prisma) {
  const token = (await cookies()).get(sessionCookie)?.value;
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const session = await db.staffSession.findUnique({
    where: { tokenHash: digest(token) },
    select: { lastActive: true, expiresAt: true, user: { select: {
      id: true, firstName: true, lastName: true, level: true, active: true, mustChangePassword: true,
    } } },
  });
  const now = Date.now();
  if (!session?.user.active || session.user.level === "VIEWER" ||
      +session.expiresAt <= now || +session.lastActive + idleMs <= now) return null;
  return { ...session.user, tokenHash: digest(token), deadline: Math.min(+session.expiresAt, +session.lastActive + idleMs) };
}

export async function requireStaff(levels?: readonly UserLevel[]) {
  const actor = await staffSession();
  if (!actor) redirect("/login");
  if (actor.mustChangePassword) redirect("/account");
  if (levels && !levels.includes(actor.level)) redirect(actor.level === "HOUSEKEEPING" ? "/rooms" : "/");
  return actor;
}

export function logEvent(db: Pick<Prisma.TransactionClient, "staffEvent">, actorId: string | null,
  action: string, target?: string, reason?: string) {
  return db.staffEvent.create({ data: { actorId, action, target, reason } });
}
