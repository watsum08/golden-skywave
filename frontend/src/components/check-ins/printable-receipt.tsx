import { depositReference, depositTerms } from "@/lib/deposit-acknowledgment";
import { hotelAddress, hotelEmail, hotelLogoPath, hotelName, hotelWebsite } from "@/lib/hotel-contact";
import { isOtaPrepayment, paymentLabels } from "@/lib/payment-methods";
import { primaryReceiptGuest } from "@/lib/receipt-email";
import { summarizeReceipt } from "@/lib/receipt-summary";
import { dayLabel, pesos } from "@/lib/reservations/calendar";
import type { ThermalReceipt } from "@/lib/thermal-receipt";

const cebuTime = new Intl.DateTimeFormat("en-PH", {
  timeZone: "Asia/Manila", dateStyle: "medium", timeStyle: "short",
});
const currency = (amount: ThermalReceipt["amount"]) => pesos(amount.toFixed(2));

function PrintHeading({ title }: { title: string }) {
  return (
    <header className="mb-5 flex items-center gap-4 border-b pb-4">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={hotelLogoPath} alt="" width={64} height={64} />
      <div>
        <p className="text-sm font-semibold">{hotelName}</p>
        <h1 className="text-2xl font-bold">{title}</h1>
      </div>
    </header>
  );
}

function PrintFooter() {
  return (
    <footer className="mt-6 space-y-1 border-t pt-4 text-sm">
      {hotelAddress.map(line => <p key={line}>{line}</p>)}
      <p>{hotelEmail} · <a href={hotelWebsite}>goldenskywave.com</a></p>
      <p className="mt-2 text-xs">This document is not valid for claim of input tax.</p>
    </footer>
  );
}

function PrintDetails({ fields }: { fields: { label: string; value: string }[] }) {
  return (
    <dl className="mb-5 grid grid-cols-2 gap-x-5 gap-y-3 text-sm">
      {fields.map(({ label, value }) => (
        <div key={label} className="[overflow-wrap:anywhere]">
          <dt>{label}</dt>
          <dd className="font-semibold">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function PrintableReceipt({ receipt }: { receipt: ThermalReceipt }) {
  const guest = primaryReceiptGuest(receipt);
  const { room } = receipt.checkIn;
  const prepaid = isOtaPrepayment(receipt.method);
  const corrected = receipt.status !== "PAID";
  const title = prepaid ? "OTA prepayment acknowledgment" : "Payment receipt";
  const totalLabel = corrected ? "Original amount" : prepaid ? "Total prepaid" : "Total paid";
  const summary = summarizeReceipt(receipt);
  const commonFields = [
    { label: prepaid ? "Recorded on" : "Date", value: cebuTime.format(receipt.paidAt) + " Cebu" },
    { label: "Guest", value: guest ? guest.firstName + " " + guest.lastName : "—" },
    { label: "Room", value: room.roomNumber + (room.name ? " · " + room.name : "") },
    { label: prepaid ? "Recorded by" : "Cashier", value: receipt.receivedBy.firstName + " " + receipt.receivedBy.lastName },
  ];

  return (
    <div data-printable-receipt>
      <article className="payment-receipt-print">
        <PrintHeading title={title} />
        <p className="mb-3 text-xs font-medium uppercase">Not a tax invoice</p>
        {corrected && <p className="mb-4 font-semibold">
          {receipt.status === "VOIDED" ? "Voided" : "Refunded"} · Original receipt
          {receipt.correction && " · " + cebuTime.format(receipt.correction.createdAt) + " Cebu"}
        </p>}
        <PrintDetails fields={[
          { label: "Receipt number", value: receipt.receiptNumber },
          ...commonFields,
          { label: "Payment method", value: paymentLabels[receipt.method] },
          ...(receipt.referenceNumber ? [{ label: prepaid ? "Booking reference" : "Payment reference", value: receipt.referenceNumber }] : []),
        ]} />
        {receipt.folioLines.length > 0 && (
          <table className="w-full text-left text-sm">
            <thead className="border-y">
              <tr><th className="py-2">Description</th><th className="py-2 text-right">Qty</th>
                <th className="py-2 pl-3 text-right">Rate</th><th className="py-2 pl-3 text-right">Amount</th></tr>
            </thead>
            <tbody className="divide-y">
              {receipt.folioLines.map(line => (
                <tr key={line.id} className="align-top">
                  <th scope="row" className="py-2 pr-3 font-medium [overflow-wrap:anywhere]">
                    {line.description}
                    {line.startsOn && line.endsOn && <p className="mt-1 text-xs font-normal">
                      {dayLabel.format(line.startsOn)} to {dayLabel.format(line.endsOn)}
                    </p>}
                  </th>
                  <td className="py-2 text-right">{line.quantity}</td>
                  <td className="whitespace-nowrap py-2 pl-3 text-right">{currency(line.unitPrice)}</td>
                  <td className="whitespace-nowrap py-2 pl-3 text-right">{currency(line.gross)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <dl className="mt-4 ml-auto max-w-xs space-y-1.5 border-t pt-3 text-sm">
          {receipt.folioLines.length > 0 && (
            <>
              <div className="flex justify-between gap-3"><dt>Gross charges</dt><dd>{currency(summary.gross)}</dd></div>
              {summary.adjustments.map(({ label, amount }) => (
                <div key={label} className="flex justify-between gap-3"><dt>{label}</dt><dd>−{currency(amount)}</dd></div>
              ))}
              {summary.tax.map(({ label, amount }) => (
                <div key={label} className="flex justify-between gap-3"><dt>{label}</dt><dd>{currency(amount)}</dd></div>
              ))}
            </>
          )}
          <div className="flex justify-between gap-3 border-t pt-2 text-base font-bold">
            <dt>{totalLabel}</dt><dd>{currency(receipt.amount)}</dd>
          </div>
          {receipt.cash && (
            <>
              <div className="flex justify-between gap-3">
                <dt>{receipt.depositAmount ? "Cash tendered for stay" : "Cash tendered"}</dt><dd>{pesos(receipt.cash.tendered)}</dd>
              </div>
              <div className="flex justify-between gap-3"><dt>Change</dt><dd>{pesos(receipt.cash.change)}</dd></div>
            </>
          )}
        </dl>
        {summary.hasHistoricalCharges && <p className="mt-3 text-xs">VAT split unavailable for historical charges.</p>}
        <PrintFooter />
      </article>
      {receipt.depositAmount && (
        <article className="payment-receipt-print break-before-page">
          <PrintHeading title="Refundable deposit acknowledgment" />
          <PrintDetails fields={[
            { label: "Deposit reference", value: depositReference(receipt.receiptNumber) },
            { label: "Stay receipt", value: receipt.receiptNumber },
            ...commonFields,
          ]} />
          <p className="flex justify-between gap-3 border-y py-3 text-base font-bold">
            Cash received <span>{currency(receipt.depositAmount)}</span>
          </p>
          <p className="mt-4 text-sm">{depositTerms}</p>
          <PrintFooter />
        </article>
      )}
    </div>
  );
}
