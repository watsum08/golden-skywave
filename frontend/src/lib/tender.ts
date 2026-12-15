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
