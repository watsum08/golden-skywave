"use client";

import { useActionState } from "react";
import { changeDeposit } from "@/app/check-ins/[checkInId]/deposits";
import { SubmitButton } from "@/components/ui/submit-button";
import { Input } from "@/components/ui/input";

type Props = {
  checkInId: string;
  version: number;
  guests: { id: string; name: string }[];
  supervisor: boolean;
  depositId?: string;
  drawerOpen?: boolean;
};

export function DepositForm({ checkInId, version, guests, supervisor, depositId, drawerOpen = true }: Props) {
  const [error, action] = useActionState(changeDeposit, "");
  return <form action={action} className="flex flex-wrap items-end gap-3 text-sm"
    onSubmit={event => {
      const button = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
      const message = button?.value === "LOST" ? "Record a lost lock and retain the deposit for accounting review?" :
        depositId ? "Confirm you are returning ₱100 in cash for this lock." : "Confirm you received ₱100 in cash for this lock.";
      if (!window.confirm(message)) event.preventDefault();
    }}>
    <input type="hidden" name="checkInId" value={checkInId} />
    <input type="hidden" name="version" value={version} />
    {depositId ? <>
      <input type="hidden" name="depositId" value={depositId} />
      <SubmitButton disabled={!drawerOpen} name="operation" value="RETURNED" pendingLabel="Recording…">Return ₱100 cash</SubmitButton>
      {supervisor && <details className="min-w-0">
        <summary className="cursor-pointer py-2 text-destructive">Lost lock</summary>
        <div className="flex flex-wrap items-end gap-2">
          <label>Reason (no guest details)<Input name="reason" maxLength={250}
            onKeyDown={e => { if (e.key === "Enter") e.preventDefault(); }} /></label>
          <SubmitButton name="operation" value="LOST" variant="destructive" pendingLabel="Recording…">Record lost lock</SubmitButton>
        </div>
      </details>}
    </> : <>
      <label className="min-w-0">Guest
        <select required name="guestEntryId" defaultValue={guests.length === 1 ? guests[0].id : ""}>
          <option value="" disabled>Choose guest</option>
          {guests.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
      </label>
      <label>Lock number<Input required name="lockNumber" maxLength={32} autoComplete="off" /></label>
      <SubmitButton disabled={!drawerOpen} name="operation" value="TAKE" variant="outline" pendingLabel="Recording…">Record ₱100 cash</SubmitButton>
    </>}
    {error && <p role="alert" className="w-full text-destructive">{error}</p>}
  </form>;
}
