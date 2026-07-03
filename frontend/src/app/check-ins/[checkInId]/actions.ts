"use server";

import {
  CheckInStatus,
  PaymentStatus,
  Prisma,
  RoomStatus,
  RoomType,
} from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { prisma } from "@/lib/prisma";

class StayActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StayActionError";
  }
}

const OCCUPYING_STATUSES: CheckInStatus[] = [
  CheckInStatus.PENDING_PAYMENT,
  CheckInStatus.CHECKED_IN,
];

function getRequiredString(formData: FormData, fieldName: string): string {
  const value = formData.get(fieldName);

  if (typeof value !== "string" || !value.trim()) {
    throw new StayActionError(`${fieldName} is required.`);
  }

  return value.trim();
}

async function getDevelopmentUserId(): Promise<string> {
  const email = process.env.PMS_DEV_USER_EMAIL?.trim();

  if (!email) {
    throw new StayActionError("PMS_DEV_USER_EMAIL is missing from .env.local.");
  }

  const user = await prisma.user.findUnique({
    where: {
      email,
    },
    select: {
      id: true,
    },
  });

  if (!user) {
    throw new StayActionError(`No User exists with the email ${email}.`);
  }

  return user.id;
}

function getNextRoomStatus({
  roomType,
  occupiedGuests,
  totalCapacity,
}: {
  roomType: RoomType;
  occupiedGuests: number;
  totalCapacity: number;
}): RoomStatus {
  if (roomType === RoomType.DORM) {
    if (occupiedGuests <= 0) {
      return RoomStatus.AVAILABLE;
    }

    if (occupiedGuests >= totalCapacity) {
      return RoomStatus.FULL;
    }

    return RoomStatus.OCCUPIED;
  }

  return occupiedGuests > 0 ? RoomStatus.OCCUPIED : RoomStatus.AVAILABLE;
}

async function lockCheckInAndRoom(
  transaction: Prisma.TransactionClient,
  checkInId: string,
): Promise<{
  checkInId: string;
  roomId: string;
}> {
  const checkInRows = await transaction.$queryRaw<
    Array<{
      id: string;
      roomId: string;
    }>
  >`
      SELECT "id", "roomId"
      FROM "CheckIn"
      WHERE "id" = ${checkInId}
      FOR UPDATE
    `;

  const lockedCheckIn = checkInRows[0];

  if (!lockedCheckIn) {
    throw new StayActionError("The check-in was not found.");
  }

  const roomRows = await transaction.$queryRaw<
    Array<{
      id: string;
    }>
  >`
      SELECT "id"
      FROM "Room"
      WHERE "id" = ${lockedCheckIn.roomId}
      FOR UPDATE
    `;

  if (roomRows.length !== 1) {
    throw new StayActionError("The room was not found.");
  }

  return {
    checkInId: lockedCheckIn.id,
    roomId: lockedCheckIn.roomId,
  };
}

async function refreshRoomStatus(
  transaction: Prisma.TransactionClient,
  roomId: string,
): Promise<void> {
  const room = await transaction.room.findUnique({
    where: {
      id: roomId,
    },
    select: {
      id: true,
      type: true,
      capacityAdults: true,
      capacityChildren: true,
    },
  });

  if (!room) {
    throw new StayActionError("The room was not found.");
  }

  const occupancy = await transaction.checkIn.aggregate({
    where: {
      roomId,
      status: {
        in: OCCUPYING_STATUSES,
      },
    },
    _sum: {
      totalGuests: true,
    },
  });

  const occupiedGuests = occupancy._sum.totalGuests ?? 0;

  const totalCapacity = room.capacityAdults + room.capacityChildren;

  await transaction.room.update({
    where: {
      id: room.id,
    },
    data: {
      status: getNextRoomStatus({
        roomType: room.type,
        occupiedGuests,
        totalCapacity,
      }),
    },
  });
}

function revalidateStayPaths(checkInId: string): void {
  revalidatePath("/rooms");
  revalidatePath("/check-ins");
  revalidatePath(`/check-ins/${checkInId}`);
  revalidatePath(`/check-ins/${checkInId}/payment`);
}

export async function cancelPendingStayAction(
  formData: FormData,
): Promise<void> {
  const checkInId = getRequiredString(formData, "checkInId");

  try {
    const actorUserId = await getDevelopmentUserId();

    await prisma.$transaction(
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

        await refreshRoomStatus(transaction, checkIn.roomId);
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        maxWait: 5_000,
        timeout: 10_000,
      },
    );
  } catch (error: unknown) {
    console.error("Failed to cancel pending stay:", error);

    redirect(`/check-ins/${encodeURIComponent(checkInId)}?cancelError=1`);
  }

  revalidateStayPaths(checkInId);

  redirect(`/check-ins/${encodeURIComponent(checkInId)}`);
}

export async function checkOutStayAction(formData: FormData): Promise<void> {
  const checkInId = getRequiredString(formData, "checkInId");

  try {
    const actorUserId = await getDevelopmentUserId();

    await prisma.$transaction(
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

        if (checkIn.status !== CheckInStatus.CHECKED_IN) {
          throw new StayActionError(
            "Only an active checked-in stay can be checked out.",
          );
        }

        if (checkIn.payments.length < 1) {
          throw new StayActionError("This stay has no paid payment record.");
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

        await refreshRoomStatus(transaction, checkIn.roomId);
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        maxWait: 5_000,
        timeout: 10_000,
      },
    );
  } catch (error: unknown) {
    console.error("Failed to check out stay:", error);

    redirect(`/check-ins/${encodeURIComponent(checkInId)}?checkOutError=1`);
  }

  revalidateStayPaths(checkInId);

  redirect(`/check-ins/${encodeURIComponent(checkInId)}`);
}
