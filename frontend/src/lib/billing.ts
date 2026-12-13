import { BookingError } from "./reservations/calendar";

export type TaxMode = "UNCONFIRMED" | "NON_VAT" | "INCLUSIVE" | "EXCLUSIVE";
export type ChargeInput = {
  rate: string;
  quantity: number;
  taxMode: TaxMode;
  guests?: number;
  seniors?: number;
  pwd?: number;
  walkIn?: boolean;
};

const max = 9999999999;
export function cents(value: string) {
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(value)) throw new BookingError("Enter a price with at most two decimal places.");
  const [whole, fraction = ""] = value.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

export function money(value: number) {
  if (!Number.isSafeInteger(value) || value < 0 || value > max)
    throw new BookingError("The charge or stay total is outside the supported amount.");
  return Math.floor(value / 100) + "." + String(value % 100).padStart(2, "0");
}

// Reservations quote accommodation before any guest IDs have been verified.
export function reservationQuote(rate: string, units: number, nights: number, directDiscount: boolean) {
  return priceCharge({ rate, quantity: units * nights, taxMode: "INCLUSIVE", walkIn: directDiscount });
}

// Integer centavos, rounded half up at each posted line. Allocate any
// rounding difference to the last share, so all parts reconcile exactly.
function share(value: number, numerator: number, denominator: number) {
  return Number((BigInt(value) * BigInt(numerator) + BigInt(Math.floor(denominator / 2))) / BigInt(denominator));
}

export function priceCharge({ rate, quantity, taxMode, guests = 1, seniors = 0, pwd = 0, walkIn = false }: ChargeInput) {
  if (![guests, quantity, seniors, pwd].every(Number.isSafeInteger) ||
    guests < 1 || quantity < 1 || quantity > 2147483647 || seniors < 0 || pwd < 0 || seniors + pwd > guests)
    throw new BookingError("Check the quantity and verified guest counts.");
  const full = cents(rate) * quantity;
  const gross = money(full);
  // The direct room rate applies to the whole accommodation charge before
  // dividing it among occupants. Only verified shares get VAT relief and 20% off.
  const directReduction = walkIn ? share(full, 10, 100) : 0;
  const roomCharge = full - directReduction;
  const eligible = share(roomCharge, seniors + pwd, guests);
  const exemptBase = taxMode === "INCLUSIVE" ? share(eligible, 100, 112) : eligible;
  const discount = share(exemptBase, 20, 100);
  const senior = seniors ? share(discount, seniors, seniors + pwd) : 0;
  const normal = roomCharge - eligible;
  const vat = taxMode === "INCLUSIVE" ? normal - share(normal, 100, 112) :
    taxMode === "EXCLUSIVE" ? share(normal, 12, 100) : 0;
  const exempt = exemptBase - discount;
  return {
    taxMode, unitPrice: money(cents(rate)), quantity, gross,
    seniorDiscount: money(senior), pwdDiscount: money(discount - senior),
    walkInDiscount: money(directReduction), vatRemoved: money(eligible - exemptBase),
    vat: money(vat), exempt: money(exempt),
    amount: money(normal + exempt + (taxMode === "EXCLUSIVE" ? vat : 0)),
  };
}
