import {
  CheckInStatus,
  RoomStatus,
  RoomType,
} from "@prisma/client";

import { prisma } from "@/lib/prisma";
import { PageContainer } from "@/components/layout/PageContainer";
import { NewCheckInForm } from "@/components/check-ins/new-check-in-form";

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
};

const OCCUPYING_STATUSES: CheckInStatus[] = [
  CheckInStatus.PENDING_PAYMENT,
  CheckInStatus.CHECKED_IN,
];

export default async function NewCheckInPage({
  searchParams,
}: {
  searchParams: Promise<{
    roomId?: string;
  }>;
}) {
  const { roomId } = await searchParams;

  const rooms = await prisma.room.findMany({
    where: {
      status: {
        in: [
          RoomStatus.AVAILABLE,
          RoomStatus.OCCUPIED,
        ],
      },
    },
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

  const availableRooms: AvailableRoom[] =
    rooms.flatMap((room) => {
      const totalCapacity =
        room.capacityAdults +
        room.capacityChildren;

      const occupiedGuests =
        occupiedByRoomId.get(room.id) ?? 0;

      const remainingCapacity = Math.max(
        totalCapacity - occupiedGuests,
        0,
      );

      if (room.type === RoomType.DORM) {
        if (remainingCapacity < 1) {
          return [];
        }
      } else if (
        room.status !== RoomStatus.AVAILABLE ||
        occupiedGuests > 0
      ) {
        return [];
      }

      return [
        {
          id: room.id,
          roomNumber: room.roomNumber,
          name: room.name,
          type: room.type,
          floor: room.floor,
          baseRatePerNight:
            room.baseRatePerNight.toString(),
          status: room.status,
          totalCapacity,
          occupiedGuests,
          remainingCapacity:
            room.type === RoomType.DORM
              ? remainingCapacity
              : totalCapacity,
        },
      ];
    });

  return (
    <PageContainer>
      <NewCheckInForm
        availableRooms={availableRooms}
        initialRoomId={roomId}
      />
    </PageContainer>
  );
}
