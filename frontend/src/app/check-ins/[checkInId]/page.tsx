import Link from "next/link";
import { CheckInStatus, PaymentStatus } from "@prisma/client";
import { notFound } from "next/navigation";

import { prisma } from "@/lib/prisma";
import { PageContainer } from "@/components/layout/PageContainer";
import { Button } from "@/components/ui/button";
import { StayActionForm } from "@/components/check-ins/stay-action-form";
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

function formatDateTime(value: Date | null): string {
  if (!value) {
    return "—";
  }

  return new Intl.DateTimeFormat("en-PH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Manila",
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
  middleName: string | null;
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
  }>;
}) {
  const { checkInId } = await params;
  const { cancelError, checkOutError } = await searchParams;

  const checkIn = await prisma.checkIn.findUnique({
    where: {
      id: checkInId,
    },
    select: {
      id: true,
      status: true,

      roomRatePerNight: true,

      checkInDate: true,
      checkOutDate: true,
      actualCheckOutAt: true,

      totalGuests: true,
      seniorGuestCount: true,

      subtotalAmount: true,
      seniorDiscountAmount: true,
      finalAmount: true,

      createdAt: true,
      updatedAt: true,

      room: {
        select: {
          roomNumber: true,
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
          isPrimaryGuest: true,

          primaryIdType: true,
          primaryIdNumber: true,

          seniorDiscountEligible: true,
          seniorCitizenIdNumber: true,

          guest: {
            select: {
              id: true,
              firstName: true,
              middleName: true,
              lastName: true,
              phoneNumber: true,
              email: true,
              nationality: true,

              primaryIdType: true,
              primaryIdNumber: true,

              isSeniorCitizen: true,
              seniorCitizenIdNumber: true,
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

  if (!primaryGuestEntry) {
    throw new Error("The check-in has no linked guests.");
  }

  const paidPayments = checkIn.payments.filter((payment) => {
    return payment.status === PaymentStatus.PAID;
  });

  const latestPaidPayment = paidPayments[0];

  const paymentStatus = paidPayments.length > 0 ? "Paid" : "Unpaid";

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

  const totalRoomCapacity =
    checkIn.room.capacityAdults + checkIn.room.capacityChildren;

  return (
    <PageContainer>
      <div className="space-y-6">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-3xl font-bold">Stay Details</h1>

              <StatusBadge>{formatEnumLabel(checkIn.status)}</StatusBadge>
            </div>

            <p className="text-muted-foreground">
              Room {checkIn.room.roomNumber} ·{" "}
              {getFullName(primaryGuestEntry.guest)}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {checkIn.status === CheckInStatus.PENDING_PAYMENT && (
              <Button asChild>
                <Link
                  href={`/check-ins/${encodeURIComponent(checkIn.id)}/payment`}
                >
                  Go to payment
                </Link>
              </Button>
            )}

            {checkIn.status === CheckInStatus.PENDING_PAYMENT && (
              <StayActionForm
                action={cancelPendingStayAction}
                checkInId={checkIn.id}
                buttonText="Cancel pending check-in"
                confirmationMessage="Cancel this pending check-in and release the room or dorm beds?"
                variant="outline"
              />
            )}

            {checkIn.status === CheckInStatus.CHECKED_IN && (
              <StayActionForm
                action={checkOutStayAction}
                checkInId={checkIn.id}
                buttonText="Check out"
                confirmationMessage="Check out this stay and release the room or dorm beds?"
              />
            )}

            {latestReceiptHref && (
              <Button asChild variant="outline">
                <Link href={latestReceiptHref}>View receipt</Link>
              </Button>
            )}

            {latestReceiptHref && (
              <Button asChild variant="outline">
                <Link href={`${latestReceiptHref}?print=1`}>Print receipt</Link>
              </Button>
            )}

            <Button asChild variant="outline">
              <Link href="/rooms">Back to rooms</Link>
            </Button>
          </div>
        </div>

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
                value={formatDateOnly(checkIn.checkInDate)}
              />

              <DetailRow
                label="Expected checkout"
                value={formatDateOnly(checkIn.checkOutDate)}
              />

              <DetailRow
                label="Actual checkout"
                value={formatDateTime(checkIn.actualCheckOutAt)}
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

          <section className="rounded-xl border bg-card p-5 shadow-sm">
            <h2 className="text-lg font-semibold">Billing</h2>

            <dl className="mt-4 space-y-3 text-sm">
              <DetailRow
                label="Subtotal"
                value={formatPeso(checkIn.subtotalAmount.toString())}
              />

              <DetailRow
                label="Senior discount"
                value={`-${formatPeso(
                  checkIn.seniorDiscountAmount.toString(),
                )}`}
              />

              <div className="flex justify-between gap-4 border-t pt-3">
                <dt className="font-semibold">Final amount</dt>

                <dd className="text-right font-bold">
                  {formatPeso(checkIn.finalAmount.toString())}
                </dd>
              </div>

              <DetailRow label="Payment status" value={paymentStatus} />

              <DetailRow label="Receipt number(s)" value={receiptNumbers} />
            </dl>
          </section>
        </div>

        <section className="rounded-xl border bg-card p-5 shadow-sm">
          <h2 className="text-lg font-semibold">Primary Guest</h2>

          <dl className="mt-4 grid gap-3 text-sm md:grid-cols-2">
            <DetailRow
              label="Name"
              value={getFullName(primaryGuestEntry.guest)}
            />

            <DetailRow
              label="Nationality"
              value={formatOptional(primaryGuestEntry.guest.nationality)}
            />

            <DetailRow
              label="Phone"
              value={formatOptional(primaryGuestEntry.guest.phoneNumber)}
            />

            <DetailRow
              label="Email"
              value={formatOptional(primaryGuestEntry.guest.email)}
            />
          </dl>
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
                  <th className="py-3 pr-4 font-medium">Senior citizen</th>
                  <th className="py-3 pr-4 font-medium">Senior ID number</th>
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
                          {getFullName(entry.guest)}
                        </div>

                        {entry.isPrimaryGuest && (
                          <div className="text-xs text-muted-foreground">
                            Primary guest
                          </div>
                        )}
                      </td>

                      <td className="py-3 pr-4 align-top">
                        {formatOptional(entry.guest.nationality)}
                      </td>

                      <td className="py-3 pr-4 align-top">
                        {primaryIdType ? formatEnumLabel(primaryIdType) : "—"}
                      </td>

                      <td className="py-3 pr-4 align-top">
                        {formatOptional(primaryIdNumber)}
                      </td>

                      <td className="py-3 pr-4 align-top">
                        {entry.seniorDiscountEligible ? "Yes" : "No"}
                      </td>

                      <td className="py-3 pr-4 align-top">
                        {entry.seniorDiscountEligible
                          ? formatOptional(seniorCitizenIdNumber)
                          : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <p className="mt-4 text-xs text-muted-foreground">
            ID images are intentionally not displayed on this page yet. Add
            protected image routes before exposing uploaded ID files in the PMS
            UI.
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
                const receiptHref =
                  payment.status === PaymentStatus.PAID
                    ? `/check-ins/${encodeURIComponent(
                        checkIn.id,
                      )}/receipt/${encodeURIComponent(payment.id)}`
                    : null;

                return (
                  <div key={payment.id} className="rounded-lg border p-4">
                    <div className="flex flex-col justify-between gap-3 md:flex-row md:items-start">
                      <div>
                        <div className="font-medium">
                          {payment.receiptNumber}
                        </div>

                        <div className="text-sm text-muted-foreground">
                          {formatEnumLabel(payment.method)} ·{" "}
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

                    {receiptHref && (
                      <div className="mt-4 flex flex-wrap gap-2">
                        <Button asChild variant="outline" size="sm">
                          <Link href={receiptHref}>View receipt</Link>
                        </Button>

                        <Button asChild variant="outline" size="sm">
                          <Link href={`${receiptHref}?print=1`}>
                            Print receipt
                          </Link>
                        </Button>
                      </div>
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
