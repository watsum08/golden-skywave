import { config } from "dotenv";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { hashPassword } from "../lib/password";
import { z } from "zod";

config({ path: ".env.local", quiet: true });
async function setup() {
  if (!process.stdin.isTTY || !process.stdout.isTTY || !process.env.DATABASE_URL)
    throw new Error("Run yarn staff:setup in a local terminal with DATABASE_URL configured.");
  const { prisma } = await import("../lib/prisma");
  const url = new URL(process.env.DATABASE_URL);
  console.log("First administrator for", url.hostname, url.pathname);
  let hidden = false;
  const output = new Writable({ write(chunk, _, done) {
    if (!hidden) process.stdout.write(chunk);
    done();
  } });
  const prompt = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 });
  async function secret(label: string) {
    process.stdout.write(label);
    hidden = true;
    try { return await prompt.question(""); }
    finally { hidden = false; process.stdout.write("\n"); }
  }
  try {
    if (await prisma.user.count({ where: { level: "ADMIN", active: true } }))
      throw new Error("An administrator is already active. Use Staff to manage accounts.");
    const legacy = await prisma.user.findFirst({ where: { level: "ADMIN" }, select: { email: true } });
    const email = (await prompt.question("Admin email" + (legacy ? " [" + legacy.email + "]" : "") + " > ") ||
      legacy?.email || "").trim().toLowerCase();
    if (!z.email().safeParse(email).success) throw new Error("Invalid email.");
    const firstName = (await prompt.question("First name > ")).trim();
    const lastName = (await prompt.question("Last name > ")).trim();
    if (!firstName || !lastName) throw new Error("Enter your full name.");
    const password = await secret("New password (15–256 characters, hidden) > ");
    if (password !== await secret("Repeat password > ")) throw new Error("Passwords do not match.");
    const data = { email, firstName, lastName, password: await hashPassword(password),
      level: "ADMIN" as const, active: true, mustChangePassword: false };
    await prisma.$transaction(async tx => {
      if (await tx.user.count({ where: { level: "ADMIN", active: true } })) throw new Error("Already set up.");
      const previous = await tx.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } } });
      if (previous && previous.level !== "ADMIN") throw new Error("This email belongs to another account.");
      const actor = previous ? await tx.user.update({ where: { id: previous.id }, data }) : await tx.user.create({ data });
      await tx.staffEvent.create({ data: { actorId: actor.id, action: "ADMIN_SETUP" } });
    }, { isolationLevel: "Serializable" });
    console.log("Administrator ready. Sign in at /login.");
  } finally {
    prompt.close();
    await prisma.$disconnect();
  }
}

setup().catch(error => {
  console.error(error.constructor === Error ? error.message : "Setup failed. Check the database and migration status.");
  process.exitCode = 1;
});
