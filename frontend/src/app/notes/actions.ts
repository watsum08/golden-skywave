"use server";

import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { NoteFormState } from "@/components/notes/note-form";
import { bookingActor } from "@/lib/reservations/access";
import { BookingError } from "@/lib/reservations/calendar";
import { inventoryTransaction } from "@/lib/reservations/inventory";
import { type NoteTarget, notesPath, noteTargets } from "@/lib/note-targets";
import { logEvent, staffSession } from "@/lib/staff";
import { supervisors } from "@/lib/staff-roles";

const removalEventId = (id: string) => "note-removal:" + id.toLowerCase();
const cebuTime = new Intl.DateTimeFormat("en-PH", {
  timeZone: "Asia/Manila", dateStyle: "medium", timeStyle: "medium",
});

function revalidateNoteViews(kind: NoteTarget, targetId: string) {
  revalidatePath(notesPath(kind, targetId));
  if (kind === "room") revalidatePath("/rooms");
  if (kind === "guest") revalidatePath("/check-ins/[checkInId]", "page");
  revalidatePath("/activity");
}

export async function addStaffNote(kind: NoteTarget, targetId: string, state: NoteFormState,
  form: FormData): Promise<NoteFormState> {
  const retry = (error: string) => ({ requestId: state.requestId, error });
  const request = z.uuid().safeParse(form.get("requestId"));
  const text = z.string().trim().min(1).max(1500).safeParse(form.get("body"));
  if (!request.success) return retry("Reload the notes and try again.");
  if (!text.success) return retry("Enter a note of up to 1,500 characters.");
  if (!Object.hasOwn(noteTargets, kind) || typeof targetId !== "string" || !/^[\w-]{1,100}$/.test(targetId))
    return retry("This note record was not found.");
  const target = noteTargets[kind];

  try {
    await inventoryTransaction(async tx => {
      const authorId = await bookingActor(tx);
      const prior = await tx.staffNote.findUnique({ where: { id: request.data } });
      if (prior) {
        if (prior.authorId !== authorId || prior[target.field] !== targetId || prior.body !== text.data)
          throw new BookingError("This form was already used. Reload to add another note.");
        return;
      }

      const removed = await tx.staffEvent.findUnique({
        where: { id: removalEventId(request.data) }, select: { id: true },
      });
      if (removed) throw new BookingError("This note was removed. Reload to add another note.");

      await tx.staffNote.create({
        data: { id: request.data, body: text.data, authorId, [target.field]: targetId },
      });
      await logEvent(tx, authorId, target.event, targetId, "Note " + request.data);
    }, true);
  } catch (error) {
    if (error instanceof BookingError) return retry(error.message);
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003")
      return retry("This note record was not found.");
    return retry("Could not save the note. Try again from this form.");
  }
  revalidateNoteViews(kind, targetId);
  return { requestId: randomUUID(), saved: true };
}

export async function removeStaffNote(kind: NoteTarget, targetId: string, _state: string, form: FormData): Promise<string> {
  const noteId = z.uuid().safeParse(form.get("noteId"));
  if ((kind !== "guest" && kind !== "room") || typeof targetId !== "string" || !/^[\w-]{1,100}$/.test(targetId) ||
      !noteId.success) return "This note record was not found.";

  const target = noteTargets[kind];
  try {
    await inventoryTransaction(async tx => {
      const actor = await staffSession(tx);
      if (!actor || actor.mustChangePassword || !supervisors.includes(actor.level))
        throw new BookingError("Only managers and admins can remove notes.");

      const note = await tx.staffNote.delete({
        where: { id: noteId.data, [target.field]: targetId },
        select: { body: true, createdAt: true, author: { select: { firstName: true, lastName: true } } },
      });
      await tx.staffEvent.create({
        data: {
          id: removalEventId(noteId.data), actorId: actor.id, action: target.removalEvent, target: targetId,
          reason: `Original note by ${note.author.firstName} ${note.author.lastName} · ${cebuTime.format(note.createdAt)} Cebu\n\n${note.body}`,
        },
      });
    });
  } catch (error) {
    if (error instanceof BookingError) return error.message;
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025")
      return "This note is already gone or belongs to another record.";
    return "Could not remove the note. Refresh and try again.";
  }

  revalidateNoteViews(kind, targetId);
  return "";
}
