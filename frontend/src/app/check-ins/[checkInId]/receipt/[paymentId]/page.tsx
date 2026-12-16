import { notFound } from "next/navigation";

import { requireBookingPage } from "@/lib/reservations/access";
import { isOtaPrepayment } from "@/lib/payment-methods";
import { receiptDocuments, renderReceiptImage } from "@/lib/thermal-receipt";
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
import { PrintableReceipt } from "@/components/check-ins/printable-receipt";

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

  if (print === "frame" || print === "1") {
    return (
      <PageContainer>
        {print === "1" && (
          <div className="mb-5 print:hidden">
            <AutoPrintReceipt shouldPrint />
            <PrintReceiptButton />
          </div>
        )}
        <div className="mx-auto max-w-3xl bg-white p-5 text-black print:max-w-none print:p-0">
          <PrintableReceipt receipt={payment} />
        </div>
      </PageContainer>
    );
  }

  const corrected = payment.status !== "PAID";
  const prepaid = isOtaPrepayment(payment.method);
  const documents = await Promise.all(receiptDocuments(payment).map(async document => ({
    ...document, preview: await renderReceiptImage(document.rows),
  })));

  return (
    <PageContainer>
      <div className="hidden print:block"><PrintableReceipt receipt={payment} /></div>
      <div className="mx-auto max-w-2xl space-y-6 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold">{corrected ? "Original receipt" : prepaid ? "OTA prepayment recorded" : "Payment recorded"}</h1>
            <p className="text-muted-foreground">Receipt {payment.receiptNumber}</p>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline">
              <Link href={"/check-ins/" + encodeURIComponent(checkInId)}>Back to stay</Link>
            </Button>
            <PrintReceiptButton />
            {thermalPrinter() && <ThermalPrintButton checkInId={checkInId} paymentId={paymentId}
              hasDeposit={documents.length > 1} />}
          </div>
        </div>

        {!corrected && <EmailReceiptForm checkInId={checkInId} paymentId={paymentId}
          lastSent={payment.receiptEmailedAt?.toISOString() ?? ""}
          defaultRecipient={primaryReceiptGuest(payment)?.email ?? ""}
          configured={!!receiptEmailConfig()} />}

        {documents.map(({ label, preview, rows }, index) => (
          <article key={label} aria-label={label} className="mx-auto w-full max-w-[400px] overflow-hidden rounded-lg bg-white shadow-sm">
            {/* On-screen preview of the ESC/POS slip. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={"data:image/png;base64," + preview.toString("base64")} alt="" className="block w-full" />
            <div className="sr-only">
              {rows.map((row, index) => row.kind === "text" && <p key={index}>{row.cells.join("  ")}</p>)}
              {!index && <a href="https://goldenskywave.com">Golden Sky Wave website</a>}
            </div>
          </article>
        ))}
      </div>
    </PageContainer>
  );
}
