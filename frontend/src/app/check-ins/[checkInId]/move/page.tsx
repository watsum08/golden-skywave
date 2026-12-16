import { notFound } from "next/navigation";
import Link from "@/components/layout/link";
import { PageContainer } from "@/components/layout/PageContainer";
import { Button } from "@/components/ui/button";
import { prisma } from "@/lib/prisma";
import { requireBookingPage } from "@/lib/reservations/access";
import { BookingError } from "@/lib/reservations/calendar";
import { confirmedMoveBeds, moveDestinations, moveStaySelect, moveWindow, readyMoveBeds } from "@/lib/stay-moves";
import { MoveForm } from "./move-form";

export default async function MoveStayPage({ params }: { params: Promise<{ checkInId: string }> }) {
  await requireBookingPage();
  const { checkInId } = await params;
  const stay = await prisma.checkIn.findUnique({
    where: { id: checkInId },
    select: {
      ...moveStaySelect,
      guests: { orderBy: [{ isPrimaryGuest: "desc" }, { id: "asc" }], select: {
        ...moveStaySelect.guests.select, guest: { select: { firstName: true, lastName: true } },
      } },
    },
  });
  if (!stay) notFound();

  const rooms = [];
  let unavailable = "";
  try {
    moveWindow(stay);
    confirmedMoveBeds(stay);
    const sameRoomBeds = readyMoveBeds(stay.room);
    if (sameRoomBeds.length) rooms.push({
      id: stay.roomId, label: "Change bed in room " + stay.room.roomNumber, beds: sameRoomBeds,
    });
    for (const room of await moveDestinations(prisma, stay)) {
      rooms.push({
        id: room.id, label: "Move to room " + room.roomNumber + (room.name ? " · " + room.name : ""),
        beds: readyMoveBeds(room),
      });
    }
  } catch (error) {
    if (!(error instanceof BookingError)) throw error;
    unavailable = error.message;
  }

  return <PageContainer>
    <div className="max-w-xl space-y-4">
      <Button asChild variant="outline"><Link href={"/check-ins/" + checkInId}>Back to stay</Link></Button>
      <h1 className="text-3xl font-bold">Move room or bed</h1>
      <p className="text-muted-foreground">Current room {stay.room.roomNumber}. The vacated room or beds will be sent to housekeeping. The bill stays the same.</p>
      {unavailable || !rooms.length
        ? <p className="rounded-xl border bg-card p-5">{unavailable || "No ready same-rate destination is available for the rest of this stay."}</p>
        : <MoveForm id={checkInId} version={stay.updatedAt.toISOString()} currentRoomId={stay.roomId} rooms={rooms}
          guests={stay.guests.map(({ id, bedNumber, guest }) => ({
            id, bed: bedNumber, label: guest.firstName + " " + guest.lastName,
          }))} />}
    </div>
  </PageContainer>;
}
