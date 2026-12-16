export class BookingError extends Error {}

export const iso = (day: Date) => day.toISOString().slice(0, 10);

export const dayLabel = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC", weekday: "short", month: "short", day: "numeric", year: "numeric",
});

export function dateOnly(value: string) {
  const day = new Date(value + "T00:00:00Z");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(+day) || iso(day) !== value)
    throw new BookingError("Enter valid calendar dates.");
  return day;
}

export function today(now = new Date()) {
  const local = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(now);
  return dateOnly(local);
}

export function stayWindow(from: string, to: string, count: number) {
  const arrival = dateOnly(from);
  const departure = dateOnly(to);
  if (arrival < today()) throw new BookingError("Arrival cannot be in the past.");
  if (departure <= arrival) throw new BookingError("Departure must be after arrival.");
  if (!Number.isSafeInteger(count) || count < 1) throw new BookingError("Enter a positive guest count.");
  return { arrival, departure, guestCount: count };
}

export type StayWindow = ReturnType<typeof stayWindow>;
export const nights = (start: Date, end: Date) => (+end - +start) / 86400000;
export const pesos = (value: string | number) =>
  Number(value).toLocaleString("en-PH", { style: "currency", currency: "PHP" });

type Allocation = { start: Date; end: Date | null; guests: number };

// Aggregate all arrivals and departures on a date before measuring the peak.
export function peakGuests(start: Date, end: Date, allocations: Allocation[]) {
  const changes = new Map<number, number>();
  for (const a of allocations) {
    const from = Math.max(+start, +a.start);
    const until = Math.min(+end, a.end ? +a.end : +end);
    if (from >= until) continue;
    changes.set(from, (changes.get(from) ?? 0) + a.guests);
    changes.set(until, (changes.get(until) ?? 0) - a.guests);
  }
  let occupied = 0;
  let peak = 0;
  for (const [, delta] of [...changes].sort(([a], [b]) => a - b)) {
    occupied += delta;
    peak = Math.max(peak, occupied);
  }
  return peak;
}

export type Offer = {
  id: string;
  number: string;
  name: string | null;
  type: string;
  remaining: number;
  rate: string;
  units: number;
  nights: number;
  subtotal: string;
};
