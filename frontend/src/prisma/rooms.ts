import type { Prisma } from "@prisma/client";

const groups = [
  { name: "Single room", type: "STANDARD", capacity: 1, rate: 1500, numbers: [210, 305, 405] },
  { name: "Double room", type: "STANDARD", capacity: 2, rate: 1500, numbers: [
    201, 202, 203, 204, 206, 207, 208, 209,
    301, 304, 306, 309,
    401, 404, 406, 409,
  ] },
  { name: "Triple room", type: "STANDARD", capacity: 3, rate: 1500, numbers: [205, 310, 410] },
  { name: "Mixed Dorm", type: "DORM", capacity: 9, rate: 350, numbers: [302, 307, 407] },
  { name: "Female Dorm", type: "DORM", capacity: 9, rate: 350, numbers: [303, 402] },
  { name: "Male Dorm", type: "DORM", capacity: 9, rate: 350, numbers: [308] },
  { name: "Budega", type: "OTHER", capacity: 0, rate: 0, numbers: [403, 408] },
] as const;

// The PMS adds both capacity fields. Each limit covers all guests, including children.
export const hotelRooms = groups.flatMap(({ name, type, capacity, rate, numbers }) =>
  numbers.map((number) => ({
    roomNumber: String(number),
    floor: Math.floor(number / 100),
    name,
    type,
    status: capacity === 0 ? "OUT_OF_ORDER" : "AVAILABLE",
    capacityAdults: capacity,
    capacityChildren: 0,
    baseRatePerNight: rate,
  } satisfies Prisma.RoomCreateManyInput))
);
