import { z } from "zod";
import { bookingActor } from "@/lib/reservations/access";
import { prisma } from "@/lib/prisma";
import { maxProofUploadBytes, normalizeGcashProof } from "@/lib/reception-document-image";
import { phonePhotoUploadPage } from "@/lib/phone-photo-upload-page";
import { logEvent } from "@/lib/staff";

const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
const errorMessages = new Map([
  ["missing", "Select a photo of the GCash transaction receipt."],
  ["invalid", "Use a clear JPEG, PNG, WebP or supported HEIC photo."],
  ["too_large", "The photo must be 12 MB or smaller."],
  ["expired", "This upload link is no longer available. Ask reception for a new QR code."],
  ["upload", "The upload failed. Please try again."],
]);
type Context = { params: Promise<{ token: string }> };
const response = (data: Record<string, unknown>, status = 200) => Response.json(data, { status, headers });
const unavailable = () => response({ error: "GCash proof is unavailable." }, 404);
const actor = () => bookingActor().catch(() => null);
const stayId = z.string().min(1).max(100);
const isPhonePage = (url: URL) => url.pathname.startsWith("/gcash-proof/") || url.searchParams.get("view") === "upload";

async function proofSession(token: string) {
  if (!z.uuid().safeParse(token).success) return null;
  return prisma.gcashPaymentProof.findUnique({
    where: { id: token },
    select: { id: true, checkInId: true, createdById: true, paymentId: true, expiresAt: true, uploadedAt: true },
  });
}

export async function GET(request: Request, { params }: Context) {
  const { token } = await params;
  const url = new URL(request.url);
  if (isPhonePage(url)) {
    const row = await proofSession(token);
    return phonePhotoUploadPage({
      session: row && { expiresAt: row.expiresAt, received: !!row.uploadedAt },
      title: "Upload GCash proof",
      description: "Take a clear photo of the GCash transaction receipt, then send it to reception.",
      photoLabel: "GCash transaction receipt",
      success: "The GCash proof was sent to reception.",
      action: "/gcash-proof/" + encodeURIComponent(token),
      error: errorMessages.get(url.searchParams.get("error") ?? ""),
    });
  }

  const staff = await actor();
  if (!staff) return response({ error: "Sign in to view GCash proof." }, 403);
  const row = await proofSession(token);
  if (!row || (!row.paymentId && (row.createdById !== staff || row.expiresAt <= new Date()))) return unavailable();
  if (url.searchParams.get("image") !== "1") return response({ uploaded: !!row.uploadedAt });
  const proof = await prisma.gcashPaymentProof.findUnique({ where: { id: row.id }, select: { image: true } });
  if (!proof?.image) return unavailable();
  if (row.paymentId) await logEvent(prisma, staff, "GCASH_PROOF_VIEWED", row.checkInId, "Payment " + row.paymentId);
  return new Response(new Uint8Array(proof.image), {
    headers: { ...headers, "Content-Type": "image/jpeg", "X-Content-Type-Options": "nosniff" },
  });
}

export async function POST(request: Request, { params }: Context) {
  const { token } = await params;
  if (token === "new") {
    const staff = request.headers.get("x-pms-upload") === "1" ? await actor() : null;
    if (!staff) return response({ error: "Sign in to start a GCash QR upload." }, 403);
    const body: unknown = await request.json().catch(() => null);
    const parsed = z.object({ checkInId: stayId }).safeParse(body);
    if (!parsed.success) return response({ error: "Open a stay before uploading proof." }, 400);
    const stay = await prisma.checkIn.findUnique({
      where: { id: parsed.data.checkInId, status: { in: ["PENDING_PAYMENT", "CHECKED_IN"] } },
      select: { id: true },
    });
    if (!stay) return unavailable();
    const now = new Date();
    await prisma.gcashPaymentProof.deleteMany({ where: { paymentId: null, expiresAt: { lte: now } } });
    const draft = await prisma.gcashPaymentProof.create({
      data: { createdById: staff, checkInId: stay.id, expiresAt: new Date(+now + 15 * 60_000) },
      select: { id: true },
    });
    return response(draft, 201);
  }

  if (!isPhonePage(new URL(request.url)) || request.headers.has("x-pms-upload"))
    return response({ error: "Scan the GCash proof QR code to upload a photo." }, 405);

  function result(error?: string) {
    const query = error ? "?error=" + error : "";
    return new Response(null, { status: 303, headers: {
      ...headers, Location: "/gcash-proof/" + encodeURIComponent(token) + query,
    } });
  }

  try {
    const row = await proofSession(token);
    if (!row || row.paymentId || row.uploadedAt || row.expiresAt <= new Date())
      return result("expired");
    if (Number(request.headers.get("content-length")) > maxProofUploadBytes + 64 * 1024)
      return result("too_large");
    const file = (await request.formData()).get("front");
    if (!(file instanceof File) || !file.size) return result("missing");
    if (file.size > maxProofUploadBytes) return result("too_large");
    const image = await normalizeGcashProof(file).catch(() => null);
    if (!image) return result("invalid");
    const now = new Date();
    const saved = await prisma.gcashPaymentProof.updateMany({
      where: { id: row.id, paymentId: null, uploadedAt: null, expiresAt: { gt: now },
        createdBy: { active: true, mustChangePassword: false, level: { in: ["ADMIN", "MANAGER", "RECEPTIONIST"] } },
        checkIn: { status: { in: ["PENDING_PAYMENT", "CHECKED_IN"] } },
      },
      data: { image, uploadedAt: now },
    });
    return saved.count === 1 ? result() : result("expired");
  } catch {
    console.error("GCash payment proof upload failed.");
    return result("upload");
  }
}
