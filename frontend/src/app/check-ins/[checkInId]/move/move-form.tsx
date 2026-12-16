"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { moveStayAction } from "../move-actions";

const fieldClass = "w-full rounded-md border bg-background px-3 py-2";

export function MoveForm({ id, version, currentRoomId, rooms, guests }: {
  id: string;
  version: string;
  currentRoomId: string;
  rooms: { id: string; label: string; beds: number[] }[];
  guests: { id: string; label: string; bed: number | null }[];
}) {
  const [error, action, pending] = useActionState(moveStayAction, "");
  const [destination, setDestination] = useState("");
  const [guestId, setGuestId] = useState("");
  const [assignedBeds, setAssignedBeds] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const room = rooms.find(option => option.id === destination);
  const sameRoom = room?.id === currentRoomId;
  const activeGuests = sameRoom ? guests.filter(guest => guest.id === guestId) : guests;
  const selectedBeds = activeGuests.map(guest => assignedBeds[guest.id]).filter(Boolean);
  const duplicateBed = new Set(selectedBeds).size !== selectedBeds.length;

  return <form action={action} className="space-y-5 rounded-xl border bg-card p-5">
    <input type="hidden" name="checkInId" value={id} />
    <input type="hidden" name="version" value={version} />
    <fieldset disabled={pending} className="space-y-4">
      <label className="grid gap-2 text-sm">
        Destination
        <select name="destination" required className={fieldClass} value={destination}
          onChange={event => {
            setDestination(event.target.value);
            setGuestId("");
            setAssignedBeds({});
          }}>
          <option value="">Select a destination</option>
          {rooms.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
        </select>
      </label>
      {sameRoom && <label className="grid gap-2 text-sm">
        Guest to move
        <select name="guest" required className={fieldClass} value={guestId}
          onChange={event => { setGuestId(event.target.value); setAssignedBeds({}); }}>
          <option value="">Select a guest</option>
          {guests.map(guest => <option key={guest.id} value={guest.id}>{guest.label} · Bed {guest.bed}</option>)}
        </select>
      </label>}
      {!!room?.beds.length && activeGuests.map(guest => <label key={guest.id} className="grid gap-2 text-sm">
        New bed for {guest.label}
        <select name={"bed-" + guest.id} required className={fieldClass} value={assignedBeds[guest.id] ?? ""}
          onChange={event => setAssignedBeds({ ...assignedBeds, [guest.id]: event.target.value })}>
          <option value="">Select a ready bed</option>
          {room.beds.map(bed => <option key={bed} value={bed}>Bed {bed}</option>)}
        </select>
      </label>)}
      <label className="grid gap-2 text-sm">
        Reason for the move
        <textarea className={fieldClass} name="reason" required maxLength={500} rows={3}
          value={reason} onChange={event => setReason(event.target.value)} />
      </label>
    </fieldset>
    {duplicateBed && <p role="alert" className="text-sm text-destructive">Choose a different bed for each guest.</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <Button type="submit" disabled={pending || !room || (sameRoom && !guestId) || duplicateBed}>
      {pending ? "Saving move…" : "Confirm move"}
    </Button>
  </form>;
}
