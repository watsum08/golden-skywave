"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { LoaderCircle } from "lucide-react";
import Link from "@/components/layout/link";
import { Button } from "@/components/ui/button";
import { DateField, dayLabel } from "@/components/ui/date-field";
import { dateOnly } from "@/lib/reservations/calendar";

const path = "/cashier/sales";

export function SalesDateForm({ selected, today }: { selected: string; today: string }) {
  const router = useRouter();
  const [date, setDate] = useState(selected);
  const [pending, startTransition] = useTransition();

  return <form action={path} onSubmit={event => {
    event.preventDefault();
    if (pending) return;
    const query = new URLSearchParams({ date });
    const href = path + "?" + query;
    startTransition(() => {
      if (href === window.location.pathname + window.location.search) router.refresh();
      else router.push(href, { scroll: false });
    });
  }} className="space-y-2">
    <fieldset disabled={pending} aria-busy={pending} className="flex min-w-0 flex-wrap items-end gap-3">
      <div className="w-60 max-w-full"><DateField name="date" label="Business date" today={today} value={date} onChange={setDate} required /></div>
      <Button type="submit">
        {pending && <LoaderCircle aria-hidden="true" className="motion-safe:animate-spin" />}
        {pending ? "Loading report…" : "View report"}
      </Button>
      {selected !== today && !pending && <Button asChild variant="outline"><Link href={path}>Today</Link></Button>}
    </fieldset>
    <div role="status" className="text-sm text-primary">
      {pending && `Loading ${dayLabel.format(dateOnly(date))}. The figures below are for the displayed report date.`}
    </div>
  </form>;
}
