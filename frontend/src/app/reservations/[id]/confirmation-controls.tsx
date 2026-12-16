"use client";

import { useActionState } from "react";
import { LoaderCircle, Mail, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { sendBookingConfirmation } from "../actions";

export function PrintConfirmationButton() {
  return <Button type="button" variant="outline" onClick={() => window.print()}>
    <Printer aria-hidden="true" /> Print / Save PDF
  </Button>;
}

export function ConfirmationEmailButton({ id, version, retry }: { id: string; version: number; retry: boolean }) {
  const [result, action, pending] = useActionState(sendBookingConfirmation.bind(null, id, version), {
    sent: false, message: "",
  });
  return <form action={action} className="space-y-2">
    <Button type="submit" variant="outline" size="sm" disabled={pending || result.sent} aria-busy={pending}>
      {pending ? <LoaderCircle aria-hidden="true" className="motion-safe:animate-spin" /> : <Mail aria-hidden="true" />}
      {pending ? "Sending…" : retry || result.message ? "Retry email" : "Send confirmation"}
    </Button>
    {result.message && <p role="status" className="max-w-md text-sm text-muted-foreground">{result.message}</p>}
  </form>;
}
