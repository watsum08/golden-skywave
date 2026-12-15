"use client";

import { useActionState, useState } from "react";
import { Mail } from "lucide-react";
import { sendReceiptEmail } from "@/app/check-ins/[checkInId]/receipt/[paymentId]/email-actions";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";

export function EmailReceiptForm({ checkInId, paymentId, lastSent, defaultRecipient, configured }: {
  checkInId: string;
  paymentId: string;
  lastSent: string;
  defaultRecipient: string;
  configured: boolean;
}) {
  const [state, action, pending] = useActionState(
    sendReceiptEmail.bind(null, checkInId, paymentId, lastSent), { message: "", sent: false },
  );
  const [recipient, setRecipient] = useState(defaultRecipient);
  const [confirmed, setConfirmed] = useState(false);
  const [opened, setOpened] = useState(false);
  return <details open={opened} onToggle={event => setOpened(event.currentTarget.open)}
    className="rounded-xl border bg-card p-4 print:hidden">
    <summary className="cursor-pointer font-medium text-primary">
      <Mail aria-hidden className="mr-2 inline size-4" /> Email receipt
    </summary>
    {!configured ? <p className="mt-3 text-sm text-muted-foreground">
      Email delivery needs a configured sender. Ask an admin to finish setup.
    </p> : (
      <form action={action} className="mt-4 space-y-3" onSubmit={() => setConfirmed(false)}>
        <label className="grid gap-2 text-sm font-medium">
          Recipient email
          <Input type="email" name="recipient" autoComplete="email" required maxLength={254}
            value={recipient} disabled={pending} onChange={event => {
              setRecipient(event.target.value);
              setConfirmed(false);
            }} />
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="confirmRecipient" required checked={confirmed} disabled={pending}
            onChange={event => setConfirmed(event.target.checked)} className="mt-1" />
          I’ve checked that this is the correct recipient for this receipt.
        </label>
        <SubmitButton pendingLabel="Sending receipt…" disabled={!confirmed || !recipient.trim()}>
          {lastSent ? "Send another copy" : "Send email"}
        </SubmitButton>
        {state.message && <p role={state.sent ? "status" : "alert"}
          className={"text-sm " + (state.sent ? "text-muted-foreground" : "text-destructive")}>{state.message}</p>}
      </form>
    )}
  </details>;
}
