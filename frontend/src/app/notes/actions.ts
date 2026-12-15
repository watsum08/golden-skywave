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
import { logEvent } from "@/lib/staff";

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
  revalidatePath(notesPath(kind, targetId));
  revalidatePath("/activity");
  return { requestId: randomUUID(), saved: true };
}
