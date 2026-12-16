"use client";

import { useActionState, useState } from "react";
import { SubmitButton } from "@/components/ui/submit-button";

export type NoteFormState = { requestId: string; error?: string; saved?: boolean };

export function NoteForm({ requestId, saveAction }: {
  requestId: string;
  saveAction: (state: NoteFormState, form: FormData) => Promise<NoteFormState>;
}) {
  const [body, setBody] = useState("");
  const [state, action, pending] = useActionState(async (previous: NoteFormState, form: FormData) => {
    const result = await saveAction(previous, form);
    if (result.saved) setBody("");
    return result;
  }, { requestId });

  return <form action={action} className="space-y-3">
    <input type="hidden" name="requestId" value={state.requestId} />
    <label className="grid gap-2 text-sm font-medium">
      Add a note
      <textarea name="body" rows={3} required maxLength={1500} readOnly={pending} value={body}
        onChange={event => setBody(event.target.value)}
        placeholder="Write a note for hotel staff…"
        className="w-full rounded-lg border border-input bg-popover px-3 py-2 text-sm text-popover-foreground" />
    </label>
    <p className="text-xs text-muted-foreground">Keep notes relevant to the hotel’s work. Omit ID numbers and payment card details.</p>
    <SubmitButton pendingLabel="Saving note…" disabled={!body.trim()}>Save note</SubmitButton>
    {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
    {state.saved && <p role="status" className="text-sm text-muted-foreground">Note saved.</p>}
  </form>;
}

export function RemoveNoteForm({ noteId, removeAction }: {
  noteId: string;
  removeAction: (state: string, form: FormData) => Promise<string>;
}) {
  const [error, action] = useActionState(removeAction, "");

  return <form action={action} onSubmit={event => {
    if (!window.confirm("Remove this note? A copy will be kept in the Activity log.")) event.preventDefault();
  }}>
    <input type="hidden" name="noteId" value={noteId} />
    <SubmitButton size="sm" variant="ghost" className="text-destructive" pendingLabel="Removing note…">
      Remove note
    </SubmitButton>
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
  </form>;
}
