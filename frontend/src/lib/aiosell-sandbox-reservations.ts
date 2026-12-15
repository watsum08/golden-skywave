import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { aiosellSandboxHotel } from "./aiosell";

const key = z.string().trim().min(1).max(160);
const date = z.iso.date();
const identity = z.object({
  hotelCode: key.transform(value => value.toLowerCase()),
  channel: key.transform(value => value.toLowerCase()),
  bookingId: key,
});

// Only reservation logistics are retained for the sandbox. Zod strips other fields,
// including guest details, payment card data and any free-text requests.
const snapshotFields = {
  cmBookingId: key.nullish(), bookedOn: key, checkin: date, checkout: date, segment: key, pah: z.boolean(),
  amount: z.object({ amountAfterTax: z.number(), amountBeforeTax: z.number(), tax: z.number(),
    currency: z.string().regex(/^[A-Z]{3}$/).nullish() }),
  rooms: z.array(z.object({
    roomCode: key, rateplanCode: key,
    occupancy: z.object({ adults: z.number().int().nonnegative(), children: z.number().int().nonnegative() }),
    prices: z.array(z.object({ date, sellRate: z.number() })).max(400),
  })).min(1).max(100),
};

export const aiosellSandboxReservation = z.discriminatedUnion("action", [
  identity.extend({ action: z.literal("book"), ...snapshotFields }),
  identity.extend({ action: z.literal("modify"), ...snapshotFields }),
  identity.extend({ action: z.literal("cancel") }),
]).refine(event => event.hotelCode === aiosellSandboxHotel && (event.action === "cancel" || event.checkout > event.checkin));

const digest = (value: Buffer) => createHash("sha256").update(value).digest();

export function authorizeAiosellSandbox(request: Request) {
  const username = process.env.AIOSELL_SANDBOX_WEBHOOK_USERNAME;
  const password = process.env.AIOSELL_SANDBOX_WEBHOOK_PASSWORD;
  if (!username || username.includes(":") || !password) return 404;
  const token = /^Basic ([A-Za-z0-9+/]+={0,2})$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token || !timingSafeEqual(digest(Buffer.from(token, "base64")), digest(Buffer.from(`${username}:${password}`)))) return 401;
  return 200;
}

export async function readSandboxReservation(request: Request) {
  const limit = 128 * 1024;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > limit) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const result = aiosellSandboxReservation.safeParse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    return result.success ? result.data : null;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}
