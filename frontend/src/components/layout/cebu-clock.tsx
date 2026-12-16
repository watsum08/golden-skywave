"use client";

import { useEffect, useState } from "react";

const zone = "Asia/Manila";
const date = new Intl.DateTimeFormat("en-PH", {
  timeZone: zone, weekday: "short", month: "short", day: "numeric", year: "numeric",
});
const time = new Intl.DateTimeFormat("en-PH", {
  timeZone: zone, hour: "numeric", minute: "2-digit", hour12: true,
});
const minute = 60_000;

export function CebuClock({ initialTime }: { initialTime: number }) {
  const [now, setNow] = useState(initialTime);

  useEffect(() => {
    let timer = window.setTimeout(update, 0);
    function update() {
      window.clearTimeout(timer);
      const current = Date.now();
      setNow(current);
      timer = window.setTimeout(update, minute - current % minute);
    }
    function onVisibilityChange() {
      if (!document.hidden) update();
    }
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  return <div className="shrink-0 border-l border-border pl-2.5 leading-tight sm:pl-3">
    <p className="text-[10px] font-medium text-muted-foreground sm:text-xs">Cebu time</p>
    <time dateTime={new Date(now).toISOString()} className="block whitespace-nowrap tabular-nums">
      <span className="block text-sm font-semibold text-primary">{time.format(now)}</span>
      <span className="block text-[10px] text-muted-foreground sm:text-xs">{date.format(now)}</span>
    </time>
  </div>;
}
