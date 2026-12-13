"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { hashPassword } from "@/lib/password";
import { staffSession, logEvent } from "@/lib/staff";
import { assignableRoles } from "@/lib/staff-roles";

const staffRole = z.enum(assignableRoles);
const create = z.object({
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().min(1).max(80),
  email: z.email().max(254).toLowerCase(),
  level: staffRole,
});
type Result = { message?: string; temporary?: string };

export async function manageStaff(_: Result, form: FormData): Promise<Result> {
  const actor = await staffSession();
  if (!actor || actor.mustChangePassword || actor.level !== "ADMIN") return { message: "Administrator access required." };
  const operation = String(form.get("operation"));
  const id = String(form.get("id") || "");
  if (id === actor.id) return { message: "Use Change password for your own account." };
  const data = create.safeParse(Object.fromEntries(form));
  const level = staffRole.safeParse(form.get("level"));
  if ((operation === "create" || operation === "role") && form.get("level") === "ADMIN")
    return { message: "Administrator access cannot be assigned here." };
  if (operation === "create" ? !data.success : !id || !["role", "reset", "enable", "disable", "remove"].includes(operation))
    return { message: "Check the staff details and try again." };
  if (operation === "role" && !level.success) return { message: "Select a role." };
  const temporary = ["create", "reset", "enable"].includes(operation) ? randomBytes(18).toString("base64url") : undefined;
  const credentials = temporary ? { password: await hashPassword(temporary), mustChangePassword: true,
    failedLogins: 0, lockedUntil: null } : null;
  try {
    await prisma.$transaction(async tx => {
      const admin = await staffSession(tx);
      if (admin?.level !== "ADMIN" || admin.id !== actor.id || admin.mustChangePassword) throw new Error();
      if (operation === "create" && data.success && credentials) {
        const user = await tx.user.create({ data: { ...data.data, ...credentials, active: true } });
        await logEvent(tx, actor.id, "STAFF_CREATED", user.id, user.level);
        return;
      }
      const target = await tx.user.findUniqueOrThrow({
        where: { id }, select: { id: true, level: true, active: true, removedAt: true },
      });
      if (target.id === actor.id || target.level === "ADMIN" || target.removedAt ||
          (["reset", "disable"].includes(operation) && !target.active) ||
          (operation === "enable" && (target.active || target.level === "VIEWER"))) throw new Error();
      await tx.user.update({ where: { id, level: { not: "ADMIN" }, removedAt: null }, data: {
        ...(operation === "role" && level.success && { level: level.data }),
        ...(operation === "disable" && { active: false }),
        ...(operation === "remove" && {
          removedAt: new Date(), active: false, email: null, password: null,
          failedLogins: 0, lockedUntil: null, mustChangePassword: false,
        }),
        ...(credentials && { ...credentials, active: true }),
      } });
      await tx.staffSession.deleteMany({ where: { userId: id } });
      if (operation === "remove") {
        await logEvent(tx, actor.id, "STAFF_REMOVED", id, target.level);
      } else {
        await logEvent(tx, actor.id, "STAFF_" + operation.toUpperCase(), id, operation === "role" ? level.data : undefined);
      }
    }, { isolationLevel: "Serializable" });
    revalidatePath("/staff");
    return { message: operation === "remove" ? "Account removed." : "Account updated.", temporary };
  } catch {
    return { message: "Could not update account. Check the email, account status and role, then retry." };
  }
}
