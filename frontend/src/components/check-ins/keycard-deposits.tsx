"use client";

import { useActionState, type ReactNode } from "react";
import { changeKeycardDeposit } from "@/app/check-ins/[checkInId]/keycard-deposits";
import { SubmitButton } from "@/components/ui/submit-button";
import Link from "@/components/layout/link";
import { keycardDepositRate } from "@/lib/keycard-deposit";
import { pesos } from "@/lib/reservations/calendar";

type Deposit = {
  id: string;
  guestEntryId: string | null;
  amount: string;
  remaining: string;
  taken: string;
  returned: { by: string; amount: string } | null;
  fees: { id: string; label: string }[];
};

type Guest = { id: string; name: string };

function DepositAction({ checkInId, fields, message, label, disabled, children }: {
  checkInId: string;
  fields: Record<string, string>;
  message: string;
  label: string;
  disabled: boolean;
  children?: ReactNode;
}) {
  const [error, action] = useActionState(changeKeycardDeposit, "");
  return <form action={action} className="space-y-2" onSubmit={event => {
    if (!window.confirm(message)) event.preventDefault();
  }}>
    <input type="hidden" name="checkInId" value={checkInId} />
    {Object.entries(fields).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
    {children}
    <SubmitButton size="sm" variant="outline" disabled={disabled} pendingLabel="Recording…">{label}</SubmitButton>
    {error && <p role="alert" className="text-destructive">{error}</p>}
  </form>;
}

export function SecurityDeposits({ checkInId, active, dorm, drawerOpen, guests, deposits }: {
  checkInId: string;
  active: boolean;
  dorm: boolean;
  drawerOpen: boolean;
  guests: Guest[];
  deposits: Deposit[];
}) {
  const rate = pesos(dorm ? keycardDepositRate.dorm : keycardDepositRate.private);
  const availableGuests = guests.filter(guest => !deposits.some(deposit => deposit.guestEntryId === guest.id));
  const canTake = dorm ? availableGuests.length > 0 : deposits.length === 0;
  return <section className="space-y-3">
    <h3 className="font-semibold">Security deposit</h3>
    <p className="text-sm text-muted-foreground">{rate} refundable cash {dorm ? "per dorm guest per stay" : "per private-room stay"}.</p>
    {active && !drawerOpen && <p className="text-sm">
      <Link href="/cashier" className="font-medium text-primary underline">Open a cashier shift</Link> to take or apply a deposit, or return cash.
    </p>}
    {active && canTake && <DepositAction key={deposits.length} checkInId={checkInId} fields={{ operation: "TAKE" }}
      disabled={!drawerOpen} message={`Confirm you received ${rate} in cash for the security deposit.`} label={`Record ${rate} received`}>
      {dorm && <label className="grid max-w-sm gap-1 text-sm">Dorm guest
        <select name="guestEntryId" required defaultValue={availableGuests.length === 1 ? availableGuests[0].id : ""}>
          <option value="" disabled>Choose a guest</option>
          {availableGuests.map(guest => <option key={guest.id} value={guest.id}>{guest.name}</option>)}
        </select>
      </label>}
    </DepositAction>}
    {deposits.map(deposit => <div key={deposit.id} className="space-y-2 border-t pt-3 text-sm">
      <p className="font-semibold">{deposit.guestEntryId ? guests.find(guest => guest.id === deposit.guestEntryId)?.name : "Private-room stay"}
        {" · "}{pesos(deposit.amount)} received
      </p>
      <p className="text-muted-foreground">{deposit.taken}</p>
      {deposit.returned ? <p>{pesos(deposit.returned.amount)} returned · {deposit.returned.by}</p> : <>
        <p>{pesos(deposit.remaining)} refundable</p>
        {active && <div className="flex flex-wrap items-start gap-3">
          {deposit.fees.length > 0 && <DepositAction key={"apply-" + deposit.remaining} checkInId={checkInId}
            fields={{ operation: "APPLY", depositId: deposit.id, remaining: deposit.remaining }}
            disabled={!drawerOpen} message="Use this deposit to pay the selected lost-keycard fee?"
            label="Apply deposit to fee">
            <label className="grid gap-1">Unpaid lost-keycard fee
              <select name="feeId" required defaultValue={deposit.fees.length === 1 ? deposit.fees[0].id : ""}>
                <option value="" disabled>Choose a fee</option>
                {deposit.fees.map(fee => <option key={fee.id} value={fee.id}>{fee.label}</option>)}
              </select>
            </label>
          </DepositAction>}
          <DepositAction key={"return-" + deposit.remaining} checkInId={checkInId}
            fields={{ operation: "RETURN", depositId: deposit.id, remaining: deposit.remaining }}
            disabled={!drawerOpen && deposit.remaining !== "0.00"}
            message={deposit.remaining === "0.00" ? "Close this deposit with no cash to return?" :
              `Confirm you are returning ${pesos(deposit.remaining)} in cash.`}
            label={deposit.remaining === "0.00" ? "Close deposit" : `Return ${pesos(deposit.remaining)}`} />
        </div>}
      </>}
    </div>)}
  </section>;
}
