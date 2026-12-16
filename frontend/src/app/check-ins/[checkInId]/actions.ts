"use server";

import {
  CheckInStatus,
  PaymentStatus,
  Prisma,
} from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { outstanding } from "@/lib/folio";
import { logEvent } from "@/lib/staff";
import { bookingActor } from "@/lib/reservations/access";
import { changeBooking, inventoryTransaction, lockBooking, lockRooms } from "@/lib/reservations/inventory";
import { activeBeds, bedInventory, openTasks, queueDeparture, refreshRoomStatus, validateBeds } from "@/lib/housekeeping";

class StayActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StayActionError";
  }
}

function getRequiredString(formData: FormData, fieldName: string): string {
  const value = formData.get(fieldName);

  if (typeof value !== "string" || !value.trim()) {
    throw new StayActionError(`${fieldName} is required.`);
  }

  return value.trim();
}

async function lockCheckInAndRoom(transaction: Prisma.TransactionClient, checkInId: string) {
  const stay = await transaction.checkIn.findUniqueOrThrow({
    where: { id: checkInId }, select: { roomId: true, reservationId: true },
  });
  await lockRooms(transaction, [stay.roomId]);
  const booking = stay.reservationId ? await lockBooking(transaction, stay.reservationId) : null;
  await bookingActor(transaction);
  await transaction.$queryRaw`SELECT id FROM "CheckIn" WHERE id = ${checkInId} FOR UPDATE`;
  return { checkInId, booking };
}

function revalidateStayPaths(checkInId: string): void {
  revalidatePath("/");
  revalidatePath("/reservations", "layout");
  revalidatePath("/guests", "layout");
  revalidatePath("/rooms");
  revalidatePath("/housekeeping");
  revalidatePath("/check-ins/new");
  revalidatePath("/check-ins");
  revalidatePath(`/check-ins/${checkInId}`);
  revalidatePath(`/check-ins/${checkInId}/payment`);
}

export async function cancelPendingStayAction(
  formData: FormData,
): Promise<void> {
  const checkInId = getRequiredString(formData, "checkInId");

  let reservationId: string | null;
  try {
    const actorUserId = await bookingActor();

    reservationId = await inventoryTransaction(
      async (transaction) => {
        const locked = await lockCheckInAndRoom(transaction, checkInId);

        const checkIn = await transaction.checkIn.findUnique({
          where: {
            id: locked.checkInId,
          },
          select: {
            id: true,
            roomId: true,
            status: true,
            payments: {
              where: {
                status: PaymentStatus.PAID,
              },
              select: {
                id: true,
              },
              take: 1,
            },
          },
        });

        if (!checkIn) {
          throw new StayActionError("The check-in was not found.");
        }

        if (checkIn.status !== CheckInStatus.PENDING_PAYMENT) {
          throw new StayActionError(
            "Only a pending-payment check-in can be cancelled.",
          );
        }

        if (checkIn.payments.length > 0) {
          throw new StayActionError("A paid check-in cannot be cancelled.");
        }

        await transaction.checkIn.update({
          where: {
            id: checkIn.id,
          },
          data: {
            status: CheckInStatus.CANCELLED,
            updatedById: actorUserId,
          },
        });

        if (locked.booking) {
          if (locked.booking.status !== "CONVERTED") throw new StayActionError("Reservation changed.");
          await changeBooking(transaction, locked.booking, actorUserId, "CONFIRMED", "Unpaid check-in reversed");
        }
        await refreshRoomStatus(transaction, checkIn.roomId);
        await logEvent(transaction, actorUserId, "CHECK_IN_CANCELLED", checkInId);
        return locked.booking?.id ?? null;
      },
    );
  } catch (error: unknown) {
    console.error("Failed to cancel pending stay:", error);

    redirect(`/check-ins/${encodeURIComponent(checkInId)}?cancelError=1`);
  }

  revalidateStayPaths(checkInId);

  if (reservationId) redirect("/reservations/" + reservationId);
  redirect(formData.get("origin") === "payment" ? "/rooms" : `/check-ins/${encodeURIComponent(checkInId)}`);
}

export async function checkOutStayAction(formData: FormData): Promise<void> {
  const checkInId = getRequiredString(formData, "checkInId");

  try {
    const actorUserId = await bookingActor();

    await inventoryTransaction(
      async (transaction) => {
        const locked = await lockCheckInAndRoom(transaction, checkInId);

        const checkIn = await transaction.checkIn.findUnique({
          where: {
            id: locked.checkInId,
          },
          select: {
            id: true,
            roomId: true,
            totalGuests: true,
            finalAmount: true,
            deposits: { where: { status: "HELD" }, select: { id: true }, take: 1 },
            keycardDeposits: { where: { returnedAt: null }, select: { id: true }, take: 1 },
            guests: { select: { bedNumber: true } },
            room: { select: { type: true, capacityAdults: true, capacityChildren: true } },
            status: true,
            payments: {
              where: {
                status: PaymentStatus.PAID,
              },
              select: {
                amount: true,
              },
            },
          },
        });

        if (!checkIn) {
          throw new StayActionError("The check-in was not found.");
        }

        if (checkIn.status !== CheckInStatus.CHECKED_IN) {
          throw new StayActionError(
            "Only an active checked-in stay can be checked out.",
          );
        }

        if (checkIn.deposits.length || checkIn.keycardDeposits.length)
          throw new StayActionError("Settle all deposits before checkout.");
        if (!checkIn.payments.length || !outstanding(checkIn.finalAmount, checkIn.payments).isZero()) {
          throw new StayActionError("Settle the folio before checkout.");
        }

        await transaction.checkIn.update({
          where: {
            id: checkIn.id,
          },
          data: {
            status: CheckInStatus.CHECKED_OUT,
            actualCheckOutAt: new Date(),
            updatedById: actorUserId,
          },
        });

        await queueDeparture(transaction, checkIn);
        await refreshRoomStatus(transaction, checkIn.roomId);
        await logEvent(transaction, actorUserId, "CHECKED_OUT", checkInId);
      },
    );
  } catch (error: unknown) {
    console.error("Failed to check out stay:", error);

    redirect(`/check-ins/${encodeURIComponent(checkInId)}?checkOutError=1`);
  }

  revalidateStayPaths(checkInId);

  redirect(`/check-ins/${encodeURIComponent(checkInId)}`);
}

export async function confirmDormBeds(_: string, form: FormData) {
  const checkInId = getRequiredString(form, "checkInId");
  try {
    await bookingActor();
    await inventoryTransaction(async tx => {
      await lockCheckInAndRoom(tx, checkInId);
      const actor = await bookingActor(tx);
      const stay = await tx.checkIn.findUniqueOrThrow({
        where: { id: checkInId, status: { in: ["CHECKED_IN", "PENDING_PAYMENT"] } },
        select: {
          guests: { where: { bedNumber: null }, select: { id: true } },
          room: { select: { id: true, type: true, capacityAdults: true, capacityChildren: true,
            cleaningTasks: openTasks, checkIns: activeBeds } },
        },
      });
      if (stay.room.type !== "DORM" || !stay.guests.length) throw new StayActionError("No missing beds");
      const beds = stay.guests.map(g => Number(form.get("bed-" + g.id)));
      validateBeds(bedInventory(stay.room).vacant, beds);
      for (const [i, entry] of stay.guests.entries()) {
        await tx.checkInGuest.update({ where: { id: entry.id, bedNumber: null }, data: { bedNumber: beds[i] } });
      }
      await tx.room.update({ where: { id: stay.room.id }, data: { updatedAt: new Date() } });
      await logEvent(tx, actor, "BEDS_CONFIRMED", checkInId, beds.join(", "));
    });
  } catch {
    return "Could not confirm beds. Refresh and choose a vacant bed for each guest.";
  }
  revalidateStayPaths(checkInId);
  return "";
}
