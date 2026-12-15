import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { authorizeAiosellSandbox, readSandboxReservation } from "@/lib/aiosell-sandbox-reservations";
import { inventoryTransaction } from "@/lib/reservations/inventory";

export const runtime = "nodejs";

const labels = {
  book: "Reservation Updated Successfully",
  modify: "Reservation Modified Successfully",
  cancel: "Reservation Cancelled Successfully",
};

function response(success: boolean, message: string, status = 200) {
  return Response.json({ success, message }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const authorized = authorizeAiosellSandbox(request);
  if (authorized !== 200) return response(false, authorized === 401 ? "Unauthorized" : "Sandbox webhook is unavailable", authorized);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json"))
    return response(false, "Expected application/json", 415);
  const event = await readSandboxReservation(request);
  if (!event) return response(false, "Invalid sandbox reservation payload", 400);

  const { action, hotelCode, channel, bookingId, ...snapshotFields } = event;
  const fingerprint = action === "cancel" ? null : createHash("sha256").update(JSON.stringify(snapshotFields)).digest("hex");
  const snapshot = action === "cancel" ? Prisma.DbNull : snapshotFields;
  const identity = { hotelCode, channel, bookingId };
  const where = { hotelCode_channel_bookingId: identity };

  try {
    await inventoryTransaction(async tx => {
      const row = await tx.aiosellSandboxReservation.findUnique({ where, select: { action: true, fingerprint: true } });
      if (row?.action === "cancel" || (action === "book" && row) ||
          (row?.action === action && row.fingerprint === fingerprint)) return;
      const state = { action, fingerprint, snapshot };
      await tx.aiosellSandboxReservation.upsert({ where, create: { ...identity, ...state }, update: state });
    }, true);
  } catch {
    console.error("Aiosell sandbox reservation could not be saved.");
    return response(false, "Sandbox reservation could not be saved", 503);
  }
  return response(true, labels[action]);
}
