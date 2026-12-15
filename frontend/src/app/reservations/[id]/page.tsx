import Link from "@/components/layout/link";
import { notFound } from "next/navigation";
import { StaffAccount, staffAccountSelect } from "@/components/layout/staff-account";
import { sourceLabel } from "@/lib/reservations/sources";
import { PageContainer } from "@/components/layout/PageContainer";
import { Button } from "@/components/ui/button";
import { NationalityLabel } from "@/components/ui/nationality-label";
import { prisma } from "@/lib/prisma";
import { requireBookingPage } from "@/lib/reservations/access";
import { iso, pesos, today } from "@/lib/reservations/calendar";
import { BookingForm, ReleaseForm } from "../booking-form";
import { allocation, summarize } from "../summary";

export default async function ReservationDetail({ params }: { params: Promise<{ id: string }> }) {
  await requireBookingPage();
  const { id } = await params;
  const b = await prisma.reservation.findUnique({
    where: { id },
    include: {
      ...allocation,
      createdBy: { select: staffAccountSelect },
      events: {
        orderBy: { version: "desc" },
        include: { actor: { select: { firstName: true, lastName: true } } },
      },
    },
  });
  if (!b) notFound();
  const day = today();
  const { status, overdue, notReady, next, subtotal } = summarize(b, day);
  const { version, leadFirstName, leadLastName, guestCount, roomId } = b;
  const arrival = iso(b.arrival);
  const departure = iso(b.departure);
  return (
    <PageContainer>
      <div className="space-y-5">
        <Link href="/reservations?view=all" className="text-sm text-primary">All reservations</Link>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div><h1 className="text-3xl font-bold">{b.confirmationCode}</h1>
            <p className="text-primary">{status.replaceAll("_", " ")}</p>
          </div>
          {next && <Button asChild><Link href={next.href}>{next.label}</Link></Button>}
        </div>
        <div className="grid gap-4 rounded-xl border bg-card p-5 sm:grid-cols-2 xl:grid-cols-4">
          <div><h2 className="font-semibold">{leadFirstName} {leadLastName}</h2>
            {b.leadNationality && <p><NationalityLabel value={b.leadNationality} /></p>}
            <p>{b.phone}</p><p className="break-all">{b.email}</p></div>
          <div><h2 className="font-semibold">Room {b.room.roomNumber} · {b.room.name || b.room.type}</h2>
            <p>{arrival} to {departure}</p><p>Guests · {guestCount}</p></div>
          <div className="min-w-0">
            <h2 className="font-semibold">{sourceLabel(b.source)}</h2>
            {b.externalReference && <p className="break-all">Booking reference {b.externalReference}</p>}
            <p className="mt-1 text-sm text-muted-foreground">Entered by <StaffAccount account={b.createdBy} /></p>
          </div>
          <div><h2 className="font-semibold">Quoted subtotal · {pesos(subtotal)}</h2>
            <p>{pesos(b.nightlyRate.toString())} per {b.room.type === "DORM" ? "bed per " : ""}night</p></div>
        </div>
        {overdue && <p className="text-primary">Arrival overdue. Amend dates before check-in or record a no-show.</p>}
        {notReady && <p className="text-primary">Room unavailable for check-in. Check occupancy or reassign this booking.</p>}
        {b.status === "CONFIRMED" && (
          <div key={version} className="space-y-4">
            <details className="rounded-xl border p-4">
              <summary className="cursor-pointer font-semibold text-primary">Amend reservation</summary>
              <div className="mt-4"><BookingForm requestId={b.requestId} today={iso(day)} initial={{
                id, version, arrival, departure, guestCount, roomId, leadFirstName, leadLastName,
                leadNationality: b.leadNationality,
                phone: b.phone ?? "", email: b.email ?? "", subtotal,
                source: b.source, externalReference: b.externalReference,
              }} /></div>
            </details>
            <details className="rounded-xl border p-4">
              <summary className="cursor-pointer font-medium">{overdue ? "Cancellation or no-show" : "Cancel reservation"}</summary>
              <div className="mt-4"><ReleaseForm edit={{ id, version }} overdue={overdue} /></div>
            </details>
          </div>
        )}
        <section className="rounded-xl border bg-card p-5">
          <h2 className="mb-3 text-lg font-semibold">Reservation history</h2>
          {b.events.map(event => (
            <div key={event.id} className="border-t py-3 text-sm">
              <p>{event.status.replaceAll("_", " ")} · {event.reason}</p>
              <p className="text-muted-foreground">{event.actor.firstName} {event.actor.lastName} · {event.createdAt.toLocaleString("en-PH", { timeZone: "Asia/Manila" })}</p>
            </div>
          ))}
        </section>
      </div>
    </PageContainer>
  );
}
