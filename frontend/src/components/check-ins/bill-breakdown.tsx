import { cents, money, type priceCharge } from "@/lib/billing";
import { pesos } from "@/lib/reservations/calendar";

export function BillBreakdown({ line }: { line: ReturnType<typeof priceCharge> }) {
  const vatable = cents(line.amount) - cents(line.exempt) - cents(line.vat);
  return <dl className="space-y-1 text-sm [&>div]:flex [&>div]:justify-between [&>div]:gap-3">
    <div><dt>Listed price × {line.quantity}</dt><dd>{pesos(line.gross)}</dd></div>
    {([
      ["Direct rate adjustment", line.walkInDiscount], ["VAT removed", line.vatRemoved],
      ["Senior discount", line.seniorDiscount], ["PWD discount", line.pwdDiscount],
    ] as const).map(([label, value]) => cents(value) > 0 &&
      <div key={label} className="text-primary"><dt>{label}</dt><dd>−{pesos(value)}</dd></div>)}
    {line.taxMode === "INCLUSIVE" || line.taxMode === "EXCLUSIVE" ? <>
      <div className="text-xs text-muted-foreground"><dt>VATable sales</dt><dd>{pesos(money(vatable))}</dd></div>
      <div className="text-xs text-muted-foreground"><dt>VAT-exempt sales</dt><dd>{pesos(line.exempt)}</dd></div>
      <div className="text-xs text-muted-foreground"><dt>VAT (12%)</dt><dd>{pesos(line.vat)}</dd></div>
    </> : <div className="text-xs text-muted-foreground">{line.taxMode === "NON_VAT" ? "Non-VAT" : "Historical charge · VAT split unavailable"}</div>}
    <div className="border-t pt-2 font-semibold"><dt>Charge</dt><dd>{pesos(line.amount)}</dd></div>
  </dl>;
}
