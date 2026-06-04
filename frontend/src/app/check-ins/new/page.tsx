// src/app/check-ins/new/page.tsx

import { prisma } from "@/lib/prisma";
import { PageContainer } from "@/components/layout/PageContainer";
import { NewCheckInForm } from "@/components/check-ins/new-check-in-form";

export type AvailableRoom = {
  id: string;
  roomNumber: string;
  name: string | null;
  type: string;
  floor: number | null;
  capacityAdults: number;
  capacityChildren: number;
  baseRatePerNight: string;
  status: string;
};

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
      status: "AVAILABLE",
    },
    orderBy: {
      roomNumber: "asc",
    },
  });

  const availableRooms: AvailableRoom[] = rooms.map((room) => ({
    id: room.id,
    roomNumber: room.roomNumber,
    name: room.name,
    type: room.type,
    floor: room.floor,
    capacityAdults: room.capacityAdults,
    capacityChildren: room.capacityChildren,
    baseRatePerNight: room.baseRatePerNight.toString(),
    status: room.status,
  }));

  return (
    <PageContainer>
      <NewCheckInForm availableRooms={availableRooms} initialRoomId={roomId} />
    </PageContainer>
  );
}
