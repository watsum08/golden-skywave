"use client";
import { useActionState } from "react";
import { BedPicker } from "./bed-picker";
import { SubmitButton } from "@/components/ui/submit-button";
import { confirmDormBeds } from "@/app/check-ins/[checkInId]/actions";

export function ConfirmBeds({ id, beds, guests }: {
  id: string; beds: number[]; guests: { name: string; field: string }[];
}) {
  const [error, submit] = useActionState(confirmDormBeds, "");
  return <form action={submit} className="grid max-w-xl gap-3 rounded-xl border border-primary/60 bg-card p-5">
    <input type="hidden" name="checkInId" value={id} />
    <p>Confirm the actual beds for this earlier stay before checkout or any more arrivals in this dorm.</p>
    <BedPicker beds={beds} guests={guests} />
    <SubmitButton pendingLabel="Saving…">Confirm beds</SubmitButton>
    {error && <p role="alert" className="text-destructive">{error}</p>}
  </form>;
}
