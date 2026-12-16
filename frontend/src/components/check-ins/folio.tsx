import type { FolioLine } from "@prisma/client";
import { iso, pesos } from "@/lib/reservations/calendar";
import type { TaxMode } from "@/lib/billing";
import { lostKeycardFee } from "@/lib/billing-catalog";
import { BillBreakdown } from "./bill-breakdown";

const time = new Intl.DateTimeFormat("en-PH", {
  timeZone: "Asia/Manila", dateStyle: "medium", timeStyle: "medium",
});

type Posted = FolioLine & { postedBy?: { firstName: string; lastName: string } };

export function Folio({ lines, receipt = false, guests = [] }: {
  lines: Posted[];
  receipt?: boolean;
  guests?: { id: string; name: string }[];
}) {
  return <div className="divide-y text-sm">
    {lines.map(line => (
      <div key={line.id} className="grid gap-3 py-4 sm:grid-cols-2 sm:gap-6 print:break-inside-avoid">
        <div className="space-y-1">
          <h3 className="font-semibold">{line.description}</h3>
          {!receipt && line.catalogCode === lostKeycardFee.code && line.beneficiaryId &&
            <p>{guests.find(guest => guest.id === line.beneficiaryId)?.name}</p>}
          {line.startsOn && line.endsOn && <p>{iso(line.startsOn)} to {iso(line.endsOn)}</p>}
          <p>{line.quantity} × {pesos(line.unitPrice.toString())}</p>
          {!receipt && line.postedBy && <>
            <p className="text-xs text-muted-foreground">
              {line.postedBy.firstName} {line.postedBy.lastName} · {time.format(line.postedAt)} Cebu
            </p>
            <p className="text-xs font-medium text-primary">{line.paymentId ? "Paid" : "Unpaid"}</p>
          </>}
        </div>
        <BillBreakdown line={{
          taxMode: line.taxMode as TaxMode, unitPrice: line.unitPrice.toFixed(2), quantity: line.quantity,
          gross: line.gross.toFixed(2), vat: line.vat.toFixed(2), vatRemoved: line.vatRemoved.toFixed(2),
          seniorDiscount: line.seniorDiscount.toFixed(2), pwdDiscount: line.pwdDiscount.toFixed(2),
          walkInDiscount: line.walkInDiscount.toFixed(2), exempt: line.exempt.toFixed(2), amount: line.amount.toFixed(2),
        }} />
      </div>
    ))}
  </div>;
}
