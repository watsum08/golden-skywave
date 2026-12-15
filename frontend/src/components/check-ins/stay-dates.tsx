"use client";

import { CalendarDays, LockKeyhole } from "lucide-react";
import { dateOnly, iso, nights } from "@/lib/reservations/calendar";
import { Button } from "@/components/ui/button";
import { DateField, addDays, dateFieldStyle, dayLabel, duration } from "@/components/ui/date-field";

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
      <DateField name="arrival" label="Arrival" today={today} first={today} shortcuts
        value={iso(arrival)} onChange={changeArrival} />
    ) : (
      <div className="space-y-2">
        <input id="checkInDate" type="hidden" name="checkInDate" value={today} />
        <p className="font-medium">Check-in · Today in Cebu</p>
        <div className={dateFieldStyle + " text-muted-foreground"}>
          <CalendarDays className="size-4 shrink-0" />
          <time dateTime={today}>{dayLabel.format(arrival)}</time>
          <LockKeyhole aria-label="Fixed date" className="ml-auto size-3.5" />
        </div>
      </div>
    )}
    <DateField name={reservation ? "departure" : "expectedCheckOutDate"}
      label={reservation ? "Departure" : "Expected check-out"} today={today} first={iso(addDays(arrival, 1))}
      start={iso(arrival)} value={departure} locked={locked} onChange={onChange} />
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
