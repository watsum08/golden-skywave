import dotenv from "dotenv";
import { AiosellError, readAiosellSandboxProperty, testAiosellSandboxPush } from "../lib/aiosell";

dotenv.config({ path: ".env.local", quiet: true });

try {
  const [action, date, roomCode, rateplanCode, available, rate, channel, ...rest] = process.argv.slice(2);
  if (!action || (action === "mapping" && !date)) {
    console.log(JSON.stringify(await readAiosellSandboxProperty(), null, 2));
  } else if (action === "status" && !date) {
    const { prisma } = await import("../lib/prisma");
    try {
      console.table(await prisma.aiosellSandboxReservation.findMany({
        select: { bookingId: true, channel: true, action: true, updatedAt: true }, orderBy: { updatedAt: "desc" }, take: 20,
      }));
    } finally {
      await prisma.$disconnect();
    }
  } else if (action === "push" && date && roomCode && rateplanCode && available && rate && channel && !rest.length) {
    const result = await testAiosellSandboxPush({ date, roomCode, rateplanCode,
      available: Number(available), rate: Number(rate), channel }, console.log);
    console.log({ readBack: result });
    if (!result.inventoryMatches || !result.rateMatches) {
      console.error("Sandbox read-back did not match yet. Check the Aiosell calendar before repeating the push.");
      process.exitCode = 1;
    }
  } else {
    console.error("Use yarn aiosell:sandbox mapping, yarn aiosell:sandbox status, or yarn aiosell:sandbox push <date> <room> <rate plan> <available> <rate> <channel>.");
    process.exitCode = 2;
  }
} catch (error) {
  console.error(error instanceof AiosellError ? error.message : "The sandbox test did not complete.");
  process.exitCode = 1;
}
