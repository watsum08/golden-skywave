// prisma/seed.ts

import { PrismaClient, RoomType } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

const adapter = new PrismaPg(pool);

const prisma = new PrismaClient({ adapter });

async function main() {
  await prisma.room.createMany({
    data: [
      {
        roomNumber: "301",
        type: RoomType.STANDARD,
        floor: 3,
        capacityAdults: 2,
        capacityChildren: 1,
        baseRatePerNight: 1500,
      },
      {
        roomNumber: "302",
        type: RoomType.DORM,
        floor: 3,
        capacityAdults: 10,
        capacityChildren: 0,
        baseRatePerNight: 350,
      },
    ],
    skipDuplicates: true,
  });
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });