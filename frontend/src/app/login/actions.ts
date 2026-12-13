"use server";

import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { hashPassword, validPassword, verifyPassword } from "@/lib/password";
import { digest, logEvent, sessionCookie, sessionHours, staffSession } from "@/lib/staff";
import { idleMs } from "@/lib/staff-roles";

const failure = "Sign-in failed. Check your email and password. After five failed attempts, wait 15 minutes.";

export async function signIn(_: string, form: FormData) {
  const email = String(form.get("email") || "").trim().toLowerCase();
  const password = String(form.get("password") || "");
  if (!email || email.length > 254 || !password || password.length > 256) return failure;
  const user = await prisma.user.findUnique({ where: { email } });
  const now = Date.now();
  if (user?.lockedUntil && +user.lockedUntil > now) return failure;
  const valid = await verifyPassword(password, user?.active ? user.password : "");
  if (!user?.active || user.level === "VIEWER" || !valid) {
    if (user?.active) {
      await prisma.$transaction(async tx => {
        const updated = await tx.user.update({
          where: { id: user.id }, data: { failedLogins: { increment: 1 } }, select: { failedLogins: true },
        });
        if (updated.failedLogins >= 5) {
          await tx.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: new Date(now + idleMs) } });
        }
        await logEvent(tx, user.id, "LOGIN_FAILED");
      });
    }
    return failure;
  }
  const token = randomBytes(32).toString("hex");
  const jar = await cookies();
  const old = jar.get(sessionCookie)?.value;
  const expiresAt = new Date(now + sessionHours * 3600000);
  const success = await prisma.$transaction(async tx => {
    const updated = await tx.user.updateMany({
      where: { id: user.id, password: user.password, active: true, level: user.level,
        OR: [{ lockedUntil: null }, { lockedUntil: { lte: new Date(now) } }] },
      data: { failedLogins: 0, lockedUntil: null },
    });
    if (updated.count !== 1) return false;
    await tx.staffSession.deleteMany({ where: { OR: [
      { expiresAt: { lte: new Date(now) } }, { lastActive: { lte: new Date(now - idleMs) } },
      ...(old ? [{ tokenHash: digest(old) }] : []),
    ] } });
    await tx.staffSession.create({ data: { userId: user.id, tokenHash: digest(token), expiresAt } });
    await logEvent(tx, user.id, "SIGNED_IN");
    return true;
  });
  if (!success) return failure;
  jar.set(sessionCookie, token, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production",
    path: "/", expires: expiresAt });
  revalidatePath("/", "layout");
  redirect(user.mustChangePassword ? "/account" : user.level === "HOUSEKEEPING" ? "/housekeeping" : "/");
}

export async function signOut() {
  const jar = await cookies();
  const token = jar.get(sessionCookie)?.value;
  if (token) {
    const actor = await staffSession();
    await prisma.$transaction(async tx => {
      await tx.staffSession.deleteMany({ where: { tokenHash: digest(token) } });
      if (actor) await logEvent(tx, actor.id, "SIGNED_OUT");
    });
  }
  jar.delete(sessionCookie);
  revalidatePath("/", "layout");
  redirect("/login");
}

export async function changePassword(_: string, form: FormData) {
  const actor = await staffSession();
  if (!actor) redirect("/login");
  const next = String(form.get("next") || "");
  const current = String(form.get("password") || "");
  if (!validPassword(next) || next !== form.get("repeat") || current === next)
    return "Choose a different password of 15–256 characters and repeat it exactly.";
  const user = await prisma.user.findUniqueOrThrow({ where: { id: actor.id } });
  if (!await verifyPassword(current, user.password)) return "Current password is incorrect.";
  const password = await hashPassword(next);
  await prisma.$transaction(async tx => {
    await tx.user.update({ where: { id: actor.id, active: true, password: user.password },
      data: { password, mustChangePassword: false, failedLogins: 0, lockedUntil: null } });
    await tx.staffSession.deleteMany({ where: { userId: actor.id } });
    await logEvent(tx, actor.id, "PASSWORD_CHANGED");
  });
  (await cookies()).delete(sessionCookie);
  revalidatePath("/", "layout");
  redirect("/login?changed=1");
}
