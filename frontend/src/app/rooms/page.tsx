import Link from "next/link";
import {
  CheckInStatus,
  RoomStatus,
  RoomType,
} from "@prisma/client";

import { prisma } from "@/lib/prisma";
import { PageContainer } from "@/components/layout/PageContainer";
import { Button } from "@/components/ui/button";

const OCCUPYING_STATUSES: CheckInStatus[] = [
  CheckInStatus.PENDING_PAYMENT,
  CheckInStatus.CHECKED_IN,
];

function getDisplayedStatus({
  storedStatus,
  roomType,
  occupiedGuests,
  totalCapacity,
}: {
  storedStatus: RoomStatus;
  roomType: RoomType;
  occupiedGuests: number;
  totalCapacity: number;
}): RoomStatus {
  if (
    storedStatus === RoomStatus.CLEANING ||
    storedStatus === RoomStatus.MAINTENANCE ||
    storedStatus === RoomStatus.OUT_OF_ORDER
  ) {
    return storedStatus;
  }

  if (roomType === RoomType.DORM) {
    if (occupiedGuests <= 0) {
      return RoomStatus.AVAILABLE;
    }

    if (occupiedGuests >= totalCapacity) {
      return RoomStatus.FULL;
    }

    return RoomStatus.OCCUPIED;
  }

  return occupiedGuests > 0
    ? RoomStatus.OCCUPIED
    : RoomStatus.AVAILABLE;
}

export default async function RoomsPage() {
  const rooms = await prisma.room.findMany({
    orderBy: {
      roomNumber: "asc",
    },
  });

  const occupancyRows =
    rooms.length > 0
      ? await prisma.checkIn.groupBy({
          by: ["roomId"],
          where: {
            roomId: {
              in: rooms.map((room) => room.id),
            },
            status: {
              in: OCCUPYING_STATUSES,
            },
          },
          _sum: {
            totalGuests: true,
          },
        })
      : [];

  const occupiedByRoomId = new Map(
    occupancyRows.map((row) => [
      row.roomId,
      row._sum.totalGuests ?? 0,
    ]),
  );

  return (
    <PageContainer>
      <div className="space-y-6">
        <div>
          <h1 className="text-3xl font-bold">
            Rooms
          </h1>

          <p className="text-muted-foreground">
            Manage private-room availability and
            dorm-bed occupancy.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {rooms.map((room) => {
            const totalCapacity =
              room.capacityAdults +
              room.capacityChildren;

            const occupiedGuests =
              occupiedByRoomId.get(room.id) ?? 0;

            const remainingCapacity = Math.max(
              totalCapacity - occupiedGuests,
              0,
            );

            const displayedStatus =
              getDisplayedStatus({
                storedStatus: room.status,
                roomType: room.type,
                occupiedGuests,
                totalCapacity,
              });

            const canCheckIn =
              room.type === RoomType.DORM
                ? (displayedStatus ===
                    RoomStatus.AVAILABLE ||
                    displayedStatus ===
                      RoomStatus.OCCUPIED) &&
                  remainingCapacity > 0
                : displayedStatus ===
                  RoomStatus.AVAILABLE;

            return (
              <div
                key={room.id}
                className="rounded-xl border bg-card p-5 shadow-sm"
              >
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h2 className="text-xl font-semibold">
                      Room {room.roomNumber}
                    </h2>

                    <p className="text-sm text-muted-foreground">
                      {room.type}
                    </p>
                  </div>

                  <span className="rounded-full border px-3 py-1 text-xs">
                    {displayedStatus}
                  </span>
                </div>

                <div className="mt-4 space-y-1">
                  <p className="text-lg font-semibold">
                    ₱
                    {room.baseRatePerNight.toString()}{" "}
                    / night
                    {room.type === RoomType.DORM
                      ? " per bed"
                      : ""}
                  </p>

                  {room.type === RoomType.DORM ? (
                    <>
                      <p className="text-sm">
                        {occupiedGuests} /{" "}
                        {totalCapacity} beds occupied
                      </p>

                      <p className="text-sm text-muted-foreground">
                        {remainingCapacity} bed
                        {remainingCapacity === 1
                          ? ""
                          : "s"}{" "}
                        remaining
                      </p>
                    </>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      Maximum {totalCapacity} guest
                      {totalCapacity === 1 ? "" : "s"}
                    </p>
                  )}
                </div>

                <div className="mt-5">
                  {canCheckIn ? (
                    <Button
                      asChild
                      className="w-full"
                    >
                      <Link
                        href={`/check-ins/new?roomId=${room.id}`}
                      >
                        Check in
                      </Link>
                    </Button>
                  ) : (
                    <Button
                      disabled
                      className="w-full"
                    >
                      {displayedStatus ===
                      RoomStatus.FULL
                        ? "Dorm full"
                        : "Not available"}
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </PageContainer>
  );
}
