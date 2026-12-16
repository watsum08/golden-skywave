import { cents, money } from "./billing";

export function cashChange(tendered: string, balance: string) {
  try {
    const received = cents(tendered);
    const due = cents(balance);
    return received >= due ? { tendered: money(received), change: money(received - due) } : null;
  } catch {
    return null;
  }
}

export function cashCollectionTotal(balance: string, deposit = "0.00") {
  return ((cents(balance) + cents(deposit)) / 100).toFixed(2);
}

export function cashCollection(tendered: string, balance: string, deposit = "0.00") {
  try {
    if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(tendered)) return null;
    const received = Math.round(Number(tendered) * 100);
    const payment = cashChange(money(received - cents(deposit)), balance);
    return payment ? { tendered: (received / 100).toFixed(2), payment } : null;
  } catch {
    return null;
  }
}
