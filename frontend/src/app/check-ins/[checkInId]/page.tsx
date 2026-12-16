import { NotesPanel } from "@/components/notes/notes-panel";
import { loadStaffNotes } from "@/lib/staff-notes";
import { notesPath } from "@/lib/note-targets";
import { ArrowRight, StickyNote } from "lucide-react";
import { NationalityLabel } from "@/components/ui/nationality-label";
import { StaffAccount, staffAccountSelect } from "@/components/layout/staff-account";
import { PaymentCorrectionForm } from "@/components/check-ins/payment-correction-form";
import { isOtaPrepayment, paymentLabels } from "@/lib/payment-methods";
import Link from "@/components/layout/link";
import { BackLink } from "@/components/layout/back-link";
import { CheckInStatus, PaymentStatus, Prisma } from "@prisma/client";
import { notFound } from "next/navigation";

import { activeBeds, bedInventory, openTasks } from "@/lib/housekeeping";
import { ConfirmBeds } from "@/components/check-ins/confirm-beds";
import { IdViewer } from "@/components/check-ins/id-viewer";
import { documentFields, documentFor, matchesStayDocument, stayDocumentFields } from "@/lib/id-documents";
import { guestBenefit, outstanding, folioQuery } from "@/lib/folio";
import { dayLabel, iso, today } from "@/lib/reservations/calendar";
import { Folio } from "@/components/check-ins/folio";
import { DepositForm } from "@/components/check-ins/locker-deposits";
import { supervisors } from "@/lib/staff-roles";
import { PostCharge } from "@/components/check-ins/post-charge";
import { ReportLostKeycard } from "@/components/check-ins/report-lost-keycard";
import { SecurityDeposits } from "@/components/check-ins/keycard-deposits";
import { canApplyKeycardDeposit, refundableKeycardDeposit } from "@/lib/keycard-deposit";
import { masked } from "@/lib/guests";
import { requireBookingPage } from "@/lib/reservations/access";
import { prisma } from "@/lib/prisma";
import { PageContainer } from "@/components/layout/PageContainer";
import { Button } from "@/components/ui/button";
import { BlockedCheckoutButton, StayActionForm } from "@/components/check-ins/stay-action-form";
import { SignedCheckInFormUpload } from "@/components/check-ins/signed-check-in-form-upload";
import { PrintReceiptButton } from "@/components/check-ins/print-receipt-button";
import {
  cancelPendingStayAction,
  checkOutStayAction,
} from "@/app/check-ins/[checkInId]/actions";

function formatPeso(value: string): string {
  return new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
  }).format(Number(value));
}

function formatDateOnly(value: Date | null): string {
  if (!value) {
    return "—";
  }

  return new Intl.DateTimeFormat("en-PH", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(value);
}

function formatDateTime(value: Date | null, showWeekday = false): string {
  if (!value) {
    return "—";
  }

  return new Intl.DateTimeFormat("en-PH", {
    timeZone: "Asia/Manila",
    ...(showWeekday
      ? { weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }
      : { dateStyle: "medium", timeStyle: "short" }),
  }).format(value);
}

function formatEnumLabel(value: string): string {
  return value
    .split("_")
    .map((word) => {
      return word.charAt(0) + word.slice(1).toLowerCase();
    })
    .join(" ");
}

function formatOptional(value: string | null | undefined): string {
  return value?.trim() ? value : "—";
}

function getFullName(guest: {
  firstName: string;
  middleName?: string | null;
  lastName: string;
}): string {
  return [guest.firstName, guest.middleName, guest.lastName]
    .filter(Boolean)
    .join(" ");
}

function DetailRow({
  label,
  value,
}: {
  label: string;
  value: React.ReactNode;
}) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium">{value}</dd>
    </div>
  );
}

function StatusBadge({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded-full border px-3 py-1 text-xs font-medium">
      {children}
    </span>
  );
}

export default async function CheckInDetailsPage({
  params,
  searchParams,
}: {
  params: Promise<{
    checkInId: string;
  }>;
  searchParams: Promise<{
    cancelError?: string;
    checkOutError?: string;
    moved?: string;
    notesPage?: string;
  }>;
}) {
  const actor = await requireBookingPage();
  const { checkInId } = await params;
  const { cancelError, checkOutError, notesPage, moved } = await searchParams;

  const checkIn = await prisma.checkIn.findUnique({
    where: {
      id: checkInId,
    },
    select: {
      id: true,
      status: true,
      notes: true,

      roomRatePerNight: true,
      reservationId: true,

      checkInDate: true,
      checkOutDate: true,
      actualCheckOutAt: true,

      totalGuests: true,
      seniorGuestCount: true,

      folioLines: folioQuery,
      signedForms: {
        where: { uploadedAt: { not: null } },
        orderBy: [{ uploadedAt: "desc" }, { id: "desc" }],
        select: { id: true, uploadedAt: true, createdBy: { select: { firstName: true, lastName: true } } },
      },
      deposits: {
        orderBy: { takenAt: "desc" },
        include: {
          takenBy: { select: { firstName: true, lastName: true } },
          closedBy: { select: { firstName: true, lastName: true } },
        },
      },
      keycardDeposits: {
        orderBy: { takenAt: "asc" },
        include: {
          takenBy: { select: { firstName: true, lastName: true } },
          returnedBy: { select: { firstName: true, lastName: true } },
          payments: { where: { status: "PAID" }, select: { amount: true } },
        },
      },
      finalAmount: true,

      createdAt: true,
      createdBy: { select: staffAccountSelect },
      updatedAt: true,

      room: {
        select: {
          roomNumber: true,
          cleaningTasks: openTasks, checkIns: activeBeds,
          name: true,
          type: true,
          floor: true,
          status: true,
          capacityAdults: true,
          capacityChildren: true,
          baseRatePerNight: true,
        },
      },

      guests: {
        orderBy: {
          createdAt: "asc",
        },
        select: {
          id: true,
          isPrimaryGuest: true, bedNumber: true,

          ...stayDocumentFields,
          pwdVerifiedAt: true, pwdExpiresOn: true, pwdIdNumber: true,

          guest: {
            select: {
              id: true,
              firstName: true,
              middleName: true,
              lastName: true,
              phoneNumber: true,
              email: true,
              nationality: true,
              dateOfBirth: true,
              _count: { select: { internalNotes: true } },

              ...documentFields,
              isSeniorCitizen: true,
            },
          },
        },
      },

      payments: {
        orderBy: {
          paidAt: "desc",
        },
        select: {
          id: true,
          amount: true,
          method: true,
          status: true,
          referenceNumber: true,
          receiptNumber: true,
          paidAt: true,
          receiptEmailedAt: true,
          gcashProof: { select: { id: true } },
          keycardDeposit: { select: { returnedAt: true } },
          correction: { include: { correctedBy: { select: staffAccountSelect } } },

          receivedBy: {
            select: {
              firstName: true,
              lastName: true,
            },
          },
        },
      },
    },
  });


  if (!checkIn) {
    notFound();
  }


  const primaryGuestEntry =
    checkIn.guests.find((entry) => {
      return entry.isPrimaryGuest;
    }) ?? checkIn.guests[0];

  const primaryGuest = primaryGuestEntry?.guest;
  const guestName = primaryGuest ? getFullName(primaryGuest) : "Guest not linked";
  const guestNoteCount = primaryGuest?._count.internalNotes ?? 0;
  const day = today();
  const birthday = primaryGuest?.dateOfBirth;
  const hasBirthdayToday = checkIn.status === CheckInStatus.CHECKED_IN && birthday &&
    iso(birthday).slice(5) === iso(day).slice(5);
  const [firstCheckIn, firstReservation, staffNotes, openShift, moves] = await Promise.all([
    primaryGuest && prisma.checkIn.findFirst({
      where: {
        status: { in: ["CHECKED_IN", "CHECKED_OUT"] },
        guests: { some: { guestId: primaryGuest.id } },
      },
      orderBy: [{ checkInDate: "asc" }, { id: "asc" }],
      select: { checkInDate: true },
    }),
    primaryGuest && prisma.reservation.findFirst({
      where: {
        status: { in: ["CONFIRMED", "CONVERTED"] },
        attempts: { some: { status: { not: "CANCELLED" },
          guests: { some: { guestId: primaryGuest.id, isPrimaryGuest: true } },
        } },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { createdAt: true },
    }),
    loadStaffNotes({ kind: "stay", id: checkInId, page: notesPage, legacyNote: checkIn.notes }),
    checkIn.status === "CHECKED_IN" && prisma.cashierShift.findFirst({ where: { closedAt: null }, select: { id: true } }),
    prisma.staffEvent.findMany({
      where: { target: checkIn.id, action: "STAY_MOVED" },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { id: true, reason: true, createdAt: true, actor: { select: staffAccountSelect } },
    }),
  ]);
  const drawerOpen = !!openShift;

  const paidPayments = checkIn.payments.filter((payment) => {
    return payment.status === PaymentStatus.PAID;
  });

  const latestPaidPayment = paidPayments[0];
  const methods = [...new Set(paidPayments.map(payment => payment.method))];

  const balance = outstanding(checkIn.finalAmount, paidPayments);
  const held = checkIn.deposits.filter(d => d.status === "HELD");
  const heldSecurityDeposits = checkIn.keycardDeposits.filter(deposit => !deposit.returnedAt);
  const hasHeldDeposits = held.length > 0 || heldSecurityDeposits.length > 0;
  const totalDepositHeld = [...held.map(deposit => deposit.amount), ...heldSecurityDeposits.map(refundableKeycardDeposit)]
    .reduce((total, amount) => total.plus(amount), new Prisma.Decimal(0));
  const depositProps = {
    checkInId: checkIn.id, supervisor: supervisors.includes(actor.level),
    version: checkIn.deposits.length, drawerOpen, guests: checkIn.guests.map(g => ({ id: g.id, name: getFullName(g.guest) })),
  };
  const cancelled = checkIn.status === "CANCELLED";
  const [signedForm, ...earlierForms] = checkIn.signedForms;
  const paymentStatus = cancelled ? "Cancelled" : balance.isZero() ? "Paid" : paidPayments.length ? "Balance due" : "Unpaid";
  const eligible = checkIn.guests.flatMap(g => {
    const benefit = guestBenefit(g, day);
    return benefit ? [{ id: g.id, name: getFullName(g.guest), benefit }] : [];
  });

  const latestReceiptHref = latestPaidPayment
    ? `/check-ins/${encodeURIComponent(
        checkIn.id,
      )}/receipt/${encodeURIComponent(latestPaidPayment.id)}`
    : null;

  const receiptNumbers =
    paidPayments.length > 0
      ? paidPayments
          .map((payment) => {
            return payment.receiptNumber;
          })
          .join(", ")
      : "—";

  const missingBeds = checkIn.room.type === "DORM" && ["PENDING_PAYMENT", "CHECKED_IN"].includes(checkIn.status)
    ? checkIn.guests.filter(g => g.bedNumber === null) : [];
  const depositReminder = "Settle the held deposits before checkout.";
  const checkoutBlock = hasHeldDeposits ? { reason: depositReminder, targetId: "checkout-deposit-reminder" }
    : !balance.isZero() || !paidPayments.length ? { reason: "Settle the stay balance before checkout.", targetId: "stay-billing" }
    : missingBeds.length ? { reason: "Confirm the guest bed assignments before checkout.", targetId: "checkout-confirm-beds" }
    : null;

  const totalRoomCapacity =
    checkIn.room.capacityAdults + checkIn.room.capacityChildren;

  return (
    <PageContainer>
      <div className="space-y-6">
        {missingBeds.length > 0 && (
          <div id="checkout-confirm-beds" tabIndex={-1} className="scroll-mt-36 rounded-xl focus:outline-2 focus:outline-primary">
            <ConfirmBeds id={checkIn.id} beds={bedInventory(checkIn.room).vacant}
              guests={missingBeds.map(g => ({ field: "bed-" + g.id, name: getFullName(g.guest) }))} />
          </div>
        )}
        <div className="grid gap-x-4 gap-y-2 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-start">
          <div className="lg:col-span-2">
            <BackLink href="/rooms">Back to rooms</BackLink>
          </div>
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-3xl font-bold">Stay Details</h1>

              <StatusBadge>{formatEnumLabel(checkIn.status)}</StatusBadge>
            </div>

            <p className="text-muted-foreground">
              Room {checkIn.room.roomNumber} ·{" "}
              {guestName}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {checkIn.reservationId && (
              <Button asChild variant="outline">
                <Link href={"/reservations/" + checkIn.reservationId}>View reservation</Link>
              </Button>
            )}
            {["PENDING_PAYMENT", "CHECKED_IN"].includes(checkIn.status) && balance.gt(0) && (
              <Button asChild>
                <Link
                  href={`/check-ins/${encodeURIComponent(checkIn.id)}/payment`}
                >
                  {checkIn.status === "PENDING_PAYMENT" ? "Go to payment" : "Settle balance"}
                </Link>
              </Button>
            )}

            {checkIn.status === CheckInStatus.PENDING_PAYMENT && (
              <StayActionForm
                action={cancelPendingStayAction}
                checkInId={checkIn.id}
                buttonText={checkIn.reservationId ? "Return to reservation" : "Cancel pending check-in"}
                confirmationMessage={checkIn.reservationId
                  ? "Return to the reservation? The room or beds will stay reserved."
                  : "Cancel this pending check-in and release the room or dorm beds?"}
                variant="outline"
              />
            )}

            {checkIn.status === CheckInStatus.CHECKED_IN && (
              <Button asChild variant="outline">
                <Link href={"/check-ins/" + checkIn.id + "/move"}>Move room or bed</Link>
              </Button>
            )}

            {checkIn.status === CheckInStatus.CHECKED_IN && (checkoutBlock ? (
              <BlockedCheckoutButton {...checkoutBlock} />
            ) : (
              <StayActionForm
                action={checkOutStayAction}
                checkInId={checkIn.id}
                buttonText="Check out"
                confirmationMessage="Check out this stay and send the room or dorm beds to housekeeping?"
              />
            ))}

            {latestReceiptHref && (
              <Button asChild variant="outline">
                <Link href={latestReceiptHref}>View receipt</Link>
              </Button>
            )}

            {latestReceiptHref && <PrintReceiptButton receiptHref={latestReceiptHref} />}

          </div>
        </div>

        {moved === "1" && (
          <p role="status" className="rounded-lg border bg-card p-4 text-sm">Move recorded. The vacated room or beds were sent to housekeeping.</p>
        )}

        {cancelError === "1" && (
          <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-4 text-sm text-destructive">
            The pending check-in could not be cancelled. Check the server log.
          </div>
        )}

        {checkOutError === "1" && (
          <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-4 text-sm text-destructive">
            The stay could not be checked out. Check the server log.
          </div>
        )}

        <div className="grid gap-6 xl:grid-cols-3">
          <section className="rounded-xl border bg-card p-5 shadow-sm">
            <h2 className="text-lg font-semibold">Stay</h2>

            <dl className="mt-4 space-y-3 text-sm">
              <DetailRow
                label="Status"
                value={formatEnumLabel(checkIn.status)}
              />

              <DetailRow
                label="Check-in date"
                value={dayLabel.format(checkIn.checkInDate)}
              />

              <DetailRow
                label="Check-in recorded by"
                value={<><StaffAccount account={checkIn.createdBy} />
                  <span className="block text-xs font-normal text-muted-foreground">{formatDateTime(checkIn.createdAt, true)} Cebu</span>
                </>}
              />

              <DetailRow
                label="Expected checkout"
                value={checkIn.checkOutDate ? dayLabel.format(checkIn.checkOutDate) : "—"}
              />

              <DetailRow
                label="Actual checkout"
                value={formatDateTime(checkIn.actualCheckOutAt, true)}
              />

              <DetailRow label="Guests" value={checkIn.totalGuests} />

              <DetailRow
                label="Senior guests"
                value={checkIn.seniorGuestCount}
              />
            </dl>
          </section>

          <section className="rounded-xl border bg-card p-5 shadow-sm">
            <h2 className="text-lg font-semibold">Room</h2>

            <dl className="mt-4 space-y-3 text-sm">
              <DetailRow
                label="Room"
                value={
                  <>
                    {checkIn.room.roomNumber}
                    {checkIn.room.name ? ` — ${checkIn.room.name}` : ""}
                  </>
                }
              />

              <DetailRow
                label="Room type"
                value={formatEnumLabel(checkIn.room.type)}
              />

              <DetailRow label="Floor" value={checkIn.room.floor ?? "—"} />

              <DetailRow
                label="Room status"
                value={formatEnumLabel(checkIn.room.status)}
              />

              <DetailRow
                label="Capacity"
                value={`${totalRoomCapacity} guest${
                  totalRoomCapacity === 1 ? "" : "s"
                }`}
              />

              <DetailRow
                label="Room rate"
                value={`${formatPeso(
                  checkIn.roomRatePerNight.toString(),
                )} / night${checkIn.room.type === "DORM" ? " per bed" : ""}`}
              />
            </dl>
          </section>

          <section id="stay-billing" tabIndex={-1}
            className="scroll-mt-36 rounded-xl border bg-card p-5 shadow-sm focus:outline-2 focus:outline-primary">
            <h2 className="text-lg font-semibold">Billing</h2>

            <dl className="mt-4 space-y-3 text-sm">
              <DetailRow label="All charges" value={formatPeso(checkIn.finalAmount.toString())} />
              <DetailRow label="Paid" value={formatPeso(checkIn.finalAmount.minus(balance).toString())} />
              {!cancelled && <DetailRow label="Balance due" value={formatPeso(balance.toString())} />}
              <DetailRow label="Payment status" value={paymentStatus} />
              <DetailRow label={methods.length > 1 ? "Payment methods" : "Payment method"}
                value={methods.length ? methods.map(method => paymentLabels[method]).join(", ") : "—"} />

              <DetailRow label="Receipt number(s)" value={receiptNumbers} />
            </dl>
          </section>
        </div>

        {(checkIn.status === "CHECKED_IN" || checkIn.status === "CHECKED_OUT") && (
          <section id="signed-check-in-form" className="scroll-mt-36 space-y-3 rounded-xl border bg-card p-5 shadow-sm">
            <SignedCheckInFormUpload key={signedForm?.id ?? "missing"} checkInId={checkIn.id} formId={signedForm?.id ?? ""} />
            {signedForm?.uploadedAt && <p className="text-sm text-muted-foreground">
              Recorded by {getFullName(signedForm.createdBy)} · {formatDateTime(signedForm.uploadedAt)} Cebu
            </p>}
            {earlierForms.length > 0 && <details className="text-sm">
              <summary className="cursor-pointer py-2 font-medium text-primary">Earlier uploads</summary>
              <ul className="divide-y">{earlierForms.map(form => (
                <li key={form.id} className="flex flex-wrap justify-between gap-2 py-2">
                  <span>{getFullName(form.createdBy)} · {formatDateTime(form.uploadedAt)} Cebu</span>
                  <a href={`/api/signed-check-in-forms/${form.id}?image=1`} target="_blank" rel="noreferrer"
                    className="text-primary underline">View form</a>
                </li>
              ))}</ul>
            </details>}
          </section>
        )}
        <NotesPanel {...staffNotes} />

        {moves.length > 0 && <section className="rounded-xl border bg-card p-5 shadow-sm">
          <h2 className="text-lg font-semibold">Room and bed moves</h2>
          <ul className="mt-3 divide-y text-sm">
            {moves.map(move => <li key={move.id} className="py-3">
              <p className="whitespace-pre-line break-words">{move.reason}</p>
              <p className="mt-1 text-muted-foreground">
                {move.actor ? getFullName(move.actor) : "Staff account unavailable"} · {formatDateTime(move.createdAt)} Cebu
              </p>
            </li>)}
          </ul>
        </section>}

        {!cancelled && <section className="rounded-xl border bg-card p-5 shadow-sm">
          <h2 className="text-lg font-semibold">Guest folio</h2>
          <Folio lines={checkIn.folioLines} guests={depositProps.guests} />
          {checkIn.status === "CHECKED_IN" &&
            <PostCharge key={checkIn.folioLines.length} checkInId={checkIn.id} version={checkIn.folioLines.length}
              start={checkIn.checkOutDate ? iso(checkIn.checkOutDate) : null} day={iso(day)}
              rate={checkIn.room.baseRatePerNight.toFixed(2)} dorm={checkIn.room.type === "DORM"}
              count={checkIn.totalGuests} eligible={eligible}
              expired={eligible.length < checkIn.guests.filter(g => g.seniorDiscountEligible || g.pwdVerifiedAt).length} />}
          {checkIn.status === "CHECKED_IN" && depositProps.guests.length > 0 &&
            <ReportLostKeycard key={"lost-keycard-" + checkIn.folioLines.length} checkInId={checkIn.id}
              version={checkIn.folioLines.length} guests={depositProps.guests} />}
        </section>}

        {(checkIn.status === "CHECKED_IN" || checkIn.keycardDeposits.length > 0 || checkIn.deposits.length > 0) && (
          <section id="deposits" className="scroll-mt-36 space-y-4 rounded-xl border bg-card p-5 shadow-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-lg font-semibold">Deposits</h2>
              <p className="text-sm text-muted-foreground">
                Total deposit held <strong className="ml-1 text-primary">{formatPeso(totalDepositHeld.toFixed(2))}</strong>
              </p>
            </div>
            {hasHeldDeposits && checkIn.status === CheckInStatus.CHECKED_IN && (
              <p id="checkout-deposit-reminder" tabIndex={-1}
                className="scroll-mt-36 rounded text-sm text-muted-foreground focus:outline-2 focus:outline-offset-4 focus:outline-primary">
                {depositReminder}
              </p>
            )}
            {(checkIn.status === "CHECKED_IN" || checkIn.keycardDeposits.length > 0) &&
              <SecurityDeposits checkInId={checkIn.id} active={checkIn.status === "CHECKED_IN"} drawerOpen={drawerOpen}
                dorm={checkIn.room.type === "DORM"} guests={depositProps.guests}
                deposits={checkIn.keycardDeposits.map(deposit => ({
                  id: deposit.id, guestEntryId: deposit.guestEntryId, amount: deposit.amount.toFixed(2),
                  remaining: refundableKeycardDeposit(deposit).toFixed(2),
                  taken: getFullName(deposit.takenBy) + " · " + formatDateTime(deposit.takenAt),
                  returned: deposit.returnedAt && deposit.returnedBy && deposit.returnedAmount ? {
                    by: getFullName(deposit.returnedBy) + " · " + formatDateTime(deposit.returnedAt),
                    amount: deposit.returnedAmount.toFixed(2),
                  } : null,
                  fees: checkIn.folioLines.filter(line => canApplyKeycardDeposit(deposit, line)).map(line => ({
                    id: line.id,
                    label: (depositProps.guests.find(guest => guest.id === line.beneficiaryId)?.name ?? line.description) +
                      " · " + formatDateTime(line.postedAt),
                  })),
                }))} />}

            {(checkIn.status === "CHECKED_IN" || !!checkIn.deposits.length) && (
              <section className="space-y-3 border-t pt-4">
                <h3 className="font-semibold">Locker lock deposits</h3>
                <p className="text-sm text-muted-foreground">Refundable cash held separately from the guest bill.</p>
                {checkIn.status === "CHECKED_IN" && !drawerOpen && <p className="text-sm">
                  <Link href="/cashier" className="font-medium text-primary underline">Open a cashier shift</Link> before taking or returning cash.
                </p>}
                {checkIn.status === "CHECKED_IN" && <DepositForm key={depositProps.version} {...depositProps} />}
                {checkIn.deposits.map(d => (
                  <div key={d.id} className="space-y-2 border-t pt-3 text-sm">
                    <p className="font-semibold">
                      Lock {d.lockNumber} · {depositProps.guests.find(g => g.id === d.guestEntryId)?.name} · {formatPeso(d.amount.toString())}
                      {" · "}{d.status === "LOST" ? "Lost · retained for accounting review" : formatEnumLabel(d.status)}
                    </p>
                    <p>Received by {getFullName(d.takenBy)} · {formatDateTime(d.takenAt)}</p>
                    {d.closedBy && d.closedAt && <p>
                      {d.status === "RETURNED" ? "Returned by" : "Loss recorded by"} {getFullName(d.closedBy)} · {formatDateTime(d.closedAt)} {d.reason}
                    </p>}
                    {d.status === "HELD" && <DepositForm {...depositProps} depositId={d.id} />}
                  </div>
                ))}
              </section>
            )}
          </section>
        )}
        <section className="rounded-xl border bg-card p-5 shadow-sm">
          <h2 className="text-lg font-semibold">Primary Guest</h2>
          {primaryGuest ? (
            <>
              <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <Link href={"/guests/" + primaryGuest.id} className="text-base font-semibold text-primary hover:underline">
                  {guestName}
                </Link>
                <span className="text-sm text-muted-foreground">
                  <NationalityLabel value={primaryGuest.nationality} empty="Nationality not recorded" />
                </span>
                {hasBirthdayToday && <span className="rounded-full bg-primary/10 px-2 py-1 text-xs font-medium text-primary">
                  Birthday today
                </span>}
              </div>
              {guestNoteCount > 0 && (
                <Link href={notesPath("guest", primaryGuest.id) + "#staff-notes"}
                  className="mt-4 inline-flex items-center gap-2 rounded-md bg-accent px-3 py-2 text-sm font-medium text-primary hover:underline">
                  <StickyNote className="size-4 shrink-0" aria-hidden />
                  {guestNoteCount} guest {guestNoteCount === 1 ? "note" : "notes"}
                  <ArrowRight className="size-4 shrink-0" aria-hidden />
                </Link>
              )}
              <dl className="mt-4 grid gap-x-6 gap-y-4 border-t pt-4 text-sm sm:grid-cols-2 lg:grid-cols-3 [&_dd]:mt-1 [&_dd]:font-medium [&_dt]:text-muted-foreground">
                <div><dt>Phone</dt><dd>{formatOptional(primaryGuest.phoneNumber)}</dd></div>
                <div><dt>Email</dt><dd className="[overflow-wrap:anywhere]">{formatOptional(primaryGuest.email)}</dd></div>
                <div><dt>Birthday</dt><dd>{birthday
                  ? new Intl.DateTimeFormat("en-PH", { month: "long", day: "numeric", timeZone: "UTC" }).format(birthday)
                  : "—"}</dd></div>
                <div><dt>First reservation made</dt><dd>{formatDateOnly(firstReservation ? today(firstReservation.createdAt) : null)}</dd></div>
                <div><dt>First check-in</dt><dd>{formatDateOnly(firstCheckIn?.checkInDate ?? null)}</dd></div>
              </dl>
            </>
          ) : <p className="mt-3 text-sm text-muted-foreground">{guestName}</p>}
        </section>

        <section className="rounded-xl border bg-card p-5 shadow-sm">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-lg font-semibold">Linked Guests</h2>

            <span className="text-sm text-muted-foreground">
              {checkIn.guests.length} guest
              {checkIn.guests.length === 1 ? "" : "s"}
            </span>
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead className="border-b text-muted-foreground">
                <tr>
                  <th className="py-3 pr-4 font-medium">Guest</th>
                  <th className="py-3 pr-4 font-medium">Nationality</th>
                  <th className="py-3 pr-4 font-medium">Primary ID type</th>
                  <th className="py-3 pr-4 font-medium">Primary ID number</th>
                  <th className="py-3 pr-4 font-medium">Discount</th>
                  <th className="py-3 pr-4 font-medium">Discount ID</th>
                </tr>
              </thead>

              <tbody>
                {checkIn.guests.map((entry) => {
                  const primaryIdType =
                    entry.primaryIdType ?? entry.guest.primaryIdType;

                  const primaryIdNumber =
                    entry.primaryIdNumber ?? entry.guest.primaryIdNumber;

                  const seniorCitizenIdNumber =
                    entry.seniorCitizenIdNumber ??
                    entry.guest.seniorCitizenIdNumber;

                  return (
                    <tr key={entry.id} className="border-b last:border-0">
                      <td className="py-3 pr-4 align-top">
                        <div className="font-medium">
                          <Link className="text-primary hover:underline" href={"/guests/" + entry.guest.id}>
                              {getFullName(entry.guest)}
                            </Link>
                        </div>

                        {entry.bedNumber && <p className="text-primary">Bed {entry.bedNumber}</p>}
                        {entry.isPrimaryGuest && (
                          <div className="text-xs text-muted-foreground">
                            Primary guest
                          </div>
                        )}
                      </td>

                      <td className="py-3 pr-4 align-top">
                        <NationalityLabel value={entry.guest.nationality} />
                      </td>

                      <td className="py-3 pr-4 align-top">
                        {primaryIdType ? formatEnumLabel(primaryIdType) : "—"}
                      </td>

                      <td className="py-3 pr-4 align-top">
                        {masked(primaryIdNumber)}
                        {checkIn.status === "CHECKED_IN" && matchesStayDocument(entry, "primary", documentFor(entry.guest, "primary")) &&
                          <div><IdViewer guest={entry.guest.id} context={{ kind: "stay", stay: checkIn.id }} /></div>}
                        {entry.primaryIdExpiresOn && <p className="text-xs text-muted-foreground">
                          Valid through {formatDateOnly(entry.primaryIdExpiresOn)}
                        </p>}
                      </td>

                      <td className="py-3 pr-4 align-top">
                        {entry.seniorDiscountEligible ? "Senior" : entry.pwdVerifiedAt ? "PWD" : "—"}
                      </td>

                      <td className="py-3 pr-4 align-top">
                        {entry.pwdVerifiedAt ? masked(entry.pwdIdNumber) : entry.seniorDiscountEligible
                          ? masked(seniorCitizenIdNumber)
                          : "—"}
                        {checkIn.status === "CHECKED_IN" && matchesStayDocument(entry, "senior", documentFor(entry.guest, "senior")) &&
                          <div><IdViewer guest={entry.guest.id} documentKind="senior" context={{ kind: "stay", stay: checkIn.id }} /></div>}
                        {entry.pwdVerifiedAt && entry.pwdExpiresOn && <p className="text-xs text-muted-foreground">
                          Valid through {formatDateOnly(entry.pwdExpiresOn)}
                        </p>}
                        {entry.seniorDiscountEligible && entry.seniorCitizenIdExpiresOn &&
                          <p className="text-xs text-muted-foreground">
                            Valid through {formatDateOnly(entry.seniorCitizenIdExpiresOn)}
                          </p>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <p className="mt-4 text-xs text-muted-foreground">
            ID numbers are masked. ID views are logged and close after 30 seconds.
          </p>
        </section>

        <section className="rounded-xl border bg-card p-5 shadow-sm">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-lg font-semibold">Payment Records</h2>

            <span className="text-sm text-muted-foreground">
              {checkIn.payments.length} record
              {checkIn.payments.length === 1 ? "" : "s"}
            </span>
          </div>

          {checkIn.payments.length === 0 ? (
            <p className="mt-4 text-sm text-muted-foreground">
              No payment has been recorded for this stay yet.
            </p>
          ) : (
            <div className="mt-4 space-y-4">
              {checkIn.payments.map((payment) => {
                const receiptHref = "/check-ins/" + encodeURIComponent(checkIn.id) +
                  "/receipt/" + encodeURIComponent(payment.id);

                return (
                  <div key={payment.id} className="rounded-lg border p-4">
                    <div className="flex flex-col justify-between gap-3 md:flex-row md:items-start">
                      <div>
                        <div className="font-medium">
                          {payment.receiptNumber}
                        </div>

                        <div className="text-sm text-muted-foreground">
                          {paymentLabels[payment.method]} ·{" "}
                          {formatEnumLabel(payment.status)}
                        </div>
                      </div>

                      <div className="text-left md:text-right">
                        <div className="font-bold">
                          {formatPeso(payment.amount.toString())}
                        </div>

                        <div className="text-sm text-muted-foreground">
                          {formatDateTime(payment.paidAt)}
                        </div>
                      </div>
                    </div>

                    <dl className="mt-4 grid gap-3 text-sm md:grid-cols-2">
                      <DetailRow
                        label="Reference"
                        value={formatOptional(payment.referenceNumber)}
                      />

                      <DetailRow
                        label="Received by"
                        value={`${payment.receivedBy.firstName} ${payment.receivedBy.lastName}`}
                      />

                      <DetailRow
                        label="Receipt emailed"
                        value={formatDateTime(payment.receiptEmailedAt)}
                      />
                    </dl>

                    {payment.correction && (
                      <dl className="mt-4 space-y-2 border-t pt-3 text-sm">
                        <DetailRow label="Corrected by" value={<StaffAccount account={payment.correction.correctedBy} />} />
                        <DetailRow label="Corrected at (Cebu)" value={formatDateTime(payment.correction.createdAt)} />
                        <DetailRow label="Reason" value={payment.correction.reason} />
                        {payment.correction.refundReference && <DetailRow label="Refund reference" value={payment.correction.refundReference} />}
                      </dl>
                    )}
                    <div className="mt-4 flex flex-wrap gap-2">
                      <Button asChild variant="outline" size="sm">
                        <Link href={receiptHref}>{payment.status === "PAID" ? "View receipt" : "View original receipt"}</Link>
                      </Button>

                      <PrintReceiptButton receiptHref={receiptHref} size="sm" />
                      {payment.gcashProof && <Button asChild variant="outline" size="sm">
                        <a href={`/api/gcash-proofs/${payment.gcashProof.id}?image=1`} target="_blank" rel="noreferrer">View GCash proof</a>
                      </Button>}
                    </div>
                    {payment.status === "PAID" && checkIn.status === "CHECKED_IN" && supervisors.includes(actor.level) &&
                      !payment.keycardDeposit?.returnedAt && (
                      <PaymentCorrectionForm checkInId={checkIn.id} paymentId={payment.id}
                        amount={payment.amount.toFixed(2)} cash={payment.method === "CASH"}
                        canRefund={drawerOpen || isOtaPrepayment(payment.method)} deposit={payment.method === "KEYCARD_DEPOSIT"} />
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </PageContainer>
  );
}
