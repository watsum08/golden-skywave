"use client";

import { useState } from "react";
import { CalendarDays } from "lucide-react";
import Link from "@/components/layout/link";
import { dateOnly } from "@/lib/reservations/calendar";
import type { CalendarStay, RoomCalendar } from "@/app/room-calendar";

const shortDate = new Intl.DateTimeFormat("en-PH", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
const fullDate = new Intl.DateTimeFormat("en-PH", { timeZone: "UTC", dateStyle: "full" });

function Occupancy({ label, occupied, capacity, tone }: { label: string; occupied: number; capacity: number; tone: string }) {
  return <span className="block space-y-1">
    <span className="flex flex-wrap justify-between gap-x-1 text-[11px] text-muted-foreground">
      <span>{label}</span><span className="font-medium tabular-nums text-foreground">{occupied}/{capacity}</span>
    </span>
    <span className="block h-1 overflow-hidden rounded-full bg-muted" aria-hidden="true">
      <span className={"block h-full " + tone} style={{ width: `${capacity ? Math.min(100, 100 * occupied / capacity) : 0}%` }} />
    </span>
  </span>;
}

function CalendarStays({ title, rows, empty }: { title: string; rows: CalendarStay[]; empty: string }) {
  return <section className="min-w-0 rounded-lg border bg-background">
    <h4 className="border-b px-3 py-2.5 text-sm font-semibold">{title} <span className="ml-1 text-muted-foreground">{rows.length}</span></h4>
    {rows.length ? <ul className="max-h-64 divide-y overflow-y-auto">
      {rows.map(row => <li key={row.href}>
        <Link href={row.href} className="block px-3 py-2.5 text-sm transition-colors hover:bg-muted">
          <span className="block break-words font-medium text-primary">{row.guest}</span>
          <span className="block text-xs text-muted-foreground">Room {row.room} · {row.guests} {row.guests === 1 ? "guest" : "guests"}</span>
          <span className={"block text-xs " + (row.overdue ? "text-destructive" : "text-muted-foreground")}>
            {row.overdue && "Overdue checkout · "}{row.status}
          </span>
        </Link>
      </li>)}
    </ul> : <p className="px-3 py-3 text-sm text-muted-foreground">{empty}</p>}
  </section>;
}

export function DashboardRoomCalendar({ calendar, openCleaning }: { calendar: RoomCalendar; openCleaning: number }) {
  const { days, capacity } = calendar;
  const [selected, setSelected] = useState(days[0].date);
  const day = days.find(item => item.date === selected) ?? days[0];
  const isToday = day.date === days[0].date;

  return <section id="room-calendar" aria-labelledby="room-calendar-title" className="min-w-0 scroll-mt-24 space-y-4 rounded-xl border bg-card p-4 sm:p-5">
    <div>
      <h2 id="room-calendar-title" className="flex items-center gap-2 text-lg font-semibold">
        <CalendarDays aria-hidden="true" className="size-5 text-primary" /> 7-day room calendar
      </h2>
      <p className="text-sm text-muted-foreground">Projected overnight occupancy and expected turnover · Cebu time</p>
    </div>

    <div className="overflow-x-auto pb-2" role="group" aria-label="Choose a calendar day">
      <div className="grid min-w-[52rem] grid-cols-7 gap-2">
        {days.map((item, index) => {
          const active = item.date === day.date;
          const turnover = item.turnover.rooms + item.turnover.beds;
          return <button key={item.date} type="button" aria-controls="calendar-day-details" aria-pressed={active}
            aria-label={`${fullDate.format(dateOnly(item.date))}${index === 0 ? ", today" : ""}`}
            onClick={() => setSelected(item.date)}
            className={"min-w-0 space-y-2 rounded-lg border p-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-ring " +
              (active ? "border-primary bg-primary/10" : "bg-background hover:border-primary/60")}>
            <span className="block text-sm font-semibold">{shortDate.format(dateOnly(item.date))}</span>
            <Occupancy label="Rooms" occupied={item.occupied.rooms} capacity={capacity.rooms} tone="bg-primary" />
            <Occupancy label="Dorm beds" occupied={item.occupied.beds} capacity={capacity.beds} tone="bg-sky-400" />
            <span className="block border-t pt-2 text-xs text-muted-foreground">
              <span className="block"><b className="text-teal-200">{item.arrivals.length}</b> arrivals</span>
              <span className="block"><b className="text-sky-200">{item.departures.length}</b> departures</span>
              <span className="block"><b className="text-foreground">{turnover}</b> to clean</span>
            </span>
          </button>;
        })}
      </div>
    </div>

    <div id="calendar-day-details" className="space-y-3 border-t pt-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="font-semibold" aria-live="polite">{fullDate.format(dateOnly(day.date))}{isToday && " · Today"}</h3>
        {isToday && <Link href="/housekeeping" className="text-sm font-medium text-primary hover:underline">Housekeeping queue · {openCleaning} open</Link>}
      </div>
      <p className="text-sm text-muted-foreground">Expected turnover · {day.turnover.rooms} private {day.turnover.rooms === 1 ? "room" : "rooms"} and {day.turnover.beds} dorm {day.turnover.beds === 1 ? "bed" : "beds"}</p>
      <div className="grid gap-3 md:grid-cols-3">
        <CalendarStays title="Arrivals" rows={day.arrivals} empty="No arrivals scheduled." />
        <CalendarStays title="Departures" rows={day.departures} empty="No departures scheduled." />
        <CalendarStays title="Projected overnight stays" rows={day.overnight} empty="No overnight stays projected." />
      </div>
    </div>
  </section>;
}
