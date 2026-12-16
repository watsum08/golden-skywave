"use client";

import { useState } from "react";
import { CheckCircle2, Search } from "lucide-react";
import { pesos } from "@/lib/reservations/calendar";
import type { CheckInRoomStatus } from "@/lib/check-in-rooms";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type PickerRoom = {
  id: string;
  roomNumber: string;
  name: string | null;
  type: string;
  remainingCapacity: number;
  baseRatePerNight: string;
  subtotal?: string;
  status?: CheckInRoomStatus;
};

const readyTone = "bg-teal-400/10 text-teal-300";
const holdTone = "bg-primary/10 text-primary";
const blockedTone = "bg-rose-400/10 text-rose-300";
const neutralTone = "bg-muted text-muted-foreground";
const statuses: Record<CheckInRoomStatus, { label: string; tone: string }> = {
  AVAILABLE: { label: "Available", tone: readyTone },
  RESERVED: { label: "Reserved today", tone: holdTone },
  OCCUPIED: { label: "Occupied", tone: "bg-sky-400/10 text-sky-300" },
  FULL: { label: "Full", tone: "bg-sky-400/10 text-sky-300" },
  CLEANING: { label: "Cleaning", tone: holdTone },
  MAINTENANCE: { label: "Maintenance", tone: blockedTone },
  OUT_OF_ORDER: { label: "Out of order", tone: blockedTone },
  STORAGE: { label: "Storage", tone: neutralTone },
  CONFIRM_BEDS: { label: "Confirm bed assignments", tone: holdTone },
  PARTY_TOO_LARGE: { label: "Too small for this party", tone: neutralTone },
  UNAVAILABLE_FOR_DATES: { label: "Unavailable for these dates", tone: holdTone },
  CHECKING: { label: "Checking dates", tone: neutralTone },
  UNVERIFIED: { label: "Dates unverified", tone: neutralTone },
};

const floor = (room: PickerRoom) => room.roomNumber.trim()[0];
const category = (room: PickerRoom) => room.name || room.type;
const canSelect = (room: PickerRoom) => !room.status || room.status === "AVAILABLE";

function RoomDetails({ room, showStayPrice = false }: { room: PickerRoom; showStayPrice?: boolean }) {
  const dorm = room.type === "DORM";
  const capacity = room.remainingCapacity;
  const stayPrice = showStayPrice && room.subtotal;
  const status = room.status ? statuses[room.status] : undefined;
  const badge = status && <span className={"inline-block rounded-md px-2 py-0.5 text-xs font-medium " + status.tone}>{status.label}</span>;
  if (!canSelect(room)) return <>
    <span className="min-w-0 font-semibold">Room {room.roomNumber} · {category(room)}</span>
    <span className="max-w-36 text-right">{badge}</span>
  </>;
  return <>
    <span className="min-w-0">
      <span className="block font-semibold">Room {room.roomNumber} · {category(room)}</span>
      <span className="text-xs text-muted-foreground">
        {capacity} {dorm ? (capacity === 1 ? "bed free" : "beds free") : (capacity === 1 ? "guest max" : "guests max")}
        {stayPrice && <> · <span className="inline-block">{pesos(room.baseRatePerNight)} {dorm ? "per bed / night" : "per night"}</span></>}
      </span>
      {badge && <span className="mt-1 block">{badge}</span>}
    </span>
    <span className="shrink-0 text-right">
      <span className="block font-medium">{pesos(stayPrice || room.baseRatePerNight)}</span>
      <span className="text-xs text-muted-foreground">{stayPrice ? "entire stay" : dorm ? "per bed / night" : "per night"}</span>
    </span>
  </>;
}

export function RoomPicker({ rooms, selected, locked, onSelect }: {
  rooms: PickerRoom[];
  selected?: PickerRoom;
  locked: boolean;
  onSelect: (room: PickerRoom) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [query, setQuery] = useState("");
  const [level, setLevel] = useState("");
  const [type, setType] = useState("");
  const floors = [...new Set(rooms.map(floor))].sort();
  const types = [...new Set(rooms.map(category))].sort();
  const matches = rooms.filter(room =>
    (!level || floor(room) === level) &&
    (!type || category(room) === type) &&
    (room.roomNumber + " " + category(room)).toLowerCase().includes(query.trim().toLowerCase())
  );
  function reset() {
    setLevel("");
    setType("");
    setQuery("");
  }
  function choose(room: PickerRoom) {
    if (!canSelect(room)) return;
    onSelect(room);
    reset();
    setEditing(false);
  }

  return <div className="space-y-3">
    {selected && <div className="space-y-2 rounded-lg border border-primary/60 bg-accent p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-sm font-medium text-primary">
          <CheckCircle2 className="size-4" /> {locked ? "Reserved room" : "Selected room"}
        </span>
        {!locked && <Button type="button" size="xs" variant="link" aria-expanded={editing}
          onClick={() => setEditing(!editing)}>{editing ? "Cancel" : "Change room"}</Button>}
      </div>
      <div className="flex justify-between gap-2"><RoomDetails room={selected} /></div>
    </div>}
    {!locked && (!selected || editing) && <>
      <div className="relative">
        <Search aria-hidden className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input className="pl-9" type="search" aria-label="Find room" placeholder="Room number or name"
          autoComplete="off" value={query} onChange={e => setQuery(e.target.value)}
          onKeyDown={e => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            const exact = matches.find(room => room.roomNumber === query.trim());
            if (exact || matches.length === 1) choose(exact ?? matches[0]);
          }} />
      </div>
      <div className="grid grid-cols-[2fr_3fr] gap-2">
        <select aria-label="Floor" value={level} onChange={e => setLevel(e.target.value)}>
          <option value="">All floors</option>
          {floors.map(f => <option key={f} value={f}>Floor {f}</option>)}
        </select>
        <select aria-label="Room type" value={type} onChange={e => setType(e.target.value)}>
          <option value="">All room types</option>
          {types.map(t => <option key={t} value={t}>{t}</option>)}
        </select>
      </div>
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span role="status">{matches.length} of {rooms.length} rooms</span>
        {(level || type || query) && <Button type="button" variant="link" size="xs" onClick={reset}>Clear filters</Button>}
      </div>
      <div key={JSON.stringify([level, type, query])} className="max-h-72 space-y-1.5 overflow-y-auto overscroll-contain pr-1">
        {matches.length === 0 && <p className="py-2 text-muted-foreground">No rooms match these filters.</p>}
        {matches.map(room => (
          <button key={room.id} type="button" aria-pressed={room.id === selected?.id} disabled={!canSelect(room)}
            onClick={() => choose(room)}
            className="flex w-full items-center justify-between gap-2 rounded-lg border p-3 text-left enabled:hover:border-primary/70 enabled:hover:bg-muted focus-visible:-outline-offset-2 disabled:cursor-not-allowed disabled:bg-background/50 aria-pressed:border-primary aria-pressed:bg-accent">
            <RoomDetails room={room} showStayPrice />
          </button>
        ))}
      </div>
    </>}
  </div>;
}
