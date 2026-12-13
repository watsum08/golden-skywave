"use client";

import { useState } from "react";

export function BedPicker({ beds, guests }: { beds: number[]; guests: { name: string; field: string }[] }) {
  const [choices, setChoices] = useState<(number | "")[]>(() => guests.map((_, i) => beds[i] ?? ""));
  return <fieldset className="grid gap-3">
    <legend className="mb-2 font-semibold">Dorm beds</legend>
    {guests.map(({ name, field }, index) => (
      <label key={field} className="grid grid-cols-2 items-center gap-2 text-sm">
        <span className="break-words">{name || "Guest " + (index + 1)}</span>
        <select name={field} required value={choices[index] ?? ""}
          onChange={event => {
            const bed = Number(event.target.value);
            setChoices(previous => previous.map((n, i) =>
              i === index ? bed : n === bed ? previous[index] : n));
          }}>
          <option value="" disabled>Choose bed</option>
          {beds.map(n => <option key={n} value={n}>Bed {n}{choices.includes(n) && choices[index] !== n ? " · swap" : ""}</option>)}
        </select>
      </label>
    ))}
  </fieldset>;
}
