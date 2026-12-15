"use client";

import { useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";

const path = "/reservations/channels";

export function ChannelPreviewForm({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return <form action={path} onSubmit={event => {
    event.preventDefault();
    if (pending) return;
    const query = new URLSearchParams();
    for (const [name, value] of new FormData(event.currentTarget)) {
      if (typeof value === "string" && value) query.set(name, value);
    }
    const href = path + "?" + query;
    startTransition(() => {
      if (href === window.location.pathname + window.location.search) router.refresh();
      else router.push(href, { scroll: false });
    });
  }} className="rounded-xl border bg-card p-4">
    <fieldset disabled={pending} aria-busy={pending} className="grid min-w-0 items-end gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1.2fr_1.4fr_auto]">
      {children}
      <Button type="submit">
        {pending && <LoaderCircle aria-hidden className="motion-safe:animate-spin" />}
        <span role="status">{pending ? "Loading comparison…" : "View comparison"}</span>
      </Button>
    </fieldset>
  </form>;
}
