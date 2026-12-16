"use client";

import { useRef, useState } from "react";
import { Popover } from "radix-ui";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, LockKeyhole } from "lucide-react";
import { dateOnly, dayLabel, iso, nights } from "@/lib/reservations/calendar";
import { Button } from "./button";
import { cn } from "@/lib/utils";
import { Input } from "./input";
import { Label } from "./label";

export { dayLabel };
const monthName = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long" });
const months = Array.from({ length: 12 }, (_, index) => monthName.format(new Date(Date.UTC(2000, index, 1))));
const earliest = dateOnly("0001-01-01");
const latest = dateOnly("9999-12-31");
const offsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
export const addDays = (date: Date, count: number) => new Date(+date + count * 86400000);
export const duration = (n: number) => n + (n === 1 ? " night" : " nights");
export const dateFieldStyle = "flex min-h-11 w-full items-center gap-2 rounded-lg border bg-popover px-3 py-2 text-left text-sm";

function firstOfMonth(year: number, month: number) {
  const date = new Date(0);
  date.setUTCFullYear(year, month, 1);
  return date;
}

function validDate(value: string | undefined) {
  if (!value) return null;
  try {
    return dateOnly(value);
  } catch {
    return null;
  }
}

type Props = {
  name: string;
  label: string;
  today: string;
  value?: string;
  defaultValue?: string;
  first?: string;
  last?: string;
  start?: string;
  locked?: boolean;
  required?: boolean;
  compact?: boolean;
  clearable?: boolean;
  shortcuts?: boolean;
  onChange?: (value: string) => void;
};

export function DateField({
  name, label, today, value, defaultValue, first, last, start, locked, required, compact, clearable, shortcuts, onChange,
}: Props) {
  const [local, setLocal] = useState(defaultValue ?? "");
  const selected = validDate(value ?? local);
  const min = validDate(first) ?? earliest;
  const max = validDate(last) ?? latest;
  const anchor = validDate(today) ?? min;
  const from = validDate(start);
  const outsideRange = (day: Date) => day < min || day > max;
  const invalid = !!selected && outsideRange(selected);
  const clamp = (day: Date) => day < min ? min : day > max ? max : day;
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(() => clamp(selected ?? anchor));
  const [yearText, setYearText] = useState("");
  const active = useRef<HTMLButtonElement>(null);

  const year = cursor.getUTCFullYear();
  const monthIndex = cursor.getUTCMonth();
  const month = firstOfMonth(year, monthIndex);
  const nextMonth = firstOfMonth(year, monthIndex + 1);
  const days = addDays(nextMonth, -1).getUTCDate();
  const minMonth = firstOfMonth(min.getUTCFullYear(), min.getUTCMonth());
  const maxMonth = firstOfMonth(max.getUTCFullYear(), max.getUTCMonth());

  function choose(day: Date | null) {
    if (day && outsideRange(day)) return;
    const next = day ? iso(day) : "";
    if (value === undefined) setLocal(next);
    onChange?.(next);
    setOpen(false);
  }

  function move(day: Date) {
    const next = clamp(day);
    setCursor(next);
    setYearText(String(next.getUTCFullYear()));
  }

  function applyYear() {
    const target = Number(yearText);
    if (!/^\d{1,4}$/.test(yearText) || target < min.getUTCFullYear() || target > max.getUTCFullYear()) {
      setYearText(String(year));
      return;
    }
    if (target !== year) move(firstOfMonth(target, monthIndex));
  }

  return (
    <div className="min-w-0 space-y-2">
      <input type="hidden" name={name} value={selected ? iso(selected) : ""} />
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 font-medium">
        <Label htmlFor={name} className={compact ? "gap-0" : "gap-0 text-inherit leading-normal"}>
          <span>{label}{required && <span aria-hidden="true"> *</span>}</span>
        </Label>
        {from && selected && selected >= min &&
          <span aria-live="polite" className="text-xs text-primary">{duration(nights(from, selected))}</span>}
      </div>
      <Popover.Root open={open} onOpenChange={next => {
        if (next) move(selected ?? anchor);
        setOpen(next);
      }}>
        <Popover.Trigger asChild>
          <button type="button" id={name} disabled={locked}
            data-required-date-missing={required && (!selected || invalid) ? "" : undefined}
            aria-invalid={invalid || undefined}
            aria-label={label + ", " + (selected ? dayLabel.format(selected) : "select date") + (required ? ", required" : "")}
            className={cn(dateFieldStyle, compact && "min-h-10 py-1 text-base md:text-sm",
              locked ? "text-muted-foreground" : "border-input hover:border-primary")}>
            <CalendarDays className="size-4 shrink-0 text-primary" />
            <span>{selected ? dayLabel.format(selected) : "Select date"}</span>
            {locked ? <LockKeyhole className="ml-auto size-3.5 shrink-0" /> : <ChevronDown className="ml-auto size-4 shrink-0" />}
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content align="start" sideOffset={6} collisionPadding={10}
            aria-label={"Choose " + label.toLowerCase()}
            onOpenAutoFocus={e => { e.preventDefault(); active.current?.focus(); }}
            className="z-[60] max-h-[var(--radix-popover-content-available-height)] w-[min(21rem,calc(100vw-20px))] overflow-y-auto rounded-xl border bg-popover p-3 text-sm text-popover-foreground shadow-xl">
            <div className="mb-3 grid grid-cols-[auto_minmax(0,1fr)_5rem_auto] items-center gap-1">
              <Button type="button" variant="ghost" size="icon" aria-label="Previous month"
                disabled={month <= minMonth} onClick={() => move(firstOfMonth(year, monthIndex - 1))}><ChevronLeft /></Button>
              <select aria-label="Calendar month" value={monthIndex} className="min-w-0"
                onChange={e => move(firstOfMonth(year, Number(e.target.value)))}>
                {months.map((name, index) => <option key={name} value={index}
                  disabled={firstOfMonth(year, index) < minMonth || firstOfMonth(year, index) > maxMonth}>{name}</option>)}
              </select>
              <Input aria-label="Calendar year" inputMode="numeric" maxLength={4} value={yearText}
                onChange={event => setYearText(event.target.value)} onBlur={applyYear}
                onKeyDown={event => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    applyYear();
                  }
                }} />
              <Button type="button" variant="ghost" size="icon" aria-label="Next month"
                disabled={nextMonth > max} onClick={() => move(nextMonth)}><ChevronRight /></Button>
            </div>
            <div className="grid grid-cols-7 gap-y-1 text-center">
              {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map(day =>
                <span key={day} className="py-1 text-xs text-muted-foreground">{day}</span>)}
              {Array.from({ length: days }, (_, index) => {
                const day = addDays(month, index);
                const focused = +day === +cursor;
                return <button key={iso(day)} type="button" disabled={outsideRange(day)}
                  ref={focused ? active : undefined} tabIndex={focused ? 0 : -1}
                  aria-label={dayLabel.format(day)} aria-pressed={selected !== null && +day === +selected}
                  style={!index ? { gridColumnStart: month.getUTCDay() + 1 } : undefined}
                  className={"h-10 rounded-md enabled:hover:bg-muted focus-visible:outline-2 disabled:opacity-35 aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-pressed:enabled:hover:bg-primary " +
                    (from && selected && day > from && day < selected ? "bg-accent text-accent-foreground" : "")}
                  onClick={() => choose(day)}
                  onKeyDown={event => {
                    const offset = offsets[event.key];
                    if (!offset) return;
                    event.preventDefault();
                    const next = addDays(day, offset);
                    if (!outsideRange(next)) {
                      move(next);
                      requestAnimationFrame(() => active.current?.focus());
                    }
                  }}>{index + 1}</button>;
              })}
            </div>
            {(shortcuts || (clearable && selected)) && <div className="mt-2 flex gap-2 border-t pt-2">
              {shortcuts && <>
                <Button variant="ghost" size="sm" type="button" disabled={outsideRange(anchor)} onClick={() => choose(anchor)}>Today</Button>
                <Button variant="ghost" size="sm" type="button" disabled={outsideRange(addDays(anchor, 1))}
                  onClick={() => choose(addDays(anchor, 1))}>Tomorrow</Button>
              </>}
              {clearable && selected && <Button variant="ghost" size="sm" type="button" onClick={() => choose(null)}>Clear date</Button>}
            </div>}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}
