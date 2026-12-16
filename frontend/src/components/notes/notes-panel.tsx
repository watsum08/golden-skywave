import { randomUUID } from "node:crypto";
import Link from "@/components/layout/link";
import { NoteForm, RemoveNoteForm, type NoteFormState } from "./note-form";

const noteTime = new Intl.DateTimeFormat("en-PH", {
  timeZone: "Asia/Manila", dateStyle: "medium", timeStyle: "short",
});

type Note = {
  id: string;
  body: string;
  createdAt: Date;
  author: { firstName: string; lastName: string };
};

export function NotesPanel({ label, notes, page, path, hasOlder, legacyNote, saveAction, removeAction }: {
  label: string;
  notes: Note[];
  page: number;
  path: string;
  hasOlder: boolean;
  legacyNote?: string | null;
  saveAction: (state: NoteFormState, form: FormData) => Promise<NoteFormState>;
  removeAction?: (state: string, form: FormData) => Promise<string>;
}) {
  const href = (target: number) => path + (target === 1 ? "" : "?notesPage=" + target) + "#staff-notes";
  return <section id="staff-notes" aria-labelledby="staff-notes-title"
    className="scroll-mt-32 space-y-4 rounded-xl border bg-card p-5 print:hidden">
    <h2 id="staff-notes-title" className="text-lg font-semibold">{label}</h2>
    {page === 1 && <NoteForm requestId={randomUUID()} saveAction={saveAction} />}

    {notes.length > 0 && <ol className="divide-y border-t">
      {notes.map(note => (
        <li key={note.id} className="space-y-1.5 py-3 text-sm">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <div className="flex flex-1 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <p className="font-medium">{note.author.firstName} {note.author.lastName}</p>
              <time dateTime={note.createdAt.toISOString()} className="text-xs text-muted-foreground">
                {noteTime.format(note.createdAt)} Cebu
              </time>
            </div>
            {removeAction && <RemoveNoteForm noteId={note.id} removeAction={removeAction} />}
          </div>
          <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{note.body}</p>
        </li>
      ))}
    </ol>}
    {legacyNote?.trim() && page === 1 && (
      <div className="space-y-1 border-t pt-3 text-sm">
        <p className="font-medium">Earlier stay note</p>
        <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{legacyNote}</p>
      </div>
    )}
    {!notes.length && !(page === 1 && legacyNote?.trim()) && (
      <p className="text-sm text-muted-foreground">{page > 1 ? "No notes on this page." : "No notes yet."}</p>
    )}
    {(page > 1 || hasOlder) && <nav aria-label="Note history" className="flex gap-4 text-sm text-primary">
      {page > 1 && <Link href={href(page - 1)} className="hover:underline">Newer notes</Link>}
      {hasOlder && <Link href={href(page + 1)} className="hover:underline">Older notes</Link>}
    </nav>}
  </section>;
}
