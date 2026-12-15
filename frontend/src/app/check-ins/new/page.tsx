import { RoomStatus, RoomType } from "@prisma/client";

import { NewCheckInForm } from "@/components/check-ins/new-check-in-form";
import { PageContainer } from "@/components/layout/PageContainer";
import { redirect, notFound } from "next/navigation";
import { requireBookingPage } from "@/lib/reservations/access";
import { iso, today } from "@/lib/reservations/calendar";
import { prisma } from "@/lib/prisma";
import { activeBeds, bedInventory, openTasks } from "@/lib/housekeeping";
import { guestRooms } from "@/lib/rooms";

export type AvailableRoom = {
  id: string;
  roomNumber: string;
  name: string | null;
  type: RoomType;
  floor: number | null;
  baseRatePerNight: string;
  status: RoomStatus;
  totalCapacity: number;
  occupiedGuests: number;
  remainingCapacity: number;
  beds: number[];
};

export default async function NewCheckInPage({
  searchParams,
}: {
  searchParams: Promise<{
    roomId?: string;
    guestId?: string;
    reservationId?: string;
  }>;
}) {
  const { roomId, reservationId, guestId } = await searchParams;
  const day = iso(today());
  await requireBookingPage();
  const suggestedGuest = guestId && !reservationId ? await prisma.guest.findUnique({
    where: { id: guestId },
    select: { id: true, firstName: true, lastName: true, primaryIdType: true },
  }) : null;
  if (guestId && !suggestedGuest) notFound();
  const booking = reservationId ? await prisma.reservation.findUnique({
    where: { id: reservationId },
    include: { attempts: { where: { status: { not: "CANCELLED" } }, select: { id: true, status: true } } },
  }) : null;
  if (reservationId && !booking) notFound();
  if (booking) {
    const stay = booking.attempts[0];
    if (stay) redirect("/check-ins/" + stay.id + (stay.status === "PENDING_PAYMENT" ? "/payment" : ""));
    if (booking.status !== "CONFIRMED" || iso(booking.arrival) !== day)
      redirect("/reservations/" + booking.id);
  }

  const rooms = await prisma.room.findMany({
    where: {
      id: booking?.roomId,
      ...guestRooms,
      status: {
        in: [RoomStatus.AVAILABLE, RoomStatus.OCCUPIED],
      },
    },
    include: { cleaningTasks: openTasks, checkIns: activeBeds },
    orderBy: {
      roomNumber: "asc",
    },
  });

  const availableRooms: AvailableRoom[] = rooms.flatMap((room) => {
    const totalCapacity = room.capacityAdults + room.capacityChildren;

    const occupiedGuests = room.checkIns.reduce((n, stay) => n + stay.totalGuests, 0);
    const beds = room.type === RoomType.DORM ? bedInventory(room).ready : [];
    const remainingCapacity = beds.length;

    if (room.type === RoomType.DORM) {
      if (remainingCapacity < 1) {
        return [];
      }
    } else if (room.status !== RoomStatus.AVAILABLE || occupiedGuests > 0 || room.cleaningTasks.length) {
      return [];
    }

    return [
      {
        id: room.id,
        roomNumber: room.roomNumber,
        name: room.name,
        type: room.type,
        floor: room.floor,
        baseRatePerNight: (booking?.nightlyRate ?? room.baseRatePerNight).toFixed(2),
        status: room.status,
        totalCapacity,
        occupiedGuests, beds,
        remainingCapacity:
          room.type === RoomType.DORM ? remainingCapacity : totalCapacity,
      },
    ];
  });

  if (booking && (!availableRooms.length || availableRooms[0].remainingCapacity < booking.guestCount))
    redirect("/reservations/" + booking.id);

  return (
    <PageContainer>
      <NewCheckInForm
        key={booking ? booking.id + "-" + booking.version : suggestedGuest?.id ?? "walk-in"}
        suggestedGuest={suggestedGuest}
        availableRooms={availableRooms} initialRoomId={booking?.roomId ?? roomId}
        today={day}
        canMatchGuests
        booking={booking ? {
          id: booking.id, version: booking.version, code: booking.confirmationCode,
          departure: iso(booking.departure), guestCount: booking.guestCount,
          firstName: booking.leadFirstName, lastName: booking.leadLastName,
          nationality: booking.leadNationality ?? "",
          phone: booking.phone ?? "", email: booking.email ?? "",
        } : undefined}
      />
    </PageContainer>
  );
}
