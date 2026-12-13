"use client";

import { useEffect, useRef } from "react";
import { ChevronDown, UserRound } from "lucide-react";
import { signOut } from "@/app/login/actions";
import Link from "@/components/layout/link";
import { idleMs } from "@/lib/staff-roles";

export function Login({ name, admin, audit, remaining }: {
  name: string; admin: boolean; audit: boolean; remaining: number;
}) {
  const menu = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    let deadline = Date.now() + remaining;
    let lastSent = 0;
    let stopped = false;
    const lock = () => {
      document.body.style.visibility = "hidden";
      window.location.replace("/login");
    };
    function check() {
      if (Date.now() >= deadline) lock();
    }
    async function activity(event: Event) {
      if (document.hidden || !event.isTrusted) return;
      if (Date.now() >= deadline) return lock();
      if (Date.now() - lastSent < 60000) return;
      const sent = lastSent = Date.now();
      try {
        const response = await fetch("/api/session", { method: "POST", headers: { "X-PMS-Activity": "1" } });
        if (stopped) return;
        if (!response.ok) return lock();
        deadline = sent + idleMs;
      } catch { /* Network failures never extend a session. */ }
    }
    function outside(event: Event) {
      if (menu.current && !menu.current.contains(event.target as Node)) menu.current.open = false;
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) window.location.reload();
    }
    const timer = setInterval(check, 1000);
    const events = ["pointerdown", "keydown", "wheel", "touchstart"];
    events.forEach(event => window.addEventListener(event, activity));
    document.addEventListener("pointerdown", outside);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("pageshow", restore);
    return () => {
      stopped = true;
      clearInterval(timer);
      events.forEach(event => window.removeEventListener(event, activity));
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("pageshow", restore);
    };
  }, [remaining]);

  return (
    <details ref={menu} className="relative text-sm" onKeyDown={e => {
      if (e.key === "Escape") e.currentTarget.open = false;
    }}>
      <summary className="flex h-9 cursor-pointer list-none items-center gap-2 rounded-lg border px-2 hover:bg-muted">
        <UserRound className="size-4" aria-hidden />
        <span className="sr-only max-w-32 truncate sm:not-sr-only sm:max-w-32">{name}</span><ChevronDown className="size-4" aria-hidden />
      </summary>
      <div className="absolute -left-12 top-11 z-50 w-48 rounded-xl border bg-card p-2 shadow-xl sm:left-auto sm:right-0 [&_a]:block [&_a]:rounded-lg [&_a]:p-2 [&_a:hover]:bg-muted"
        onClick={() => { if (menu.current) menu.current.open = false; }}>
        <p className="truncate border-b p-2 text-primary">{name}</p>
        {admin && <Link href="/staff">Staff accounts</Link>}
        {audit && <Link href="/activity">Activity log</Link>}
        <Link href="/account">Change password</Link>
        <form action={signOut}><button className="w-full rounded-lg p-2 text-left hover:bg-muted">Sign out</button></form>
      </div>
    </details>
  );
}
