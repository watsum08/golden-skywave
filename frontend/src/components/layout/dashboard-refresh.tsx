"use client";

import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";
import { RefreshCw } from "lucide-react";

export function DashboardRefresh({ time }: { time: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    function refreshVisible() {
      if (!document.hidden) startTransition(() => router.refresh());
    }
    const timer = window.setInterval(refreshVisible, 60_000);
    document.addEventListener("visibilitychange", refreshVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshVisible);
    };
  }, [router]);

  return (
    <button type="button" title="Refresh data" disabled={pending}
      onClick={() => startTransition(() => router.refresh())}
      className="inline-flex items-center gap-1.5 rounded-md py-1 hover:text-primary disabled:opacity-80">
      <RefreshCw aria-hidden className={pending ? "size-3.5 motion-safe:animate-spin" : "size-3.5"} />
      {pending ? "Refreshing…" : "Updated " + time}
    </button>
  );
}
