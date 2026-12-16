"use client";

import { useActionState, useState } from "react";
import { Search } from "lucide-react";
import { findCheckInReservation } from "@/app/check-ins/new/actions";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";

export function FindReservationForm() {
  const [code, setCode] = useState("");
  const [error, lookup] = useActionState(findCheckInReservation, "");
  return <form action={lookup} className="w-full max-w-[420px] space-y-1.5 print:hidden">
    <label htmlFor="confirmation-code" className="block text-sm font-medium text-muted-foreground">Reservation confirmation code</label>
    <div className="flex items-center gap-2">
      <Input id="confirmation-code" name="confirmationCode" value={code} onChange={event => setCode(event.target.value)}
        className="min-w-0 flex-1" placeholder="GSW-…" autoComplete="off" autoCapitalize="characters" spellCheck={false}
        aria-invalid={!!error} aria-describedby={error ? "reservation-lookup-error" : undefined} maxLength={40} required />
      <SubmitButton pendingLabel="Looking up…">
        <span className="inline-flex items-center gap-2">
          <Search aria-hidden="true" /> Find reservation
        </span>
      </SubmitButton>
    </div>
    {error && <p id="reservation-lookup-error" role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
  </form>;
}
