"use server";

import { createHash, randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { countryForNationality } from "@/lib/nationalities";
import { logEvent } from "@/lib/staff";
import { isOtaSource, sourceLabel } from "@/lib/reservations/sources";
import { bookingActor } from "@/lib/reservations/access";
import { deliverReservationConfirmation } from "@/lib/reservations/confirmation-delivery";
import { BookingError, stayWindow, today, type Offer } from "@/lib/reservations/calendar";
import {
  availableOffers, changeBooking, checkVersion, inventoryTransaction, lockBooking, lockRooms,
} from "@/lib/reservations/inventory";

const text = z.string().trim().min(1).max(100);
const fields = z.object({
  requestId: z.uuid(), roomId: text, arrival: text, departure: text,
  guestCount: z.coerce.number().int().positive(), rate: text, subtotal: text,
  leadFirstName: text, leadLastName: text,
  source: z.enum(["DIRECT", "BOOKING_COM", "AGODA", ""]).optional(),
  externalReference: z.string().trim().max(128).optional(),
  phone: z.string().trim().max(50), email: z.string().trim().toLowerCase().max(254).pipe(z.union([z.email(), z.literal("")])),
  leadNationality: z.string().trim().max(100).optional(),
});

type Edit = { id: string; version: number };

function message(error: unknown) {
  if (error instanceof BookingError) return error.message;
  console.error("Reservation action failed", error instanceof Prisma.PrismaClientKnownRequestError ? error.code : "unexpected error");
  return "Could not save or retrieve availability. Please try again.";
}

export async function searchRooms(from: string, to: string, count: number, edit?: Edit):
  Promise<{ offers: Offer[]; error?: string }> {
  try {
    await bookingActor();
    const stay = stayWindow(from, to, count);
    const current = edit ? await prisma.reservation.findUnique({ where: { id: edit.id } }) : null;
    if (edit) {
      if (!current) throw new BookingError("Reservation no longer exists.");
      checkVersion(current, edit.version);
    }
    return { offers: await availableOffers(prisma, stay, current ?? undefined) };
  } catch (error) {
    return { offers: [], error: message(error) };
  }
}

function finish(id: string, query = ""): never {
  revalidatePath("/");
  revalidatePath("/reservations");
  revalidatePath("/reservations/" + id);
  revalidatePath("/rooms");
  revalidatePath("/housekeeping");
  revalidatePath("/check-ins/new");
  redirect("/reservations/" + id + query);
}

export async function saveBooking(edit: Edit | undefined, _state: string, form: FormData) {
  let saved: { id: string; emailOnCreate?: boolean };
  let actorId: string;
  try {
    actorId = await bookingActor();
    const parsed = fields.safeParse(Object.fromEntries(form));
    if (!parsed.success) throw new BookingError("Check the guest name, email and required fields.");
    const data = parsed.data;
    if (!data.phone && !data.email) throw new BookingError("Enter a phone number or email.");
    const { requestId, roomId, leadFirstName, leadLastName, leadNationality } = data;
    const country = countryForNationality(leadNationality);
    if (leadNationality && !country) throw new BookingError("Choose a country for the lead guest's nationality.");
    // Keep the original hash format for bookings submitted without a nationality.
    const requestHash = createHash("sha256").update(JSON.stringify({
      ...data, leadNationality: country?.name,
    })).digest("hex");
    saved = await inventoryTransaction(async tx => {
      if (!edit) {
        const existing = await tx.reservation.findUnique({ where: { requestId } });
        if (existing) {
          if (existing.createdById !== actorId || existing.requestHash !== requestHash)
            throw new BookingError("This form has already been submitted. Open a new reservation.");
          return { id: existing.id };
        }
      }
      const stay = stayWindow(data.arrival, data.departure, data.guestCount);
      const prior = edit && await tx.reservation.findUniqueOrThrow({ where: { id: edit.id } });
      await lockRooms(tx, prior ? [roomId, prior.roomId] : [roomId]);
      const current = edit && await lockBooking(tx, edit.id);
      if (current && edit) checkVersion(current, edit.version);
      const source = data.source || (current ? current.source : null);
      if (!current && !source) throw new BookingError("Choose a booking source.");
      const externalReference = isOtaSource(source)
        ? (data.source ? data.externalReference : current && current.externalReference) || null
        : null;
      if (isOtaSource(source) && !externalReference)
        throw new BookingError("Enter the booking reference from " + sourceLabel(source) + ".");
      const [offer] = await availableOffers(tx, stay, current, roomId);
      if (!offer) throw new BookingError("No longer available for the full stay. Review the updated options.");
      if (offer.rate !== data.rate || offer.subtotal !== data.subtotal)
        throw new BookingError("The price changed. Review the new quote and confirm again.");
      const values = {
        ...stay, roomId, leadFirstName, leadLastName, phone: data.phone || null,
        leadNationality: leadNationality === undefined && current ? current.leadNationality : country?.name ?? null,
        email: data.email || null, source, externalReference, nightlyRate: new Prisma.Decimal(offer.rate),
      };
      if (current) {
        const sourceChanged = source !== current.source;
        const referenceChanged = externalReference !== current.externalReference;
        const reason = [
          "Reservation amended",
          ...(sourceChanged ? [sourceLabel(current.source) + " → " + sourceLabel(source)] : []),
          ...(referenceChanged ? ["External booking reference updated"] : []),
        ].join(" · ");
        await changeBooking(tx, current, actorId, "CONFIRMED", reason, values);
        await logEvent(tx, actorId, "RESERVATION_AMENDED", current.id, reason);
        return { id: current.id };
      }
      const created = await tx.reservation.create({
        data: {
          ...values, requestId, requestHash, createdById: actorId,
          confirmationCode: "GSW-" + randomBytes(5).toString("hex").toUpperCase(),
          events: { create: { actorId, version: 1, status: "CONFIRMED", reason: "Booking confirmed · " + sourceLabel(source) } },
        },
      });
      await logEvent(tx, actorId, "RESERVATION_CREATED", created.id, sourceLabel(source));
      return { id: created.id, emailOnCreate: !!data.email };
    }, !edit);
  } catch (error) {
    return message(error);
  }
  if (saved.emailOnCreate) {
    try {
      await deliverReservationConfirmation(saved.id, 1, actorId);
    } catch {
      // The confirmed booking stands if the mail attempt fails unexpectedly.
      console.error("Reservation confirmation email result could not be recorded.");
      finish(saved.id, "?email=unconfirmed");
    }
  }
  finish(saved.id);
}

type ConfirmationEmailState = { sent: boolean; message: string };

export async function sendBookingConfirmation(id: string, version: number,
  _state: ConfirmationEmailState, _form: FormData): Promise<ConfirmationEmailState> {
  try {
    const actorId = await bookingActor();
    const result = await deliverReservationConfirmation(id, version, actorId);
    revalidatePath("/reservations/" + id);
    return result;
  } catch (error) {
    return { sent: false, message: error instanceof BookingError ? error.message :
      "Email delivery could not be confirmed. Reload the reservation or try again." };
  }
}

export async function releaseBooking(edit: Edit, _state: string, form: FormData) {
  try {
    const actor = await bookingActor();
    const status = form.get("status");
    const reason = String(form.get("reason") ?? "").trim();
    if (status !== "CANCELLED" && status !== "NO_SHOW") throw new BookingError("Invalid action.");
    if (!reason || reason.length > 250) throw new BookingError("Enter a brief reason.");
    await inventoryTransaction(async tx => {
      const prior = await tx.reservation.findUniqueOrThrow({ where: { id: edit.id } });
      await lockRooms(tx, [prior.roomId]);
      const current = await lockBooking(tx, edit.id);
      checkVersion(current, edit.version);
      if (status === "NO_SHOW" && current.arrival >= today())
        throw new BookingError("Mark a no-show after the arrival day ends.");
      await changeBooking(tx, current, actor, status, reason);
      await logEvent(tx, actor, "RESERVATION_" + status, current.id);
    });
  } catch (error) {
    return message(error);
  }
  finish(edit.id);
}
