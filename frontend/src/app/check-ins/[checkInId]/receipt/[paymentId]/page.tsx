import { notFound } from "next/navigation";

import { requireBookingPage } from "@/lib/reservations/access";
import { isOtaPrepayment } from "@/lib/payment-methods";
import { receiptRows, renderReceiptImage } from "@/lib/thermal-receipt";
import { EmailReceiptForm } from "@/components/check-ins/email-receipt-form";
import { primaryReceiptGuest } from "@/lib/receipt-email";
import { receiptEmailConfig } from "@/lib/receipt-email-delivery";
import { loadReceipt } from "@/lib/receipts";
import { thermalPrinter } from "@/lib/thermal-printer";
import { ThermalPrintButton } from "@/components/check-ins/thermal-print-button";
import Link from "@/components/layout/link";
import { Button } from "@/components/ui/button";
import { PageContainer } from "@/components/layout/PageContainer";
import { PrintReceiptButton } from "@/components/check-ins/print-receipt-button";
import { AutoPrintReceipt } from "@/components/check-ins/auto-print-receipt";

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

  const payment = await loadReceipt(checkInId, paymentId);

  if (!payment) {
    notFound();
  }

  const corrected = payment.status !== "PAID";
  const prepaid = isOtaPrepayment(payment.method);
  const rows = receiptRows(payment);
  const preview = await renderReceiptImage(rows);

  return (
    <PageContainer>
      <AutoPrintReceipt shouldPrint={print === "1"} />

      <div className="mx-auto max-w-2xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 print:hidden">
          <div>
            <h1 className="text-3xl font-bold">{corrected ? "Original receipt" : prepaid ? "OTA prepayment recorded" : "Payment recorded"}</h1>
            <p className="text-muted-foreground">Receipt {payment.receiptNumber}</p>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline">
              <Link href={"/check-ins/" + encodeURIComponent(checkInId)}>Back to stay</Link>
            </Button>
            <PrintReceiptButton />
            {thermalPrinter() && <ThermalPrintButton checkInId={checkInId} paymentId={paymentId} />}
          </div>
        </div>

        {!corrected && <EmailReceiptForm checkInId={checkInId} paymentId={paymentId}
          lastSent={payment.receiptEmailedAt?.toISOString() ?? ""}
          defaultRecipient={primaryReceiptGuest(payment)?.email ?? ""}
          configured={!!receiptEmailConfig()} />}

        <article className="mx-auto w-full max-w-[400px] overflow-hidden rounded-lg bg-white shadow-sm print:mx-0 print:w-[80mm] print:max-w-full print:rounded-none print:shadow-none">
          {/* The browser and ESC/POS printer use the same receipt layout. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img data-receipt-image src={"data:image/png;base64," + preview.toString("base64")} alt="" className="block w-full" />
          <div className="sr-only">
            {rows.map((row, index) => row.kind === "text" && <p key={index}>{row.cells.join("  ")}</p>)}
            <a href="https://goldenskywave.com">Golden Sky Wave website</a>
          </div>
        </article>
      </div>
    </PageContainer>
  );
}
