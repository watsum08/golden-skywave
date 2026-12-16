"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { queueDeparture, refreshRoomStatus } from "@/lib/housekeeping";
import { bookingActor } from "@/lib/reservations/access";
import { BookingError } from "@/lib/reservations/calendar";
import { inventoryTransaction, lockRooms } from "@/lib/reservations/inventory";
import { confirmedMoveBeds, moveDestinations, moveStaySelect, moveWindow, validateMoveBeds } from "@/lib/stay-moves";
import { logEvent } from "@/lib/staff";

export async function moveStayAction(_previous: string, form: FormData) {
  const read = (key: string) => String(form.get(key) ?? "").trim();
  const id = read("checkInId");
  const destinationId = read("destination");
  const reason = read("reason");
  if (!id || !destinationId || !reason || reason.length > 500)
    return "Choose a destination and enter a reason of up to 500 characters.";

  try {
    const staffId = await bookingActor();
    await inventoryTransaction(async tx => {
      const source = await tx.checkIn.findUnique({ where: { id }, select: { roomId: true } });
      if (!source) throw new BookingError("Stay not found.");
      await lockRooms(tx, [source.roomId, destinationId]);
      await tx.$queryRaw`SELECT id FROM "CheckIn" WHERE id = ${id} FOR UPDATE`;
      if (await bookingActor(tx) !== staffId) throw new BookingError("Sign in again to move this stay.");
      const stay = await tx.checkIn.findUniqueOrThrow({ where: { id }, select: moveStaySelect });
      moveWindow(stay);
      if (stay.roomId !== source.roomId || stay.updatedAt.toISOString() !== read("version"))
        throw new BookingError("This stay changed. Reload Stay Details and review the move again.");

      const previousBeds = confirmedMoveBeds(stay);
      const sameRoom = stay.roomId === destinationId;
      const dorm = stay.room.type === "DORM";
      const guests = sameRoom ? stay.guests.filter(guest => guest.id === read("guest")) : stay.guests;
      if (sameRoom && (!dorm || guests.length !== 1)) throw new BookingError("Select the dorm guest to move.");
      const vacated = guests.map(({ bedNumber }) => ({ bedNumber }));
      const destination = sameRoom ? stay.room : (await moveDestinations(tx, stay, destinationId))[0];
      if (!destination) throw new BookingError("The destination is no longer available for the remaining stay.");

      const beds = dorm ? guests.map(guest => Number(read("bed-" + guest.id))) : [];
      if (dorm) validateMoveBeds(destination, beds);
      if (!sameRoom) {
        await tx.payment.updateMany({
          where: { checkInId: id, receiptRoomNumber: null },
          data: {
            receiptRoomNumber: stay.room.roomNumber, receiptRoomName: stay.room.name,
            receiptRoomType: stay.room.type,
          },
        });
      }
      await tx.checkIn.update({ where: { id }, data: { roomId: destination.id, updatedById: staffId } });
      for (const [index, guest] of guests.entries()) {
        if (dorm) await tx.checkInGuest.update({ where: { id: guest.id }, data: { bedNumber: beds[index] } });
      }
      await queueDeparture(tx, {
        id, roomId: stay.roomId, room: stay.room,
        totalGuests: sameRoom ? 1 : stay.totalGuests, guests: vacated,
      });
      await refreshRoomStatus(tx, stay.roomId);
      if (!sameRoom) await refreshRoomStatus(tx, destination.id);

      const bedLabel = (items: number[]) => items.length ? " (beds " + items.join(", ") + ")" : "";
      const fromBeds = sameRoom ? vacated.flatMap(guest => guest.bedNumber ?? []) : previousBeds;
      await logEvent(tx, staffId, "STAY_MOVED", id,
        `Room ${stay.room.roomNumber}${bedLabel(fromBeds)} → Room ${destination.roomNumber}${bedLabel(beds)}\n${reason}`);
    });
  } catch (error) {
    if (error instanceof BookingError) return error.message;
    console.error("Failed to move stay:", error);
    return "The move could not be saved. Reload Stay Details and verify the current room and beds.";
  }
  for (const path of ["/", "/rooms", "/housekeeping", "/check-ins", "/activity", "/cashier/sales"]) {
    revalidatePath(path);
  }
  revalidatePath("/guests", "layout");
  revalidatePath("/reservations", "layout");
  revalidatePath("/check-ins/" + id, "layout");
  redirect("/check-ins/" + encodeURIComponent(id) + "?moved=1");
}
