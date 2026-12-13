import { Folio } from "@/components/check-ins/folio";
import { PaymentStatus } from "@prisma/client";
import { notFound } from "next/navigation";

import { requireBookingPage } from "@/lib/reservations/access";
import { prisma } from "@/lib/prisma";
import { PageContainer } from "@/components/layout/PageContainer";
import { PrintReceiptButton } from "@/components/check-ins/print-receipt-button";
import { AutoPrintReceipt } from "@/components/check-ins/auto-print-receipt";

function formatPeso(value: string): string {
  return new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
  }).format(Number(value));
}

function formatDate(value: Date): string {
  return new Intl.DateTimeFormat("en-PH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Manila",
  }).format(value);
}

export default async function ReceiptPage({
  params,
  searchParams,
}: {
  params: Promise<{
    checkInId: string;
    paymentId: string;
  }>;
  searchParams: Promise<{
    print?: string;
  }>;
}) {
  await requireBookingPage();
  const { checkInId, paymentId } = await params;
  const { print } = await searchParams;

  const payment = await prisma.payment.findFirst({
    where: {
      id: paymentId,
      checkInId,
      status: PaymentStatus.PAID,
    },
    select: {
      id: true,
      amount: true,
      folioLines: { orderBy: { postedAt: "asc" } },
      method: true,
      referenceNumber: true,
      receiptNumber: true,
      paidAt: true,

      receivedBy: {
        select: {
          firstName: true,
          lastName: true,
        },
      },

      checkIn: {
        select: {
          id: true,
          reservationId: true,
          checkInDate: true,
          checkOutDate: true,
          totalGuests: true,
          seniorGuestCount: true,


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
        },
      },
    },
  });


  if (!payment) {
    notFound();
  }

  const primaryGuest =
    payment.checkIn.guests.find((entry) => entry.isPrimaryGuest)?.guest ??
    payment.checkIn.guests[0]?.guest;

  if (!primaryGuest) {
    throw new Error("The receipt has no guest.");
  }

  return (
    <PageContainer>
      <AutoPrintReceipt shouldPrint={print === "1"} />

      <div className="mx-auto max-w-2xl space-y-6">
        <div className="flex items-center justify-between gap-4 print:hidden">
          <div>
            <h1 className="text-3xl font-bold">Payment Complete</h1>

            <p className="text-muted-foreground">The check-in is now active.</p>
          </div>

          <PrintReceiptButton />
        </div>

        <article className="rounded-xl border bg-card p-8 text-card-foreground shadow-sm print:border-0 print:bg-white print:text-black print:p-0 print:shadow-none">
          <header className="border-b pb-6 text-center">
            <h2 className="text-2xl font-bold">Golden Sky Wave</h2>

            <p className="text-sm">Hotel Payment Receipt</p>
          </header>

          <dl className="mt-6 grid gap-3 text-sm">
            <div className="flex justify-between gap-4">
              <dt>Receipt number</dt>
              <dd className="font-medium">{payment.receiptNumber}</dd>
            </div>

            <div className="flex justify-between gap-4">
              <dt>Paid</dt>
              <dd className="text-right font-medium">
                {formatDate(payment.paidAt)}
              </dd>
            </div>

            <div className="flex justify-between gap-4">
              <dt>Primary guest</dt>
              <dd className="text-right font-medium">
                {primaryGuest.firstName} {primaryGuest.lastName}
              </dd>
            </div>

            <div className="flex justify-between gap-4">
              <dt>Room</dt>
              <dd className="text-right font-medium">
                {payment.checkIn.room.roomNumber} — {payment.checkIn.room.name || payment.checkIn.room.type}
              </dd>
            </div>

            <div className="flex justify-between gap-4">
              <dt>Guests</dt>
              <dd className="font-medium">{payment.checkIn.totalGuests}</dd>
            </div>

            <div className="flex justify-between gap-4">
              <dt>Payment method</dt>
              <dd className="font-medium">{payment.method}</dd>
            </div>

            {payment.referenceNumber && (
              <div className="flex justify-between gap-4">
                <dt>Reference</dt>
                <dd className="font-medium">{payment.referenceNumber}</dd>
              </div>
            )}
          </dl>

          <Folio lines={payment.folioLines} receipt />
          <dl className="text-sm">
            <div className="flex justify-between gap-4 border-t pt-3 text-lg font-bold">
              <dt>Total paid</dt>
              <dd>{formatPeso(payment.amount.toString())}</dd>
            </div>
          </dl>

          <footer className="mt-8 border-t pt-4 text-center text-xs">
            Received by {payment.receivedBy.firstName}{" "}
            {payment.receivedBy.lastName}
          </footer>
        </article>

        <p className="text-xs text-muted-foreground print:hidden">
          Email delivery is not wired yet. The receipt data and primary guest
          email are now stored and ready for that next step. Do not treat this
          page as a BIR-registered official invoice until your accounting
          requirements and invoice format are configured.
        </p>
      </div>
    </PageContainer>
  );
}
