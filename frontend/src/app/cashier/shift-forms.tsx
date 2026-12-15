"use client";

import { useActionState, useState } from "react";
import { cents } from "@/lib/billing";
import { pesos } from "@/lib/reservations/calendar";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { closeCashierShift, openCashierShift, reviewCashierShift } from "./actions";

export function OpenShiftForm() {
  const [error, action] = useActionState(openCashierShift, "");
  return <form action={action} className="max-w-sm space-y-3">
    <label className="grid gap-2 text-sm font-medium">Opening cash (PHP)
      <Input name="openingCash" inputMode="decimal" required maxLength={11} placeholder="0.00" />
    </label>
    <SubmitButton pendingLabel="Opening shift…">Open shift</SubmitButton>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </form>;
}

export function CloseShiftForm({ id, version, expected }: { id: string; version: number; expected: string }) {
  const [error, action] = useActionState(closeCashierShift, "");
  const [counted, setCounted] = useState("");
  const [reason, setReason] = useState("");
  let difference: number | null = null;
  try {
    difference = (cents(counted.trim()) - Math.round(Number(expected) * 100)) / 100;
  } catch {
    // Incomplete amounts stay editable until the cashier enters a valid count.
  }
  return <form action={action} className="flex flex-1 flex-col gap-3">
    <input type="hidden" name="shiftId" value={id} />
    <input type="hidden" name="version" value={version} />
    <label className="grid gap-2 text-sm font-medium">Counted cash (PHP)
      <Input name="countedCash" inputMode="decimal" required maxLength={11}
        value={counted} onChange={event => setCounted(event.target.value)} placeholder="0.00" />
    </label>
    {difference !== null && <p aria-live="polite" className="text-sm">
      {difference === 0 ? "The count matches the expected cash." :
        (difference < 0 ? "Short by " : "Over by ") + pesos(Math.abs(difference))}
    </p>}
    {difference !== null && difference !== 0 && <label className="grid gap-2 text-sm font-medium">
      Reason for the difference *
      <Input name="varianceReason" required maxLength={250}
        value={reason} onChange={event => setReason(event.target.value)} />
    </label>}
    <div className="mt-auto space-y-2 pt-1">
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <SubmitButton className="w-full" pendingLabel="Closing shift…" disabled={difference === null || (!!difference && !reason.trim())}>
        Close shift
      </SubmitButton>
    </div>
  </form>;
}

export function ReviewShiftForm({ id }: { id: string }) {
  const [error, action] = useActionState(reviewCashierShift, "");
  const [note, setNote] = useState("");
  return <form action={action} className="space-y-3">
    <input type="hidden" name="shiftId" value={id} />
    <label className="grid gap-2 text-sm font-medium">
      Review note
      <textarea name="note" required maxLength={500} rows={3} value={note}
        onChange={event => setNote(event.target.value)}
        className="rounded-lg border border-input bg-popover p-3 text-popover-foreground"
        placeholder="What did you check or find?" />
    </label>
    <SubmitButton pendingLabel="Recording review…" disabled={!note.trim()}>Mark reviewed</SubmitButton>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </form>;
}
