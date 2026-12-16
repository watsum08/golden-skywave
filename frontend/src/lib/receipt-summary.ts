import type { ThermalReceipt } from "./thermal-receipt";

export function summarizeReceipt({ amount, folioLines }: Pick<ThermalReceipt, "amount" | "folioLines">) {
  type Line = ThermalReceipt["folioLines"][number];
  const taxLines = folioLines.filter(line => line.taxMode === "INCLUSIVE" || line.taxMode === "EXCLUSIVE");
  const sum = (get: (line: Line) => ThermalReceipt["amount"], lines = folioLines) =>
    lines.reduce((total, line) => total.plus(get(line)), amount.minus(amount));
  const adjustments = [
    { label: "Less direct rate", amount: sum(line => line.walkInDiscount) },
    { label: "Less VAT exemption", amount: sum(line => line.vatRemoved) },
    { label: "Less senior discount", amount: sum(line => line.seniorDiscount) },
    { label: "Less PWD discount", amount: sum(line => line.pwdDiscount) },
  ].filter(line => line.amount.gt(0));

  return {
    gross: sum(line => line.gross),
    adjustments,
    tax: taxLines.length ? [
      { label: "VATable sales", amount: sum(line => line.amount.minus(line.exempt).minus(line.vat), taxLines) },
      { label: "VAT-exempt sales", amount: sum(line => line.exempt, taxLines) },
      { label: "VAT (12%)", amount: sum(line => line.vat, taxLines) },
    ] : [],
    hasHistoricalCharges: folioLines.some(line => !["INCLUSIVE", "EXCLUSIVE", "NON_VAT"].includes(line.taxMode)),
  };
}
