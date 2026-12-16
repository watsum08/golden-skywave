import { createHash } from "node:crypto";
import { z } from "zod";
import { prisma } from "../prisma";
import { deliverHotelEmail, receiptEmailConfig } from "../receipt-email-delivery";
import { logEvent } from "../staff";
import { bookingActor } from "./access";
import { buildReservationEmail } from "./confirmation";
import { lockBooking } from "./inventory";

const reservationEmailActions = {
  accepted: "RESERVATION_EMAIL_SENT",
  configuration: "RESERVATION_EMAIL_CONFIGURATION",
  rejected: "RESERVATION_EMAIL_FAILED",
  unknown: "RESERVATION_EMAIL_UNCONFIRMED",
} as const;

const recipientAddress = z.string().trim().max(254).pipe(z.email());
const revision = (version: number) => "Confirmation version " + version;

export async function lastConfirmationEmail(id: string, version: number) {
  return prisma.staffEvent.findFirst({
    where: { target: id, reason: revision(version), action: { in: Object.values(reservationEmailActions) } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { action: true, createdAt: true },
  });
}

const deliveryMessage = {
  accepted: "Confirmation email accepted by the email provider.",
  configuration: "The reservation is saved. The email sender needs to be configured in the PMS.",
  rejected: "The reservation is saved. The email provider rejected the message. Check the guest email before retrying.",
  unknown: "The reservation is saved. Email delivery could not be confirmed. Check the connection or try again.",
  stale: "The reservation changed. Reload it before sending the confirmation.",
  missing: "Add a valid guest email under Amend reservation before sending a confirmation.",
} as const;

export async function deliverReservationConfirmation(id: string, version: number, actorId: string) {
  const result = await prisma.$transaction(async tx => {
    const booking = await lockBooking(tx, id);
    if (booking.status !== "CONFIRMED" || booking.version !== version) return "stale";
    if (await bookingActor(tx) !== actorId) return "stale";
    const recipient = recipientAddress.safeParse(booking.email);
    if (!recipient.success) return "missing";

    // A matching audit event survives retries and Resend's idempotency window.
    const key = "reservation-email-" + createHash("sha256").update(JSON.stringify([id, version])).digest("hex");
    if (await tx.staffEvent.findUnique({ where: { id: key }, select: { id: true } })) return "accepted";

    const config = receiptEmailConfig();
    const room = await tx.room.findUniqueOrThrow({
      where: { id: booking.roomId }, select: { name: true, type: true },
    });
    const outcome = config
      ? await deliverHotelEmail(config, recipient.data, key, buildReservationEmail({ ...booking, room }))
      : "configuration";
    const action = reservationEmailActions[outcome];
    if (outcome === "accepted") {
      await tx.staffEvent.create({ data: { id: key, actorId, action, target: id, reason: revision(version) } });
    } else {
      await logEvent(tx, actorId, action, id, revision(version));
    }
    return outcome;
  }, { timeout: 15000 });
  return { sent: result === "accepted", message: deliveryMessage[result] };
}

export function confirmationEmailStatus(action?: string) {
  switch (action) {
    case reservationEmailActions.accepted: return "Accepted by the email provider";
    case reservationEmailActions.configuration: return "Email sender configuration needs attention";
    case reservationEmailActions.rejected: return "Email rejected by the provider";
    case reservationEmailActions.unknown: return "Email delivery could not be confirmed";
    default: return "No confirmation email recorded for these booking details";
  }
}
