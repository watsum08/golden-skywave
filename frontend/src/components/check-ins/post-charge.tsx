"use client";

import { useActionState, useState } from "react";
import { postCharge } from "@/app/check-ins/[checkInId]/folio-actions";
import { priceCharge } from "@/lib/billing";
import { catalog } from "@/lib/billing-catalog";
import { dateOnly, iso, nights, pesos } from "@/lib/reservations/calendar";
import { SubmitButton } from "@/components/ui/submit-button";
import { DateField } from "@/components/ui/date-field";
import { Input } from "@/components/ui/input";
import { BillBreakdown } from "./bill-breakdown";

type Props = {
  checkInId: string;
  version: number;
  start: string | null;
  day: string;
  rate: string;
  dorm: boolean;
  count: number;
  eligible: { id: string; name: string; benefit: "senior" | "pwd" }[];
  expired: boolean;
};

export function PostCharge({ checkInId, version, start, day, rate, dorm, count, eligible, expired }: Props) {
  const [error, action] = useActionState(postCharge, "");
  const [code, setCode] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [beneficiary, setBeneficiary] = useState("");
  const automatic = count === 1 && eligible.length === 1 ? eligible[0].id : "";
  const earliest = iso(new Date(+dateOnly(start && start > day ? start : day) + 86400000));
  const [until, setUntil] = useState(earliest);
  const extension = code === "EXTENSION";
  const item = catalog.find(i => i.code === code);
  const benefit = eligible.find(g => g.id === beneficiary)?.benefit;
  function preview() {
    try {
      if (extension && start && until >= earliest) {
        return priceCharge({
          rate, taxMode: "INCLUSIVE", guests: count,
          quantity: nights(dateOnly(start), dateOnly(until)) * (dorm ? count : 1),
          seniors: eligible.filter(g => g.benefit === "senior").length,
          pwd: eligible.filter(g => g.benefit === "pwd").length,
        });
      }
      if (item) return priceCharge({
        rate: item.rate, taxMode: "INCLUSIVE", quantity: Number(quantity),
        seniors: benefit === "senior" ? 1 : 0, pwd: benefit === "pwd" ? 1 : 0,
      });
    } catch { return null; }
  }
  const line = preview();
  return <details className="rounded-lg border bg-background p-4 text-sm">
    <summary className="cursor-pointer font-semibold text-primary">Add a charge or extend the stay</summary>
    <form action={action} className="mt-4 grid gap-4 sm:grid-cols-2"
      onSubmit={event => {
        if (!line || !window.confirm("Post " + pesos(line.amount) + (extension ? " and extend checkout to " + until : " for " + item?.label) + "?"))
          event.preventDefault();
      }}>
      <input type="hidden" name="checkInId" value={checkInId} />
      <input type="hidden" name="version" value={version} />
      <div className="space-y-3">
        <label className="grid gap-1">Charge
          <select name="code" value={code} required onChange={e => {
            setCode(e.target.value); setQuantity("1"); setBeneficiary(automatic);
          }}>
            <option value="">Choose a charge</option>
            {start && <option value="EXTENSION">Extra nights</option>}
            {catalog.map(i => <option value={i.code} key={i.code}>{i.label} · {pesos(i.rate)} / {i.unit}</option>)}
          </select>
        </label>
        {extension && <>
          <input type="hidden" name="start" value={start ?? ""} />
          <DateField name="until" label="New checkout date" today={day} first={earliest}
            start={start ?? undefined} value={until} onChange={setUntil} required />
          <p>From {start} at {pesos(rate)} per {dorm ? "bed per " : ""}night. Availability is checked when posting.</p>
          {expired && <p className="text-primary">A discount ID has expired or is missing. The guest’s share is at full price. Verify before posting.</p>}
        </>}
        {item && <>
          <label className="grid gap-1">Quantity ({item.unit})
            <Input type="number" min="1" required step="1" value={quantity} name="quantity" onChange={e => setQuantity(e.target.value)} />
          </label>
          {!!eligible.length && <label className="grid gap-1">Who is using this service?
            <select name="beneficiary" required value={beneficiary} onChange={e => setBeneficiary(e.target.value)}>
              <option value="" disabled>Choose the guest</option>
              {eligible.length < count && <option value="regular">Guest without a discount</option>}
              {eligible.map(g => <option key={g.id} value={g.id}>{g.name} · {g.benefit === "pwd" ? "PWD" : "Senior"}</option>)}
            </select>
            <span className="text-xs text-muted-foreground">Post each guest’s personal items separately.</span>
          </label>}
        </>}
      </div>
      <div className="space-y-3">
        {line && (!item || !eligible.length || beneficiary) && <>
          <input type="hidden" name="amount" value={line.amount} />
          <input type="hidden" name="rate" value={line.unitPrice} />
          <BillBreakdown line={line} />
          <SubmitButton className="w-full" pendingLabel="Posting…">{extension ? "Extend and post charge" : "Post charge"}</SubmitButton>
        </>}
        {code && !line && <p role="status">Check the date or quantity.</p>}
        {error && <p role="alert" className="text-destructive">{error}</p>}
      </div>
    </form>
  </details>;
}
