import type { UserLevel } from "@prisma/client";

export const deskRoles: readonly UserLevel[] = ["RECEPTIONIST", "MANAGER", "ADMIN"];
export const supervisors: readonly UserLevel[] = ["ADMIN", "MANAGER"];
export const assignableRoles = ["RECEPTIONIST", "MANAGER", "HOUSEKEEPING"] as const satisfies readonly UserLevel[];
export const idleMs = 15 * 60 * 1000;
