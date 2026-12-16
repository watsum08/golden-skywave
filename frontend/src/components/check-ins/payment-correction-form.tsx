"use client";

import { useActionState, useState } from "react";
import { correctPayment } from "@/app/check-ins/[checkInId]/payment/corrections";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { pesos } from "@/lib/reservations/calendar";

export function PaymentCorrectionForm({ checkInId, paymentId, amount, cash, canRefund = true, deposit = false }: {
  checkInId: string; paymentId: string; amount: string; cash: boolean; canRefund?: boolean; deposit?: boolean;
}) {
  const [error, action] = useActionState(correctPayment, "");
  const [kind, setKind] = useState("");
  const refund = kind === "REFUNDED";
  return <details className="mt-4 border-t pt-3 text-sm">
    <summary className="cursor-pointer font-medium text-primary">Correct payment</summary>
    <form action={action} className="mt-3 grid max-w-lg gap-3">
      <input type="hidden" name="checkInId" value={checkInId} />
      <input type="hidden" name="paymentId" value={paymentId} />
      <label className="grid gap-1">Correction
        <select name="kind" required value={kind} onChange={event => setKind(event.target.value)}>
          <option value="" disabled>Choose correction</option>
          <option value="VOIDED">Void mistaken payment record</option>
          {!deposit && <option value="REFUNDED" disabled={!canRefund}>Record full refund</option>}
        </select>
      </label>
      {!deposit && !canRefund && <p className="text-muted-foreground">Open a cashier shift before recording a refund.</p>}
      {kind && <>
        <label className="grid gap-1">Reason (omit guest details)
          <Input name="reason" required maxLength={250} />
        </label>
        {refund && !cash && <label className="grid gap-1">Refund confirmation reference
          <Input name="refundReference" required maxLength={128} />
        </label>}
        <label key={kind} className="flex items-start gap-2">
          <input name="confirmed" type="checkbox" required className="mt-1" />
          {deposit ? <>I confirm that {pesos(amount)} should be restored to the held deposit.</> :
            refund ? <>I confirm that {pesos(amount)} has already been returned in full.</> :
            <>I confirm that this payment was recorded in error and no funds were received.</>}
        </label>
        <p className="text-muted-foreground">This reopens {pesos(amount)} on the folio and keeps the original receipt in the history.</p>
        <SubmitButton variant="destructive" pendingLabel="Recording…">{refund ? "Record refund" : "Void payment"}</SubmitButton>
      </>}
      {error && <p role="alert" className="text-destructive">{error}</p>}
    </form>
  </details>;
}
