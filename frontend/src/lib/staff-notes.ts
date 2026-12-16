import type { UserLevel } from "@prisma/client";
import { addStaffNote, removeStaffNote } from "@/app/notes/actions";
import { notesPath, noteTargets, type NoteTarget } from "@/lib/note-targets";
import { prisma } from "@/lib/prisma";
import { supervisors } from "@/lib/staff-roles";

const pageSize = 12;

export async function loadStaffNotes({ kind, id, page: requestedPage, legacyNote, level }: {
  kind: NoteTarget; id: string; page?: string; legacyNote?: string | null; level?: UserLevel;
}) {
  const page = Math.min(10000, Math.max(1, Number.parseInt(requestedPage ?? "1", 10) || 1));
  const target = noteTargets[kind];
  const notes = await prisma.staffNote.findMany({
    where: { [target.field]: id },
    select: { id: true, body: true, createdAt: true, author: { select: { firstName: true, lastName: true } } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * pageSize, take: pageSize + 1,
  });
  return {
    label: target.label, path: notesPath(kind, id), page, legacyNote,
    notes: notes.slice(0, pageSize), hasOlder: notes.length > pageSize,
    saveAction: addStaffNote.bind(null, kind, id),
    removeAction: kind !== "stay" && level && supervisors.includes(level) ? removeStaffNote.bind(null, kind, id) : undefined,
  };
}
