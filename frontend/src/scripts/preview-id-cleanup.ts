import dotenv from "dotenv";

dotenv.config({ path: ".env.local", quiet: true });

const { prisma } = await import("../lib/prisma");
try {
  const { cleanIdPhotos } = await import("../lib/id-photo-cleanup");
  console.log(await cleanIdPhotos());
} catch {
  console.error("Could not preview ID photo cleanup. Check the database and ID storage configuration.");
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
