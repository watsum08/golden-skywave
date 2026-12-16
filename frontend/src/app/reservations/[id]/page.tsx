import Link from "@/components/layout/link";
import { BackLink } from "@/components/layout/back-link";
import { Eye } from "lucide-react";
import { notFound } from "next/navigation";
import { StaffAccount, staffAccountSelect } from "@/components/layout/staff-account";
import { sourceLabel } from "@/lib/reservations/sources";
import { PageContainer } from "@/components/layout/PageContainer";
import { Button } from "@/components/ui/button";
import { NationalityLabel } from "@/components/ui/nationality-label";
import { prisma } from "@/lib/prisma";
import { requireBookingPage } from "@/lib/reservations/access";
import { dayLabel, iso, pesos, today } from "@/lib/reservations/calendar";
import { hotelAddress, hotelEmail, hotelLogoPath, hotelName, hotelWebsite } from "@/lib/hotel-contact";
import { reservationConfirmation } from "@/lib/reservations/confirmation";
import { confirmationEmailStatus, lastConfirmationEmail } from "@/lib/reservations/confirmation-delivery";
import { BookingForm, ReleaseForm } from "../booking-form";
import { allocation, summarize } from "../summary";
import { ConfirmationEmailButton, PrintConfirmationButton } from "./confirmation-controls";

export default async function ReservationDetail({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ email?: string }>;
}) {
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
  const confirmation = b.status === "CONFIRMED" || b.status === "CONVERTED" ? reservationConfirmation(b) : null;
  const emailEvent = b.status === "CONFIRMED" && b.email ? await lastConfirmationEmail(id, version) : null;
  const emailUnconfirmed = (await searchParams).email === "unconfirmed";
  const emailSent = emailEvent?.action === "RESERVATION_EMAIL_SENT";
  return (
    <PageContainer>
      <div className={confirmation ? "space-y-5 print:hidden" : "space-y-5"}>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <BackLink href="/reservations?view=all">Back to reservations</BackLink>
            <h1 className="mt-1 text-3xl font-bold">{b.confirmationCode}</h1>
            <p className="text-primary">{status.replaceAll("_", " ")}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {confirmation && <PrintConfirmationButton />}
            {next && <Button asChild><Link href={next.href}>
              {next.label === "View stay" && <Eye aria-hidden />}{next.label}
            </Link></Button>}
          </div>
        </div>
        <div className="grid gap-4 rounded-xl border bg-card p-5 sm:grid-cols-2 xl:grid-cols-4">
          <div><h2 className="font-semibold">{leadFirstName} {leadLastName}</h2>
            {b.leadNationality && <p><NationalityLabel value={b.leadNationality} /></p>}
            <p>{b.phone}</p><p className="break-all">{b.email}</p></div>
          <div><h2 className="font-semibold">Room {b.room.roomNumber} · {b.room.name || b.room.type}</h2>
            <p><time dateTime={arrival}>{dayLabel.format(b.arrival)}</time> to{" "}
              <time dateTime={departure}>{dayLabel.format(b.departure)}</time></p>
            <p>Guests · {guestCount}</p></div>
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
            <section className="flex flex-wrap items-start justify-between gap-3 rounded-xl border bg-card p-4">
              <div className="min-w-0">
                <h2 className="font-semibold">Confirmation email</h2>
                {b.email && <p className="break-all text-sm">{b.email}</p>}
                <p className="mt-1 text-sm text-muted-foreground" role="status">
                  {b.email
                    ? emailUnconfirmed && !emailEvent ? "Email delivery could not be confirmed" : confirmationEmailStatus(emailEvent?.action)
                    : "No guest email on file. Add one under Amend reservation to send a confirmation."}
                  {emailSent && emailEvent && <span> · {emailEvent.createdAt.toLocaleString("en-PH", {
                    timeZone: "Asia/Manila", dateStyle: "medium", timeStyle: "short",
                  })} Cebu</span>}
                </p>
              </div>
              {b.email && !emailSent && <ConfirmationEmailButton id={id} version={version} retry={!!emailEvent || emailUnconfirmed} />}
            </section>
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
      {confirmation && <article className="reservation-confirmation-print hidden print:block">
        <header className="mb-7 flex items-center gap-4 border-b pb-5">
          {/* The print view uses the original local logo at a fixed size. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={hotelLogoPath} alt="" width={64} height={64} />
          <div>
            <p className="text-sm font-semibold">{hotelName}</p>
            <h1 className="text-2xl font-bold">Reservation confirmation</h1>
          </div>
        </header>
        <div className="mb-5">
          <p className="text-sm">Confirmation code</p>
          <p className="text-xl font-bold">{confirmation.code}</p>
        </div>
        <dl className="mb-6">
          {confirmation.details.map(({ label, value }) => <div key={label} className="grid grid-cols-[2fr_3fr] gap-4 border-b py-2">
            <dt className="font-medium">{label}</dt><dd className="wrap-anywhere">{value}</dd>
          </div>)}
        </dl>
        <footer className="text-sm leading-relaxed">
          {hotelAddress.map(line => <p key={line}>{line}</p>)}
          <p>{hotelEmail} · <a href={hotelWebsite}>goldenskywave.com</a></p>
        </footer>
      </article>}
    </PageContainer>
  );
}
