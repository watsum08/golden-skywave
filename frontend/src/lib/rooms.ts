import type { Prisma } from "@prisma/client";

// Storage spaces stay visible on the floor inventory but never count as lodging.
export const guestRooms = {
  OR: [{ capacityAdults: { gt: 0 } }, { capacityChildren: { gt: 0 } }],
} satisfies Prisma.RoomWhereInput;
