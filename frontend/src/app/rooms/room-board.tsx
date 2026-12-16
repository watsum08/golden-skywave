"use client";

import { useState, type ReactNode } from "react";
import { BedDouble, Layers, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";

export type RoomTile = {
  id: string;
  number: string;
  label: string;
  dorm: boolean;
  available: boolean;
  card: ReactNode;
};

const typeOrder = ["Budega", "Single room", "Double room", "Triple room", "Mixed Dorm", "Female Dorm", "Male Dorm"];

function floorLabel(number: string) {
  const first = number.trim()[0];
  if (!/^[0-9]$/.test(first)) return "Other rooms";
  const suffix = first === "1" ? "st" : first === "2" ? "nd" : first === "3" ? "rd" : "th";
  return first + suffix + " floor";
}

function FilterButton({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <Button size="sm" type="button" variant={active ? "default" : "ghost"}
      aria-pressed={active} onClick={onClick}
      className={"max-sm:px-1.5 max-sm:text-xs " + (active ? "" : "border-border text-muted-foreground hover:border-input")}>
      {label}
    </Button>
  );
}

export function RoomBoard({ rooms }: { rooms: RoomTile[] }) {
  const [floor, setFloor] = useState("");
  const [type, setType] = useState("");
  const [availableOnly, setAvailableOnly] = useState(false);
  const filtered = Boolean(floor || type || availableOnly);
  const floors = [...new Set(rooms.map(room => floorLabel(room.number)))].sort();
  const labels = [...new Set(rooms.map(room => room.label))];
  const types = [
    ...typeOrder.filter(label => labels.includes(label)),
    ...labels.filter(label => !typeOrder.includes(label)),
  ];
  const results = rooms.filter(room =>
    (!floor || floorLabel(room.number) === floor) &&
    (!type || (type === "All dorms" ? room.dorm : room.label === type)) &&
    (!availableOnly || room.available)
  );

  function reset() {
    setFloor("");
    setType("");
    setAvailableOnly(false);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-baseline gap-3">
          <h1 className="text-3xl font-bold">Rooms</h1>
          <p role="status" className="text-sm text-muted-foreground">{results.length} of {rooms.length} shown</p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <label className="flex min-h-9 cursor-pointer items-center gap-2">
            <input type="checkbox" className="size-4" checked={availableOnly}
              onChange={event => setAvailableOnly(event.target.checked)} />
            Space available
          </label>
          <Button type="button" size="sm" variant="ghost" className="text-primary" onClick={reset} disabled={!filtered}>
            <RotateCcw aria-hidden /> Reset
          </Button>
        </div>
      </div>

      <div className="divide-y rounded-xl border bg-card px-4 text-sm sm:px-5">
        <div role="group" aria-label="Floor" className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center">
          <span className="flex w-28 shrink-0 items-center gap-2 font-medium">
            <Layers className="size-4 text-primary" aria-hidden /> Floor
          </span>
          <div className="grid grid-cols-2 gap-1.5 min-[365px]:grid-cols-4 sm:flex sm:flex-wrap">
            {["", ...floors].map(option =>
              <FilterButton key={option} label={option || "All floors"} active={floor === option}
                onClick={() => setFloor(option)} />)}
          </div>
        </div>
        <div role="group" aria-label="Room type" className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center">
          <span className="flex w-28 shrink-0 items-center gap-2 font-medium">
            <BedDouble className="size-4 text-primary" aria-hidden /> Room type
          </span>
          <div className="grid grid-cols-2 gap-1.5 min-[365px]:grid-cols-3 sm:flex sm:flex-wrap">
            <FilterButton label="All types" active={!type} onClick={() => setType("")} />
            {rooms.some(r => r.dorm) &&
              <FilterButton label="All dorms" active={type === "All dorms"} onClick={() => setType("All dorms")} />}
            {types.map(option =>
              <FilterButton key={option} label={option.replace(/ room$/i, "")} active={type === option}
                onClick={() => setType(option)} />)}
          </div>
        </div>
      </div>

      {availableOnly && <p className="text-sm text-muted-foreground">
        Shows physical space now, including open dorm beds. Check-in verifies reservations for the full stay.
      </p>}

      {results.length === 0 && (
        <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
          {rooms.length ? "No rooms match these filters." : "No rooms configured."}
          {filtered && <Button type="button" variant="link" onClick={reset}>Show all rooms</Button>}
        </div>
      )}

      {floors.map(label => {
        const group = results.filter(room => floorLabel(room.number) === label);
        if (!group.length) return null;
        return (
          <section key={label} aria-label={label}>
            <div className="mb-3 flex items-center gap-3">
              <h2 className="text-lg font-semibold">{label}</h2>
              <span className="text-sm text-muted-foreground">{group.length} {group.length === 1 ? "room" : "rooms"}</span>
              <span className="flex-1 border-t" />
            </div>
            <div className="grid auto-rows-[21rem] gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
              {group.map(room => <div key={room.id} className="min-w-0">{room.card}</div>)}
            </div>
          </section>
        );
      })}
    </div>
  );
}
