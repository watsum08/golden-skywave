"use client";

import { useActionState } from "react";
import { postCharge } from "@/app/check-ins/[checkInId]/folio-actions";
import { SubmitButton } from "@/components/ui/submit-button";
import { lostKeycardFee } from "@/lib/billing-catalog";
import { pesos } from "@/lib/reservations/calendar";

type Props = {
  checkInId: string;
  version: number;
  guests: { id: string; name: string }[];
};

export function ReportLostKeycard({ checkInId, version, guests }: Props) {
  const [error, action] = useActionState(postCharge, "");
  const fee = pesos(lostKeycardFee.rate);
  return <details className="mt-3 rounded-lg border bg-background p-4 text-sm">
    <summary className="cursor-pointer font-semibold text-primary">Report lost keycard</summary>
    <form action={action} className="mt-3 space-y-3" onSubmit={event => {
      if (!window.confirm("Record the lost keycard and add " + fee + " to this stay?")) event.preventDefault();
    }}>
      <input type="hidden" name="checkInId" value={checkInId} />
      <input type="hidden" name="version" value={version} />
      <input type="hidden" name="code" value={lostKeycardFee.code} />
      <input type="hidden" name="rate" value={lostKeycardFee.rate} />
      <input type="hidden" name="amount" value={lostKeycardFee.rate} />
      <label className="grid max-w-sm gap-1">Guest who lost the card
        <select name="beneficiary" required defaultValue={guests.length === 1 ? guests[0].id : ""}>
          <option value="" disabled>Choose the guest</option>
          {guests.map(guest => <option key={guest.id} value={guest.id}>{guest.name}</option>)}
        </select>
      </label>
      <p className="text-muted-foreground">Collect payment or apply a held keycard deposit below. For a departing guest, ask a manager to handle the missing card in Lockhub.</p>
      <SubmitButton pendingLabel="Recording…">Record loss and add {fee}</SubmitButton>
      {error && <p role="alert" className="text-destructive">{error}</p>}
    </form>
  </details>;
}
