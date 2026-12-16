"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { guestBenefit } from "@/lib/folio";
import { priceCharge } from "@/lib/billing";
import { catalog, lostKeycardFee } from "@/lib/billing-catalog";
import { bookingActor } from "@/lib/reservations/access";
import { BookingError, dateOnly, iso, nights, today } from "@/lib/reservations/calendar";
import { availableOffers, inventoryTransaction, lockRooms } from "@/lib/reservations/inventory";
import { logEvent } from "@/lib/staff";

export async function postCharge(_previous: string, form: FormData): Promise<string> {
  const get = (key: string) => String(form.get(key) ?? "").trim();
  const id = get("checkInId");
  try {
    const actor = await bookingActor();
    await inventoryTransaction(async tx => {
      const row = await tx.checkIn.findUnique({ where: { id }, select: { roomId: true } });
      if (!row) throw new BookingError("Stay not found.");
      await lockRooms(tx, [row.roomId]);
      await tx.$queryRaw`SELECT id FROM "CheckIn" WHERE id = ${id} FOR UPDATE`;
      if (await bookingActor(tx) !== actor) throw new BookingError("Sign in again.");
      const stay = await tx.checkIn.findUniqueOrThrow({
        where: { id },
        select: {
          status: true, roomId: true, checkOutDate: true, totalGuests: true,
          subtotalAmount: true, finalAmount: true,
          room: { select: { type: true, baseRatePerNight: true } },
          guests: { select: {
            id: true, seniorDiscountEligible: true, seniorCitizenIdExpiresOn: true,
            primaryIdExpiresOn: true,
            pwdVerifiedAt: true, pwdExpiresOn: true,
          } },
          _count: { select: { folioLines: true } },
        },
      });
      if (stay.status !== "CHECKED_IN" || stay.roomId !== row.roomId)
        throw new BookingError("Only an in-house guest can receive additional charges.");
      if (String(stay._count.folioLines) !== get("version"))
        throw new BookingError("The folio changed. Reload and review the posted charges.");
      const day = today();
      const eligible = (g: typeof stay.guests[number]) => guestBenefit(g, day);
      const extension = get("code") === "EXTENSION";
      const lostKeycard = get("code") === lostKeycardFee.code;
      const item = catalog.find(i => i.code === get("code"));
      let endsOn: Date | null = null;
      let beneficiaryId: string | null = null;
      let line;
      if (extension) {
        const start = stay.checkOutDate;
        const checkout = dateOnly(get("until"));
        endsOn = checkout;
        if (!start || iso(start) !== get("start") || endsOn <= start || endsOn <= day)
          throw new BookingError("Choose a later checkout date and review the extra nights.");
        const expiringId = stay.guests.find(guest => guest.primaryIdExpiresOn && guest.primaryIdExpiresOn < checkout);
        if (expiringId?.primaryIdExpiresOn)
          throw new BookingError("A guest's primary ID is valid through " + iso(expiringId.primaryIdExpiresOn) +
            ". The stay cannot extend past that date.");
        const [offer] = await availableOffers(tx, {
          arrival: start, departure: endsOn, guestCount: stay.totalGuests,
        }, undefined, stay.roomId);
        if (!offer) throw new BookingError("The room or beds are unavailable for the entire extension.");
        if (stay.guests.length !== stay.totalGuests)
          throw new BookingError("Review the linked guests before extending this stay.");
        line = priceCharge({
          rate: stay.room.baseRatePerNight.toFixed(2), taxMode: "INCLUSIVE",
          quantity: nights(start, endsOn) * (stay.room.type === "DORM" ? stay.totalGuests : 1),
          guests: stay.totalGuests, seniors: stay.guests.filter(g => eligible(g) === "senior").length,
          pwd: stay.guests.filter(g => eligible(g) === "pwd").length,
        });
      } else if (lostKeycard) {
        const guest = stay.guests.find(g => g.id === get("beneficiary"));
        if (!guest) throw new BookingError("Select the guest who lost the keycard.");
        beneficiaryId = guest.id;
        line = priceCharge(lostKeycardFee);
      } else {
        if (!item) throw new BookingError("Choose a listed hotel service.");
        const guest = stay.guests.find(g => g.id === get("beneficiary"));
        const benefit = guest && eligible(guest);
        const verified = stay.guests.filter(eligible).length;
        if (!benefit && (verified === stay.totalGuests ||
          (verified || get("beneficiary")) && get("beneficiary") !== "regular"))
          throw new BookingError("Review the guest's discount eligibility.");
        beneficiaryId = guest?.id ?? null;
        line = priceCharge({
          rate: item.rate, quantity: Number(get("quantity")), taxMode: "INCLUSIVE",
          seniors: benefit === "senior" ? 1 : 0, pwd: benefit === "pwd" ? 1 : 0,
        });
      }
      if (line.unitPrice !== get("rate") || line.amount !== get("amount") || line.amount === "0.00")
        throw new BookingError("The price or eligibility changed. Reload and review the charge.");
      if (stay.finalAmount.plus(line.amount).gt("99999999.99") || stay.subtotalAmount.plus(line.gross).gt("99999999.99"))
        throw new BookingError("This charge exceeds the supported stay total.");
      const description = lostKeycard ? lostKeycardFee.label : item ? item.label + " (" + item.unit + ")" :
        stay.room.type === "DORM" ? "Extra dorm bed nights" : "Extra room nights";
      await tx.checkIn.update({
        where: { id },
        data: {
          ...(endsOn && { checkOutDate: endsOn }), updatedById: actor,
          subtotalAmount: { increment: line.gross }, finalAmount: { increment: line.amount },
          seniorDiscountAmount: { increment: line.seniorDiscount },
          folioLines: { create: {
            ...line, postedById: actor, kind: extension ? "EXTENSION" : "SERVICE",
            description, catalogCode: lostKeycard ? lostKeycardFee.code : item?.code, beneficiaryId,
            startsOn: endsOn ? stay.checkOutDate : null, endsOn,
          } },
        },
      });
      await logEvent(tx, actor, lostKeycard ? "KEYCARD_LOST" : extension ? "STAY_EXTENDED" : "FOLIO_CHARGE", id,
        description + " × " + line.quantity + " · PHP " + line.amount + (endsOn ? " · until " + iso(endsOn) : ""));
    });
  } catch (error) {
    if (error instanceof BookingError) return error.message;
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034")
      return "The stay changed. Reload and review the folio.";
    return "Unable to post the charge. Reload and check the folio before trying again.";
  }
  revalidatePath("/");
  revalidatePath("/rooms");
  revalidatePath("/guests", "layout");
  revalidatePath("/reservations", "layout");
  revalidatePath("/check-ins/new");
  if (get("code") === lostKeycardFee.code) revalidatePath("/activity");
  revalidatePath("/check-ins/" + id, "layout");
  return "";
}
