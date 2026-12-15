import type { ReservationSource } from "@prisma/client";

export const reservationSources = {
  DIRECT: "Direct",
  BOOKING_COM: "Booking.com",
  AGODA: "Agoda",
} satisfies Record<ReservationSource, string>;

export function isOtaSource(source: ReservationSource | "" | null | undefined): source is "BOOKING_COM" | "AGODA" {
  return source === "BOOKING_COM" || source === "AGODA";
}

export function sourceLabel(source: ReservationSource | null | undefined) {
  return source ? reservationSources[source] : "Source not recorded";
}
