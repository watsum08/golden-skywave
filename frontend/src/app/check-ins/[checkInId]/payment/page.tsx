import {
  CheckInStatus,
  PaymentStatus,
} from "@prisma/client";
import { notFound, redirect } from "next/navigation";

import Link from "@/components/layout/link";
import { requireBookingPage } from "@/lib/reservations/access";
import { canRecordOtaPrepayment } from "@/lib/payment-methods";
import { prisma } from "@/lib/prisma";
import { PageContainer } from "@/components/layout/PageContainer";
import { Folio } from "@/components/check-ins/folio";
import { chargeIds, folioQuery, outstanding } from "@/lib/folio";
import { PaymentForm } from "@/components/check-ins/payment-form";
import { securityDepositAmount } from "@/lib/keycard-deposit";

function formatPeso(value: string): string {
  return new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
  }).format(Number(value));
}

export default async function CheckInPaymentPage({
  params,
  searchParams,
}: {
  params: Promise<{
    checkInId: string;
  }>;
  searchParams: Promise<{
    cancelError?: string;
  }>;
}) {
  const cashier = await requireBookingPage();
  const { checkInId } = await params;
  const { cancelError } = await searchParams;

  const checkIn =
    await prisma.checkIn.findUnique({
      where: {
        id: checkInId,
      },
      select: {
        id: true,
        status: true,
        reservationId: true,
        checkInDate: true,
        checkOutDate: true,
        totalGuests: true,
        seniorGuestCount: true,
        folioLines: folioQuery,
        finalAmount: true,
        _count: { select: { payments: { where: { correction: { isNot: null } } } } },

        room: {
          select: {
            roomNumber: true,
            name: true,
            type: true,
          },
        },

        guests: {
          orderBy: {
            createdAt: "asc",
          },
          select: {
            isPrimaryGuest: true,
            guest: {
              select: {
                firstName: true,
                lastName: true,
                email: true,
              },
            },
          },
        },

        payments: {
          where: {
            status: PaymentStatus.PAID,
          },
          orderBy: {
            paidAt: "desc",
          },
          select: {
            id: true, amount: true,
          },
        },
      },
    });

  if (!checkIn) {
    notFound();
  }



  const balance = outstanding(checkIn.finalAmount, checkIn.payments);
  const unpaidLines = checkIn.folioLines.filter(line => !line.paymentId);
  const correctionCount = checkIn._count.payments;
  const pending = checkIn.status === CheckInStatus.PENDING_PAYMENT;
  const payable = (pending || checkIn.status === CheckInStatus.CHECKED_IN) && balance.gt(0);
  if (balance.isZero() && checkIn.payments[0]) {
    redirect(
      `/check-ins/${encodeURIComponent(
        checkIn.id,
      )}/receipt/${encodeURIComponent(
        checkIn.payments[0].id,
      )}`,
    );
  }

  const drawerOpen = payable && !!await prisma.cashierShift.findFirst({ where: { closedAt: null }, select: { id: true } });

  const primaryGuest =
    checkIn.guests.find(
      (entry) => entry.isPrimaryGuest,
    )?.guest ?? checkIn.guests[0]?.guest;

  if (!primaryGuest) {
    throw new Error(
      "The check-in has no guests.",
    );
  }

  return (
    <PageContainer>
      <div className="mx-auto max-w-3xl space-y-6">
        <div>
          <h1 className="text-3xl font-bold">
            {pending ? "Check-in payment" : "Settle balance"}
          </h1>

          <p className="text-muted-foreground">
            {pending ? "Confirm the room payment and refundable cash deposit to complete check-in." : "Collect the remaining balance for this stay."}
          </p>
        </div>

        {cancelError === "1" && (
          <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-4 text-sm text-destructive">
            The pending check-in could not be
            cancelled. Check the server log.
          </div>
        )}

        {!payable && (
          <div className="rounded-lg border p-4 text-sm">
            This check-in is currently{" "}
            <strong>{checkIn.status}</strong>{" "}
            and cannot accept a new payment.
          </div>
        )}

        <div className="grid gap-6 md:grid-cols-2">
          <div className="rounded-xl border bg-card p-5 shadow-sm">
            <h2 className="text-lg font-semibold">
              Stay
            </h2>

            <dl className="mt-4 space-y-3 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">
                  Primary guest
                </dt>
                <dd className="text-right font-medium">
                  {primaryGuest.firstName}{" "}
                  {primaryGuest.lastName}
                </dd>
              </div>

              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">
                  Room
                </dt>
                <dd className="text-right font-medium">
                  {checkIn.room.roomNumber} —{" "}
                  {checkIn.room.name || checkIn.room.type}
                </dd>
              </div>

              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">
                  Guests
                </dt>
                <dd className="font-medium">
                  {checkIn.totalGuests}
                </dd>
              </div>

              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">
                  Senior guests
                </dt>
                <dd className="font-medium">
                  {checkIn.seniorGuestCount}
                </dd>
              </div>
            </dl>
          </div>

          <div className="rounded-xl border bg-card p-5 shadow-sm">
            <h2 className="text-lg font-semibold">
              Amount
            </h2>

            <dl className="mt-4 space-y-3 text-sm">
              <div className="flex justify-between gap-4">
                <dt>All charges</dt><dd>{formatPeso(checkIn.finalAmount.toString())}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt>Already paid</dt><dd>{formatPeso(checkIn.finalAmount.minus(balance).toString())}</dd>
              </div>
              <div className="flex justify-between gap-4 border-t pt-3 font-semibold">
                <dt>Stay balance due</dt><dd>{formatPeso(balance.toString())}</dd>
              </div>
            </dl>
          </div>
        </div>
        <section className="rounded-xl border bg-card p-5">
          <h2 className="text-lg font-semibold">Guest folio</h2>
          <Folio lines={checkIn.folioLines} />
        </section>
        {payable && !drawerOpen && <p className="rounded-lg border p-4 text-sm">
          <Link href="/cashier" className="font-medium text-primary underline">Open a cashier shift</Link> before collecting payment.
        </p>}
        {payable && (
          <PaymentForm
            pending={pending} drawerOpen={drawerOpen}
            cashierId={cashier.id}
            cashierName={[cashier.firstName, cashier.lastName].filter(Boolean).join(" ")}
            depositAmount={pending ? securityDepositAmount(checkIn.room.type === "DORM", checkIn.totalGuests) : undefined}
            expectedLines={chargeIds(unpaidLines)}
            correctionCount={correctionCount}
            allowPrepaid={canRecordOtaPrepayment(checkIn.status, !!checkIn.reservationId,
              checkIn.payments.length, correctionCount, unpaidLines)}
            reserved={!!checkIn.reservationId}
            checkInId={checkIn.id}
            totalAmount={balance.toFixed(2)}
            primaryGuestEmail={
              primaryGuest.email
            }
          />
        )}
      </div>
    </PageContainer>
  );
}
