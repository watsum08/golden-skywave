import Link from "@/components/layout/link";
import { Eye } from "lucide-react";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { guestRooms } from "@/lib/rooms";
import { StaffAccount, staffAccountSelect } from "@/components/layout/staff-account";
import { reservationSources, sourceLabel } from "@/lib/reservations/sources";
import { PageContainer } from "@/components/layout/PageContainer";
import Form from "next/form";
import { SubmitButton } from "@/components/ui/submit-button";
import { DateField } from "@/components/ui/date-field";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { requireBookingPage } from "@/lib/reservations/access";
import { supervisors } from "@/lib/staff-roles";
import { dateOnly, dayLabel, iso, pesos, today } from "@/lib/reservations/calendar";
import { allocation, summarize } from "./summary";

const views = { today: "Arrivals today", upcoming: "Upcoming", attention: "Needs attention", all: "All" };
const statuses = ["CONFIRMED", "PENDING_PAYMENT", "CHECKED_IN", "CHECKED_OUT", "CANCELLED", "NO_SHOW"];

export default async function Reservations({ searchParams }: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const actor = await requireBookingPage();
  const raw = await searchParams;
  const params = Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v === "string"));
  const view = params.view && Object.hasOwn(views, params.view) ? params.view : "today";
  const day = today();
  const where: Prisma.ReservationWhereInput = {};
  if (view === "today") where.arrival = day;
  if (view === "upcoming") {
    where.arrival = { gt: day };
    where.status = "CONFIRMED";
  }
  if (view === "attention") where.status = { in: ["CONFIRMED", "CONVERTED"] };
  if (params.room) where.roomId = params.room;
  const query = typeof params.q === "string" ? params.q.trim() : "";
  const and: Prisma.ReservationWhereInput[] = query.split(/\s+/).filter(Boolean).map(word => {
    const contains = { contains: word, mode: "insensitive" as const };
    return { OR: [{ confirmationCode: contains }, { leadFirstName: contains }, { leadLastName: contains }] };
  });
  let invalid = false;
  try {
    if (params.from) and.push({ arrival: { gte: dateOnly(params.from) } });
    if (params.to) and.push({ arrival: { lte: dateOnly(params.to) } });
    invalid = !!params.from && !!params.to && params.to < params.from;
  } catch { invalid = true; }
  where.AND = and;
  const channel = typeof params.source === "string" ? params.source : "";
  if (channel === "DIRECT" || channel === "BOOKING_COM" || channel === "AGODA") where.source = channel;
  if (channel === "UNKNOWN") where.source = null;
  const [rooms, bookings] = await Promise.all([
    prisma.room.findMany({
      where: guestRooms,
      select: { id: true, roomNumber: true, name: true }, orderBy: { roomNumber: "asc" },
    }),
    invalid ? [] : prisma.reservation.findMany({
      where,
      select: {
        ...allocation, id: true, confirmationCode: true, arrival: true, departure: true,
        leadFirstName: true, leadLastName: true, guestCount: true, status: true, nightlyRate: true,
        source: true, createdBy: { select: staffAccountSelect },
      },
      orderBy: [{ arrival: "asc" }, { room: { roomNumber: "asc" } }, { id: "asc" }],
    }),
  ]);
  const rows = bookings.map(b => ({ b, ...summarize(b, day) })).filter(row =>
    (view !== "attention" || row.attention) && (!params.status || params.status === row.status));
  return (
    <PageContainer>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold">Reservations</h1>
            <p className="text-sm text-muted-foreground">Property date {iso(day)} · Cebu</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {supervisors.includes(actor.level) && <Button asChild variant="outline"><Link href="/reservations/channels">Channel calendar</Link></Button>}
            <Button asChild><Link href="/reservations/new">Reserve</Link></Button>
          </div>
        </div>
        <nav className="flex flex-wrap gap-2" aria-label="Reservation lists">
          {Object.entries(views).map(([id, label]) => (
            <Button asChild key={id} variant={view === id ? "default" : "outline"}>
              <Link aria-current={view === id ? "page" : undefined} href={"/reservations?view=" + id}>{label}</Link>
            </Button>
          ))}
        </nav>
        <Form action="/reservations" key={JSON.stringify(params)} className="grid items-end gap-3 rounded-xl border bg-card p-4 text-sm sm:grid-cols-2 xl:grid-cols-[2fr_repeat(5,minmax(0,1fr))_auto]">
          <input type="hidden" name="view" value={view} />
          <label>Search this list<Input name="q" defaultValue={query} placeholder="Guest or code" /></label>
          <DateField name="from" label="Arrival from" today={iso(day)} defaultValue={params.from} clearable />
          <DateField name="to" label="Arrival through" today={iso(day)} defaultValue={params.to} clearable />
          <label>Room<select name="room" defaultValue={params.room}>
            <option value="">All rooms</option>
            {rooms.map(r => <option key={r.id} value={r.id}>{r.roomNumber}{r.name && " · " + r.name}</option>)}
          </select></label>
          <label>Status<select name="status" defaultValue={params.status}>
            <option value="">All statuses</option>
            {statuses.map(s => <option key={s} value={s}>{s.replaceAll("_", " ")}</option>)}
          </select></label>
          <label>Booking source<select name="source" defaultValue={channel}>
            <option value="">All sources</option>
            {Object.entries(reservationSources).map(([value, label]) =>
              <option key={value} value={value}>{label}</option>
            )}
            <option value="UNKNOWN">Source not recorded</option>
          </select></label>
          <SubmitButton pendingLabel="Filtering…" variant="outline">Apply filters</SubmitButton>
        </Form>
        {invalid ? <p role="alert">Check the arrival date range.</p> : rows.length === 0 ?
          <p className="rounded-xl border border-dashed p-8 text-center text-muted-foreground">No reservations in this list. <Link className="text-primary" href="/reservations?view=all">View all</Link></p> :
          <div className="overflow-x-auto rounded-xl border bg-card">
            <table className="w-full whitespace-nowrap text-left text-sm">
              <thead className="bg-muted text-muted-foreground"><tr>
                {["Lead guest", "Arrival / departure", "Room", "Guests", "Source / entered by", "Quote", "Status", "Next step"].map(h =>
                  <th key={h} className="p-4 font-medium">{h}</th>)}
              </tr></thead>
              <tbody>{rows.map(({ b, subtotal, status, next, overdue, notReady }) => (
                <tr key={b.id} className="border-t hover:bg-muted">
                  <td className="p-4"><Link className="font-medium hover:underline" href={"/reservations/" + b.id}>
                    {b.leadFirstName} {b.leadLastName}<span className="block text-xs text-primary">{b.confirmationCode}</span>
                  </Link></td>
                  <td className="space-y-1 p-4">
                    <time dateTime={iso(b.arrival)} className="block font-medium">
                      <span className="sr-only">Arrival </span>{dayLabel.format(b.arrival)}
                    </time>
                    <time dateTime={iso(b.departure)} className="block text-muted-foreground">
                      <span className="sr-only">Departure </span>{dayLabel.format(b.departure)}
                    </time>
                  </td>
                  <td className="p-4">{b.room.roomNumber} · {b.room.name || b.room.type}</td>
                  <td className="p-4">{b.guestCount}</td>
                  <td className="p-4">
                    <p className="font-medium">{sourceLabel(b.source)}</p>
                    <div className="mt-1 text-xs text-muted-foreground"><StaffAccount account={b.createdBy} /></div>
                  </td>
                  <td className="p-4">{pesos(subtotal)}</td>
                  <td className="p-4 text-xs">{status.replaceAll("_", " ")}
                    {overdue && <p className="text-primary">Overdue arrival</p>}
                    {notReady && <p className="text-primary">Room not ready</p>}
                  </td>
                  <td className="p-4"><Link className="inline-flex items-center gap-1.5 text-primary underline-offset-4 hover:underline"
                    href={next?.href ?? "/reservations/" + b.id}>
                    {next?.label === "View stay" && <Eye className="size-4 shrink-0" aria-hidden />}
                    {next?.label ?? "View details"}
                  </Link></td>
                </tr>
              ))}</tbody>
            </table>
          </div>}
      </div>
    </PageContainer>
  );
}
