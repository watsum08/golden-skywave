"use client";

import type { ReservationSource } from "@prisma/client";
import { useActionState, useEffect, useState } from "react";
import { BedDouble, CalendarDays, LoaderCircle, Minus, Plus, RefreshCw, UserRound } from "lucide-react";
import { RoomPicker } from "@/components/check-ins/room-picker";
import { StayDates } from "@/components/check-ins/stay-dates";
import { SubmitButton } from "@/components/ui/submit-button";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NationalityPicker } from "@/components/ui/nationality-picker";
import { dateOnly, iso, pesos, type Offer } from "@/lib/reservations/calendar";
import { isOtaSource, reservationSources } from "@/lib/reservations/sources";
import { releaseBooking, saveBooking, searchRooms } from "./actions";

type Edit = { id: string; version: number };
type Initial = Edit & {
  arrival: string; departure: string; guestCount: number; roomId: string;
  leadFirstName: string; leadLastName: string; phone: string; email: string;
  leadNationality: string | null;
  subtotal: string;
  source: ReservationSource | null; externalReference: string | null;
};

export function BookingForm({ initial, today, requestId }: {
  initial?: Initial; today: string; requestId: string;
}) {
  const [arrival, setArrival] = useState(initial?.arrival ?? today);
  const [departure, setDeparture] = useState(initial?.departure ?? iso(new Date(+dateOnly(today) + 86400000)));
  const [count, setCount] = useState(String(initial?.guestCount ?? 1));
  const [source, setSource] = useState<ReservationSource | "">(initial?.source ?? "");
  const [externalReference, setExternalReference] = useState(initial?.externalReference ?? "");
  const [roomId, setRoom] = useState(initial?.roomId ?? "");
  const [contact, setContact] = useState({
    leadFirstName: initial?.leadFirstName ?? "", leadLastName: initial?.leadLastName ?? "",
    phone: initial?.phone ?? "", email: initial?.email ?? "",
  });
  const [edit] = useState(initial && { id: initial.id, version: initial.version });
  const [revision, refresh] = useState(0);
  const [result, setResult] = useState<{ key: string; offers: Offer[]; error?: string }>();
  const key = JSON.stringify([arrival, departure, count, revision]);
  const [error, action, saving] = useActionState(async (state: string, form: FormData) => {
    const failure = await saveBooking(edit, state, form);
    refresh(n => n + 1);
    return failure;
  }, "");

  const party = Number(count);
  const invalid = arrival < today ? "Choose an arrival date of today or later." :
    !Number.isSafeInteger(party) || party < 1 ? "Enter at least one guest." : "";

  useEffect(() => {
    if (invalid) return;
    let ignore = false;
    const timer = setTimeout(async () => {
      try {
        const response = await searchRooms(arrival, departure, party, edit);
        if (!ignore) setResult({ key, ...response });
      } catch {
        if (!ignore) setResult({ key, offers: [], error: "Unable to load availability." });
      }
    }, 250);
    return () => { ignore = true; clearTimeout(timer); };
  }, [key, arrival, departure, party, edit, invalid]);

  const current = result?.key === key ? result : undefined;
  const loading = !invalid && !current;
  const selected = current?.offers.find(room => room.id === roomId);
  const rooms = (current?.offers ?? []).map(offer => ({
    id: offer.id, name: offer.name, type: offer.type, roomNumber: offer.number,
    remainingCapacity: offer.remaining, baseRatePerNight: offer.rate, subtotal: offer.subtotal,
  }));
  const labels = {
    leadFirstName: "First name *", leadLastName: "Last name *", phone: "Phone", email: "Email",
  };
  return (
    <form action={action} onSubmit={event => {
      if (!selected || saving) event.preventDefault();
    }} className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(24rem,1fr)]">
      <input type="hidden" name="requestId" value={requestId} />
      <div className="min-w-0 space-y-5">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <CalendarDays className="size-5 text-primary" /> Stay details
              <span className="ml-auto text-xs font-normal tracking-normal text-muted-foreground">Cebu time</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-2">
            <StayDates today={today} locked={false} departure={departure} onChange={setDeparture}
              reservation={{ arrival, onArrivalChange: setArrival }} />
            <div className="space-y-2">
              <label className="block font-medium" htmlFor="reservation-guests">Guests</label>
              <div className="flex h-10 items-center rounded-lg border border-input bg-popover px-1">
                <Button type="button" size="icon" variant="ghost" aria-label="Remove guest"
                  disabled={party <= 1} onClick={() => setCount(String(party - 1))}><Minus /></Button>
                <Input id="reservation-guests" type="number" name="guestCount" min={1} required value={count}
                  className="h-8 flex-1 appearance-none border-0 text-center [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
                  onChange={e => setCount(e.target.value)} />
                <Button type="button" size="icon" variant="ghost" aria-label="Add guest"
                  onClick={() => setCount(String(Math.max(1, party + 1)))}><Plus /></Button>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><UserRound className="size-5 text-primary" /> Lead guest</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            {(Object.keys(labels) as (keyof typeof labels)[]).map(name => (
              <label key={name} className="grid min-w-0 gap-2 font-medium">{labels[name]}
                <Input name={name} value={contact[name]} required={name.startsWith("lead") || (name === "phone" && !contact.email.trim())}
                  maxLength={name === "phone" ? 50 : name === "email" ? 254 : 100}
                  type={name === "email" ? "email" : name === "phone" ? "tel" : "text"}
                  onChange={e => setContact({ ...contact, [name]: e.target.value })} />
              </label>
            ))}
            <NationalityPicker name="leadNationality" defaultValue={initial?.leadNationality ?? ""} />
            <p className="text-sm text-muted-foreground sm:col-span-2">
              Enter a phone number or email. {initial ? "Collect IDs at check-in." : "The PMS sends a confirmation to the email you enter."}
            </p>
            <label className="grid min-w-0 gap-2 font-medium">
              Booking source
              <select name="source" required={!initial || !!initial.source} value={source}
                onChange={event => {
                  setSource(event.target.value as ReservationSource | "");
                  setExternalReference("");
                }}>
                <option value="" disabled={!initial || !!initial.source}>
                  {initial ? "Source not recorded" : "Select a booking source"}
                </option>
                {Object.entries(reservationSources).map(([value, label]) =>
                  <option key={value} value={value}>{label}</option>
                )}
              </select>
            </label>
            {isOtaSource(source) && (
              <label className="grid min-w-0 gap-2 font-medium">
                {reservationSources[source]} booking reference
                <Input name="externalReference" required maxLength={128}
                  value={externalReference} onChange={event => setExternalReference(event.target.value)} />
              </label>
            )}
          </CardContent>
        </Card>
      </div>
      <Card className="min-w-0">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2"><BedDouble className="size-5 text-primary" /> Room selection</CardTitle>
            <Button type="button" variant="ghost" size="sm" className="text-muted-foreground"
              aria-label="Refresh availability" disabled={!!invalid || loading || saving} onClick={() => refresh(n => n + 1)}>
              <RefreshCw className={loading ? "motion-safe:animate-spin" : ""} /> Refresh
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {loading ? (
            <p role="status" className="flex items-center gap-2 py-4 text-muted-foreground">
              <LoaderCircle className="size-4 motion-safe:animate-spin" /> Checking availability…
            </p>
          ) : invalid || current?.error ? (
            <p role="alert" className="text-destructive">{invalid || current?.error}</p>
          ) : !rooms.length ? (
            <p role="status" className="text-muted-foreground">No rooms fit the entire stay. Try other dates or a smaller party.</p>
          ) : (
            <>
              {roomId && !selected && <p role="status" className="text-primary">
                The previous room is unavailable for this stay. Choose another room.
              </p>}
              <RoomPicker rooms={rooms} selected={rooms.find(r => r.id === roomId)} locked={false}
                onSelect={room => setRoom(room.id)} />
            </>
          )}
          {selected && (
            <div className="space-y-3 border-t pt-4" aria-live="polite">
              <input type="hidden" name="roomId" value={selected.id} />
              <input type="hidden" name="rate" value={selected.rate} />
              <input type="hidden" name="subtotal" value={selected.subtotal} />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">Stay subtotal</span>
                <span className="text-2xl font-semibold tracking-tight text-primary">{pesos(selected.subtotal)}</span>
              </div>
              <p>{selected.nights} {selected.nights === 1 ? "night" : "nights"} × {selected.units} {selected.type === "DORM" ? (selected.units === 1 ? "bed" : "beds") : "room"} × {pesos(selected.rate)}</p>
              {initial && initial.subtotal !== selected.subtotal &&
                <p className="text-primary">Previous quote {pesos(initial.subtotal)}. Stay changes use current rates.</p>}
              <p className="text-muted-foreground">Collect payment at check-in. Verified discounts apply then.</p>
            </div>
          )}
          {error && <p role="alert" className="text-destructive">{error}</p>}
          <SubmitButton className="w-full" pendingLabel="Saving…" disabled={!selected}>
            {initial ? "Save changes" : "Confirm reservation"}
          </SubmitButton>
        </CardContent>
      </Card>
    </form>
  );
}

export function ReleaseForm({ edit, overdue }: { edit: Edit; overdue: boolean }) {
  const [error, action] = useActionState(releaseBooking.bind(null, edit), "");
  return (
    <form action={action} className="space-y-3" onSubmit={event => {
      const submit = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement;
      if (!window.confirm((submit?.value === "NO_SHOW" ? "Mark a no-show" : "Cancel this reservation") +
        " and release this room or beds? This cannot be undone.")) event.preventDefault();
    }}>
      <label>Reason (omit contact details)
        <Input required name="reason" maxLength={250} />
      </label>
      <div className="flex flex-wrap gap-3">
        <SubmitButton pendingLabel="Cancelling…" name="status" value="CANCELLED" variant="destructive">Cancel reservation</SubmitButton>
        {overdue && <SubmitButton pendingLabel="Updating…" name="status" value="NO_SHOW" variant="outline">Mark no-show</SubmitButton>}
      </div>
      {error && <p role="alert" className="text-destructive">{error}</p>}
    </form>
  );
}
