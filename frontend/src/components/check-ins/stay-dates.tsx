"use client";

import { useRef, useState } from "react";
import { Popover } from "radix-ui";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, LockKeyhole } from "lucide-react";
import { dateOnly, iso, nights } from "@/lib/reservations/calendar";
import { Button } from "@/components/ui/button";

const dayLabel = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC", weekday: "short", month: "short", day: "numeric", year: "numeric",
});
const monthLabel = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC", month: "long", year: "numeric",
});
const addDays = (date: Date, count: number) => new Date(+date + count * 86400000);
const monthStart = (date: Date, offset = 0) =>
  new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + offset, 1));
const duration = (n: number) => n + (n === 1 ? " night" : " nights");

const field = "flex min-h-11 w-full items-center gap-2 rounded-lg border bg-popover px-3 py-2 text-left text-sm";

function DateField({ name, label, value, first, start, locked, onChange }: {
  name: string;
  label: string;
  value: Date | null;
  first: Date;
  start?: Date;
  locked?: boolean;
  onChange: (value: string) => void;
}) {
  const valueInRange = value && value >= first ? value : first;
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(valueInRange);
  const active = useRef<HTMLButtonElement>(null);
  const month = monthStart(cursor);
  const days = addDays(monthStart(cursor, 1), -1).getUTCDate();
  function choose(day: Date) {
    if (day < first) return;
    onChange(iso(day));
    setOpen(false);
  }
  function shiftMonth(offset: number) {
    const target = monthStart(cursor, offset);
    setCursor(target < first ? first : target);
  }
  return (
    <div className="space-y-2">
      <input type="hidden" name={name} value={value ? iso(value) : ""} />
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 font-medium">
        <span>{label}</span>
        {start && value && <span aria-live="polite" className="text-xs text-primary">{duration(nights(start, value))}</span>}
      </div>
      <Popover.Root open={open} onOpenChange={value => {
        if (value) setCursor(valueInRange);
        setOpen(value);
      }}>
        <Popover.Trigger asChild>
          <button type="button" id={name} disabled={locked}
            aria-label={label + ", " + (value ? dayLabel.format(value) : "select date")}
            className={field + (locked ? " text-muted-foreground" : " border-input hover:border-primary")}>
            <CalendarDays className="size-4 shrink-0 text-primary" />
            {value ? dayLabel.format(value) : "Select date"}
            {locked ? <LockKeyhole className="ml-auto size-3.5" /> : <ChevronDown className="ml-auto size-4" />}
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content align="start" sideOffset={6} collisionPadding={10}
            aria-label={"Choose " + label.toLowerCase()}
            onOpenAutoFocus={e => { e.preventDefault(); active.current?.focus(); }}
            className="z-[60] max-h-[var(--radix-popover-content-available-height)] w-[min(21rem,calc(100vw-20px))] overflow-y-auto rounded-xl border bg-popover p-3 text-sm text-popover-foreground shadow-xl">
            <div className="mb-3 flex items-center justify-between">
              <Button type="button" variant="ghost" size="icon" aria-label="Previous month"
                disabled={month <= first} onClick={() => shiftMonth(-1)}><ChevronLeft /></Button>
              <strong aria-live="polite">{monthLabel.format(month)}</strong>
              <Button type="button" variant="ghost" size="icon" aria-label="Next month"
                onClick={() => shiftMonth(1)}><ChevronRight /></Button>
            </div>
            <div className="grid grid-cols-7 gap-y-1 text-center">
              {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map(d =>
                <span key={d} className="py-1 text-xs text-muted-foreground">{d}</span>)}
              {Array.from({ length: days }, (_, i) => {
                const day = addDays(month, i);
                const focused = +day === +cursor;
                return <button key={iso(day)} type="button" disabled={day < first}
                  ref={focused ? active : undefined} tabIndex={focused ? 0 : -1}
                  aria-label={dayLabel.format(day)} aria-pressed={value !== null && +day === +value}
                  style={!i ? { gridColumnStart: month.getUTCDay() + 1 } : undefined}
                  className={"h-10 rounded-md enabled:hover:bg-muted focus-visible:outline-2 disabled:opacity-35 aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-pressed:enabled:hover:bg-primary " +
                    (start && value && day > start && day < value ? "bg-accent text-accent-foreground" : "")}
                  onClick={() => choose(day)}
                  onKeyDown={event => {
                    const offsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
                    const offset = offsets[event.key];
                    if (!offset) return;
                    event.preventDefault();
                    const next = addDays(day, offset);
                    if (next >= first) {
                      setCursor(next);
                      requestAnimationFrame(() => active.current?.focus());
                    }
                  }}>{i + 1}</button>;
              })}
            </div>
            {!start && <div className="mt-2 flex gap-2 border-t pt-2">
              <Button variant="ghost" size="sm" type="button" onClick={() => choose(first)}>Today</Button>
              <Button variant="ghost" size="sm" type="button" onClick={() => choose(addDays(first, 1))}>Tomorrow</Button>
            </div>}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}

export function StayDates({ today, departure, locked, onChange, reservation }: {
  today: string;
  departure: string;
  locked: boolean;
  onChange: (value: string) => void;
  reservation?: { arrival: string; onArrivalChange: (value: string) => void };
}) {
  const arrival = dateOnly(reservation?.arrival ?? today);
  const end = departure ? dateOnly(departure) : null;
  function changeArrival(value: string) {
    // Moving the arrival keeps the guest's chosen number of nights.
    reservation?.onArrivalChange(value);
    onChange(iso(addDays(dateOnly(value), end ? nights(arrival, end) : 1)));
  }
  return <>
    {reservation ? (
      <DateField name="arrival" label="Arrival" first={dateOnly(today)}
        value={arrival} onChange={changeArrival} />
    ) : (
      <div className="space-y-2">
        <input id="checkInDate" type="hidden" name="checkInDate" value={today} />
        <p className="font-medium">Check-in · Today in Cebu</p>
        <div className={field + " text-muted-foreground"}>
          <CalendarDays className="size-4 shrink-0" />
          <time dateTime={today}>{dayLabel.format(arrival)}</time>
          <LockKeyhole aria-label="Fixed date" className="ml-auto size-3.5" />
        </div>
      </div>
    )}
    <DateField name={reservation ? "departure" : "expectedCheckOutDate"}
      label={reservation ? "Departure" : "Expected check-out"} first={addDays(arrival, 1)}
      start={arrival} value={end} locked={locked} onChange={onChange} />
    {!locked && <div className="space-y-2 md:col-start-2 md:row-start-2">
      <p className="font-medium">Length of stay</p>
      <div className="flex flex-wrap gap-2">
        {[1, 2, 3, 7].map(count => {
          const day = addDays(arrival, count);
          const selected = departure === iso(day);
          return <Button key={count} type="button" size="sm" aria-pressed={selected}
            variant={selected ? "default" : "outline"} onClick={() => onChange(iso(day))}>{duration(count)}</Button>;
        })}
      </div>
    </div>}
  </>;
}
