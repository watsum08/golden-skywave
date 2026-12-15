"use server";

import { revalidatePath } from "next/cache";
import sharp from "sharp";
import { z } from "zod";
import { activeBeds, bedInventory, openTasks, refreshRoomStatus } from "@/lib/housekeeping";
import { logEvent, staffSession } from "@/lib/staff";
import { deskRoles } from "@/lib/staff-roles";
import { inventoryTransaction, lockRooms } from "@/lib/reservations/inventory";
import { BookingError } from "@/lib/reservations/calendar";

const input = z.object({
  roomId: z.string().min(1).max(100),
  operation: z.enum(["assign", "start", "finish", "approve", "return", "request", "report", "block", "resolve"]),
  itemId: z.string().min(1).max(100).optional(),
  version: z.coerce.number().int().positive().optional(),
  assignee: z.string().max(100).optional(),
  bed: z.coerce.number().int().nonnegative().optional(),
  note: z.string().trim().max(600).optional(),
});
const stale = "This item changed. Refresh and try again.";

async function preparePhoto(file: FormDataEntryValue | null) {
  if (!file || (file instanceof File && !file.size)) return null;
  if (!(file instanceof File) || file.size > 800000)
    throw new BookingError("Please attach a smaller photo.");
  try {
    const image = sharp(await file.arrayBuffer(), { limitInputPixels: 10000000 });
    if (!["jpeg", "webp", "png"].includes((await image.metadata()).format ?? "")) throw Error();
    return new Uint8Array(await image.rotate().resize(1000, 1000, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 75 }).toBuffer());
  } catch {
    throw new BookingError("Use a JPEG, PNG or WebP photo.");
  }
}

export async function updateHousekeeping(_: string, form: FormData): Promise<string> {
  try {
    const actor = await staffSession();
    if (!actor || actor.mustChangePassword) throw new BookingError("Please sign in again.");
    const parsed = input.safeParse(Object.fromEntries(form));
    if (!parsed.success) throw new BookingError("Check your entry and try again.");
    const { operation, roomId, itemId: id, version, assignee, note, bed } = parsed.data;
    const photo = operation === "report" ? await preparePhoto(form.get("photo")) : null;
    await inventoryTransaction(async tx => {
      await lockRooms(tx, [roomId]);
      const employee = await staffSession(tx);
      if (employee?.id !== actor.id || employee.mustChangePassword) throw new BookingError("Please sign in again.");
      const desk = deskRoles.includes(employee.level);
      if (!desk && !["start", "finish", "report"].includes(operation))
        throw new BookingError("Front desk access required.");
      const room = await tx.room.findUniqueOrThrow({ where: { id: roomId }, select: {
        roomNumber: true, type: true, status: true, capacityAdults: true, capacityChildren: true,
        checkIns: activeBeds, cleaningTasks: openTasks,
      } });
      if (!room.capacityAdults && !room.capacityChildren) throw new BookingError("Storage is excluded.");
      const audit = (unit = 0, detail?: string) => logEvent(tx, actor.id, "HOUSEKEEPING_" + operation.toUpperCase(),
        "Room " + room.roomNumber + (unit ? " · Bed " + unit : ""), detail);

      if (operation === "report") {
        if (!note) throw new BookingError("Describe the problem.");
        await tx.maintenanceReport.create({ data: { roomId, reporterId: employee.id, note, photo } });
        await audit(0, note);
        return;
      }
      if (operation === "block" || operation === "resolve") {
        if (!id) throw new BookingError(stale);
        const report = await tx.maintenanceReport.findUnique({ where: { id, roomId, resolvedAt: null },
          select: { blocksRoom: true, note: true } });
        if (!report) throw new BookingError(stale);
        if (operation === "block") {
          if (["MAINTENANCE", "OUT_OF_ORDER"].includes(room.status) ||
            (room.type === "DORM" && room.status === "CLEANING")) throw new BookingError("Room already blocked.");
          await tx.maintenanceReport.update({ where: { id }, data: { blocksRoom: true } });
          await tx.room.update({ where: { id: roomId }, data: { status: "MAINTENANCE" } });
        } else {
          await tx.maintenanceReport.update({ where: { id }, data: { resolvedAt: new Date(), photo: null } });
          if (report.blocksRoom) await refreshRoomStatus(tx, roomId, true);
        }
        await audit(0, operation === "resolve" && note ? `Issue: ${report.note}\nFix: ${note}` : report.note);
        return;
      }
      if (operation === "request") {
        const vacant = room.type === "DORM" ? bedInventory(room).ready :
          !room.checkIns.length && !room.cleaningTasks.length ? [0] : [];
        if (bed === undefined || !vacant.includes(bed)) throw new BookingError("Choose a vacant room or bed.");
        await tx.cleaningTask.create({ data: { roomId, bedNumber: bed } });
        await refreshRoomStatus(tx, roomId);
        await audit(bed);
        return;
      }
      if (!id || !version) throw new BookingError(stale);
      const task = await tx.cleaningTask.findUnique({ where: { id, roomId, version } });
      if (!task || task.stage === "READY") throw new BookingError(stale);
      const where = { id, version };
      const next = version + 1;
      const now = new Date();
      if (operation === "assign") {
        if (task.stage === "INSPECTION") throw new BookingError(stale);
        const worker = assignee ? await tx.user.findUnique({
          where: { id: assignee, active: true, level: "HOUSEKEEPING" }, select: { firstName: true, lastName: true },
        }) : null;
        if (assignee && !worker) throw new BookingError("Choose an active housekeeper.");
        await tx.cleaningTask.update({ where, data: { version: next, assigneeId: assignee || null,
          stage: "NEEDED", startedAt: null } });
        await audit(task.bedNumber, worker ? worker.firstName + " " + worker.lastName : "Unassigned");
        return;
      }
      if (!desk && task.assigneeId && task.assigneeId !== employee.id)
        throw new BookingError("This task belongs to another employee.");
      let cleanerName: string | undefined;
      if (operation === "start" && task.stage === "NEEDED") {
        const cleanerId = desk ? assignee || task.assigneeId : employee.id;
        if (!cleanerId) throw new BookingError("Select the housekeeper who is starting this cleaning.");
        const cleaner = desk ? await tx.user.findUnique({
          where: { id: cleanerId, active: true, level: "HOUSEKEEPING" },
          select: { firstName: true, lastName: true },
        }) : employee;
        if (!cleaner) throw new BookingError("Choose an active housekeeper.");
        cleanerName = [cleaner.firstName, cleaner.lastName].filter(Boolean).join(" ");
        await tx.cleaningTask.update({ where, data: { version: next, stage: "CLEANING",
          startedAt: now, assigneeId: cleanerId } });
      } else if (operation === "finish" && task.stage === "CLEANING") {
        if (task.assigneeId) {
          const cleaner = await tx.user.findUnique({
            where: { id: task.assigneeId }, select: { firstName: true, lastName: true },
          });
          if (cleaner) cleanerName = [cleaner.firstName, cleaner.lastName].filter(Boolean).join(" ");
        }
        await tx.cleaningTask.update({ where, data: { version: next, stage: "INSPECTION", finishedAt: now } });
      } else if (operation === "return" && task.stage === "INSPECTION") {
        await tx.cleaningTask.update({ where, data: { version: next, stage: "NEEDED", startedAt: null, finishedAt: null } });
      } else if (operation === "approve" && task.stage === "INSPECTION") {
        await tx.cleaningTask.update({ where, data: { version: next, stage: "READY", readyAt: now } });
        await refreshRoomStatus(tx, roomId);
      } else throw new BookingError(stale);
      await audit(task.bedNumber, cleanerName ? "Housekeeper " + cleanerName : undefined);
    });
    for (const path of ["/housekeeping", "/rooms", "/", "/check-ins/new", "/activity"]) revalidatePath(path);
    revalidatePath("/reservations", "layout");
    return "";
  } catch (err) {
    return err instanceof BookingError ? err.message : "Could not save. Refresh the queue and retry.";
  }
}
