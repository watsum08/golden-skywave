import { paymentLabels } from "@/lib/payment-methods";
import Link from "@/components/layout/link";
import { BackLink } from "@/components/layout/back-link";
import { Eye } from "lucide-react";
import { notFound } from "next/navigation";
import { Prisma } from "@prisma/client";
import { PageContainer } from "@/components/layout/PageContainer";
import { IdViewer } from "@/components/check-ins/id-viewer";
import { supervisors } from "@/lib/staff-roles";
import { Button } from "@/components/ui/button";
import { documentFields, documentFor, documentProblem, matchesStayDocument, stayDocumentFields, type Side } from "@/lib/id-documents";
import { displayName, masked } from "@/lib/guests";
import { NotesPanel } from "@/components/notes/notes-panel";
import { loadStaffNotes } from "@/lib/staff-notes";
import { NationalityLabel } from "@/components/ui/nationality-label";
import { prisma } from "@/lib/prisma";
import { requireBookingPage } from "@/lib/reservations/access";
import { iso, pesos } from "@/lib/reservations/calendar";

const localDay = (value: Date) => value.toLocaleDateString("sv-SE", { timeZone: "Asia/Manila" });
const label = (value: string) => value.replaceAll("_", " ").toLowerCase();

export default async function GuestProfile({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ notesPage?: string }>;
}) {
  const actor = await requireBookingPage();
  const { id } = await params;
  const { notesPage } = await searchParams;
  const guest = await prisma.guest.findUnique({
    where: { id },
    select: {
      firstName: true, middleName: true, lastName: true, nationality: true, phoneNumber: true,
      email: true, isSeniorCitizen: true, ...documentFields,
      checkInGuests: {
        orderBy: { checkIn: { checkInDate: "desc" } },
        select: {
          isPrimaryGuest: true,
          ...stayDocumentFields,
          checkIn: {
            select: {
              id: true, status: true, checkInDate: true, checkOutDate: true, actualCheckOutAt: true,
              room: { select: { roomNumber: true } },
              guests: {
                where: { guestId: { not: id } },
                select: { guest: { select: { id: true, firstName: true, middleName: true, lastName: true } } },
              },
              payments: {
                orderBy: { paidAt: "desc" },
                select: { id: true, paidAt: true, method: true, status: true, amount: true, receiptNumber: true },
              },
            },
          },
        },
      },
    },
  });
  if (!guest) notFound();
  const staffNotes = await loadStaffNotes({ kind: "guest", id, page: notesPage, level: actor.level });
  const visits = guest.checkInGuests.filter(({ checkIn }) =>
    checkIn.status === "CHECKED_IN" || checkIn.status === "CHECKED_OUT");
  const current = visits.filter(({ checkIn }) => checkIn.status === "CHECKED_IN");
  const payments = guest.checkInGuests.flatMap(({ checkIn, isPrimaryGuest }) =>
    checkIn.payments.map(payment => ({ payment, isPrimaryGuest, stay: checkIn.id, room: checkIn.room.roomNumber })))
    .sort((a, b) => +b.payment.paidAt - +a.payment.paidAt);
  const total = payments.reduce((sum, { payment, isPrimaryGuest }) =>
    isPrimaryGuest && payment.status === "PAID" ? sum.add(payment.amount) : sum, new Prisma.Decimal(0));
  const ids: Side[] = ["primary"];
  if (guest.isSeniorCitizen || guest.seniorCitizenIdNumber) ids.push("senior");

  return (
    <PageContainer>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <BackLink href="/guests">Back to guests</BackLink>
            <h1 className="mt-1 text-3xl font-bold">{displayName(guest)}</h1>
            <p className="text-muted-foreground">
              {<NationalityLabel value={guest.nationality} empty="Nationality not recorded" />}{guest.isSeniorCitizen && " · Senior citizen"}
              {visits.length > 1 && " · Returning guest"}
            </p>
          </div>
          {current.length ? current.map(({ checkIn }) => (
            <Button asChild key={checkIn.id}>
              <Link href={"/check-ins/" + checkIn.id}>In-house · Room {checkIn.room.roomNumber}</Link>
            </Button>
          )) : <Button asChild><Link href={"/check-ins/new?guestId=" + id}>Start check-in</Link></Button>}
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <section className="space-y-3 rounded-xl border bg-card p-5">
            <h2 className="text-lg font-semibold">Overview</h2>
            <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-2 text-sm [&_dt]:text-muted-foreground">
              <dt>Phone</dt><dd>{guest.phoneNumber || "Not recorded"}</dd>
              <dt>Email</dt><dd className="break-all">{guest.email || "Not recorded"}</dd>
              <dt>Visits</dt><dd>{visits.length}</dd>
              <dt>Last visit</dt><dd>{visits.length ? iso(visits[0].checkIn.checkInDate) : "No visits"}</dd>
            </dl>
          </section>
          <section className="space-y-3 rounded-xl border bg-card p-5">
            <h2 className="text-lg font-semibold">Identification</h2>
            {ids.map(kind => {
              const doc = documentFor(guest, kind);
              const issue = documentProblem(doc);
              const stay = current.find(entry => matchesStayDocument(entry, kind, doc));
              return (
                <div className="space-y-1 border-t pt-2 text-sm" key={kind}>
                  <p className="font-medium">{kind === "senior" ? "Senior Citizen ID" : doc.type?.replaceAll("_", " ") || "Primary ID"} · {masked(doc.number)}</p>
                  {!issue && (stay || supervisors.includes(actor.level)) &&
                    <IdViewer guest={id} documentKind={kind} context={stay ? { kind: "stay", stay: stay.checkIn.id } : { kind: "review" }} />}
                  {doc.expiry && <p>Valid through {iso(doc.expiry)}</p>}
                  <p className="text-muted-foreground">{doc.deleted ? "Photos deleted " + localDay(doc.deleted)
                    : doc.until ? "Photo retention ends " + localDay(doc.until) : "Photo retention date unknown"}</p>
                  <p className={issue ? "text-primary" : "text-muted-foreground"}>
                    {issue ? issue + " A new front photo is required." : "Eligible for reuse if the front photo is available at check-in."}
                  </p>
                </div>
              );
            })}
          </section>
        </div>
        <NotesPanel {...staffNotes} />

        <section className="rounded-xl border bg-card p-5">
          <h2 className="mb-3 text-lg font-semibold">Stay history</h2>
          {!guest.checkInGuests.length && <p className="text-muted-foreground">No stays recorded.</p>}
          {guest.checkInGuests.map(({ checkIn: stay, isPrimaryGuest }) => (
            <div key={stay.id} className="flex flex-wrap items-center justify-between gap-3 border-t py-4 text-sm">
              <div>
                <p className="font-semibold">Room {stay.room.roomNumber} · {iso(stay.checkInDate)} to {stay.actualCheckOutAt
                  ? localDay(stay.actualCheckOutAt) : stay.checkOutDate ? iso(stay.checkOutDate) : "Open"}</p>
                <p className="capitalize text-muted-foreground">{label(stay.status)} · {isPrimaryGuest ? "Lead guest" : "Companion"}</p>
                {stay.guests.length > 0 && <p className="mt-1">With {stay.guests.map(({ guest: other }, i) =>
                  <Link key={other.id} href={"/guests/" + other.id} className="text-primary hover:underline">
                    {i > 0 && ", "}{displayName(other)}
                  </Link>)}</p>}
              </div>
              <Button asChild variant="outline" size="sm">
                <Link href={"/check-ins/" + stay.id + (stay.status === "PENDING_PAYMENT" ? "/payment" : "")}>
                  {stay.status === "PENDING_PAYMENT" ? "Resume payment" : <><Eye aria-hidden /> View stay</>}
                </Link>
              </Button>
            </div>
          ))}
        </section>
        <section className="rounded-xl border bg-card p-5">
          <h2 className="text-lg font-semibold">Payments</h2>
          <p className="text-2xl font-semibold text-primary">{pesos(total.toFixed(2))}</p>
          <p className="mb-4 text-sm text-muted-foreground">Paid on stays as lead guest. Companion stays are excluded. Payments are recorded per stay, not per payer.</p>
          {!payments.length && <p className="text-sm">No payment records.</p>}
          {payments.map(({ payment, room, stay, isPrimaryGuest }) => (
            <div key={payment.id} className="flex flex-wrap items-center justify-between gap-3 border-t py-3 text-sm">
              <div>
                <p>{localDay(payment.paidAt)} · Room {room} · {isPrimaryGuest ? "Lead guest" : "Companion"}</p>
                <p className="text-muted-foreground">{paymentLabels[payment.method]} · {label(payment.status)}</p>
              </div>
              <div className="text-right">
                <p className="font-medium">{pesos(payment.amount.toString())}</p>
                {payment.status === "PAID" && <Link className="text-primary hover:underline"
                  href={`/check-ins/${stay}/receipt/${payment.id}`}>Receipt {payment.receiptNumber}</Link>}
              </div>
            </div>
          ))}
        </section>
      </div>
    </PageContainer>
  );
}
