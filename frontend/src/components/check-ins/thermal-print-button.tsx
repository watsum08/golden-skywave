"use client";

import { useActionState } from "react";
import { printThermalReceipt } from "@/app/check-ins/[checkInId]/receipt/[paymentId]/thermal-actions";
import { SubmitButton } from "@/components/ui/submit-button";

export function ThermalPrintButton({ checkInId, paymentId, hasDeposit }: {
  checkInId: string; paymentId: string; hasDeposit: boolean;
}) {
  const [state, action] = useActionState(printThermalReceipt.bind(null, checkInId, paymentId), {
    message: "", sent: false,
  });
  return <form action={action} className="print:hidden">
    <SubmitButton pendingLabel="Sending…">{hasDeposit ? "Print both slips to thermal" : "Print to thermal"}</SubmitButton>
    {state.message && <p role={state.sent ? "status" : "alert"}
      className={"mt-2 max-w-60 text-sm " + (state.sent ? "text-muted-foreground" : "text-destructive")}>
      {state.message}
    </p>}
  </form>;
}
