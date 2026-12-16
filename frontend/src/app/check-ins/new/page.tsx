import { NewCheckInForm } from "@/components/check-ins/new-check-in-form";
import { FindReservationForm } from "@/components/check-ins/find-reservation-form";
import { PageContainer } from "@/components/layout/PageContainer";
import { redirect, notFound } from "next/navigation";
import { requireBookingPage } from "@/lib/reservations/access";
import { iso, today } from "@/lib/reservations/calendar";
import { prisma } from "@/lib/prisma";
import { activeBeds, openTasks } from "@/lib/housekeeping";
import { arrivalsHoldingRoom, checkInRoomReadiness, reservedGuestCount, type CheckInRoom } from "@/lib/check-in-rooms";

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
  const businessDay = today();
  const day = iso(businessDay);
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
    where: { id: booking?.roomId },
    include: { cleaningTasks: openTasks, checkIns: activeBeds, reservations: arrivalsHoldingRoom(businessDay) },
    orderBy: {
      roomNumber: "asc",
    },
  });

  const checkInRooms: CheckInRoom[] = rooms.map(room => ({
    id: room.id,
    roomNumber: room.roomNumber,
    name: room.name,
    type: room.type,
    baseRatePerNight: (booking?.nightlyRate ?? room.baseRatePerNight).toFixed(2),
    ...checkInRoomReadiness(room, booking ? 0 : reservedGuestCount(room.reservations)),
  }));

  if (booking && (checkInRooms[0]?.remainingCapacity ?? 0) < booking.guestCount)
    redirect("/reservations/" + booking.id);

  return (
    <PageContainer>
      <header className="mb-6 grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_420px] lg:gap-6">
        <div>
          <h1 className="text-3xl font-bold">{booking ? "Check in " + booking.confirmationCode : "Check-in"}</h1>
          <p className="mt-1 text-muted-foreground">
            Register every guest, assign a room or dorm beds, then continue to payment.
          </p>
        </div>
        {!booking && <FindReservationForm />}
      </header>
      <NewCheckInForm
        key={booking ? booking.id + "-" + booking.version : suggestedGuest?.id ?? "walk-in"}
        suggestedGuest={suggestedGuest}
        rooms={checkInRooms} initialRoomId={booking?.roomId ?? roomId}
        today={day}
        canMatchGuests
        booking={booking ? {
          id: booking.id, version: booking.version,
          source: booking.source,
          departure: iso(booking.departure), guestCount: booking.guestCount,
          firstName: booking.leadFirstName, lastName: booking.leadLastName,
          nationality: booking.leadNationality ?? "",
          phone: booking.phone ?? "", email: booking.email ?? "",
        } : undefined}
      />
    </PageContainer>
  );
}
