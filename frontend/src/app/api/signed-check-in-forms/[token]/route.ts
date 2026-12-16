import type { CheckInStatus } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { phonePhotoUploadPage } from "@/lib/phone-photo-upload-page";
import { prisma } from "@/lib/prisma";
import { maxProofUploadBytes, normalizeSignedCheckInForm } from "@/lib/reception-document-image";
import { bookingActor } from "@/lib/reservations/access";
import { logEvent } from "@/lib/staff";
import { deskRoles } from "@/lib/staff-roles";

const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
const acceptedStatuses: CheckInStatus[] = ["CHECKED_IN", "CHECKED_OUT"];
const errors = new Map([
  ["missing", "Select a photo of the complete signed check-in form."],
  ["invalid", "Use a clear JPEG, PNG, WebP or supported HEIC photo."],
  ["too_large", "The photo must be 12 MB or smaller."],
  ["upload", "The upload failed. Please try again."],
]);
type Context = { params: Promise<{ token: string }> };
const json = (body: Record<string, unknown>, status = 200) => Response.json(body, { status, headers });
const unavailable = () => json({ error: "This form or upload link is unavailable." }, 404);
const isPhonePage = (url: URL) => url.pathname.startsWith("/signed-check-in-form/") || url.searchParams.get("view") === "upload";
const getActor = () => bookingActor().catch(() => null);

function uploadLink(token: string, error?: string) {
  return new Response(null, { status: 303, headers: {
    ...headers,
    Location: "/signed-check-in-form/" + encodeURIComponent(token) + (error ? "?error=" + error : ""),
  } });
}

async function formSession(token: string) {
  if (!z.uuid().safeParse(token).success) return null;
  return prisma.signedCheckInForm.findUnique({
    where: { id: token },
    select: { id: true, checkInId: true, createdById: true, expiresAt: true, uploadedAt: true },
  });
}

export async function GET(request: Request, { params }: Context) {
  const { token } = await params;
  const url = new URL(request.url);
  if (isPhonePage(url)) {
    const row = await formSession(token);
    return phonePhotoUploadPage({
      session: row && { expiresAt: row.expiresAt, received: !!row.uploadedAt },
      title: "Upload signed check-in form",
      description: "Photograph the whole signed page. Make sure the writing and signature are readable.",
      photoLabel: "Signed check-in form",
      success: "The signed form was saved to the stay.",
      action: "/signed-check-in-form/" + encodeURIComponent(token),
      error: errors.get(url.searchParams.get("error") ?? ""),
    });
  }

  const staff = await getActor();
  if (!staff) return json({ error: "Sign in to view a signed check-in form." }, 403);
  const row = await formSession(token);
  if (!row || (!row.uploadedAt && (row.createdById !== staff || row.expiresAt <= new Date()))) return unavailable();
  if (url.searchParams.get("image") !== "1") return json({ uploaded: !!row.uploadedAt });
  const file = await prisma.signedCheckInForm.findUnique({ where: { id: row.id }, select: { image: true } });
  if (!file?.image) return unavailable();
  await logEvent(prisma, staff, "CHECK_IN_FORM_VIEWED", row.checkInId);
  return new Response(new Uint8Array(file.image), {
    headers: { ...headers, "Content-Type": "image/jpeg", "X-Content-Type-Options": "nosniff" },
  });
}

export async function POST(request: Request, { params }: Context) {
  const { token } = await params;
  if (token === "new") {
    const staff = request.headers.get("x-pms-upload") === "1" ? await getActor() : null;
    if (!staff) return json({ error: "Sign in to generate a form upload QR code." }, 403);
    const body: unknown = await request.json().catch(() => null);
    const parsed = z.object({ checkInId: z.string().min(1).max(100) }).safeParse(body);
    if (!parsed.success) return json({ error: "Open a stay before generating a QR code." }, 400);
    const checkInId = parsed.data.checkInId;
    const draft = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "CheckIn" WHERE id = ${checkInId} FOR UPDATE`;
      const stay = await tx.checkIn.findUnique({
        where: { id: checkInId, status: { in: acceptedStatuses } }, select: { id: true },
      });
      if (!stay) return null;
      await tx.signedCheckInForm.deleteMany({ where: { checkInId, uploadedAt: null } });
      return tx.signedCheckInForm.create({
        data: { checkInId, createdById: staff, expiresAt: new Date(Date.now() + 15 * 60_000) }, select: { id: true },
      });
    });
    return draft ? json(draft, 201) : json({ error: "Upload the form after check-in is complete." }, 409);
  }

  if (!isPhonePage(new URL(request.url)) || request.headers.has("x-pms-upload"))
    return json({ error: "Scan the signed check-in form QR code to upload the photo." }, 405);
  try {
    const row = await formSession(token);
    if (!row || row.uploadedAt || row.expiresAt <= new Date()) return uploadLink(token);
    if (Number(request.headers.get("content-length")) > maxProofUploadBytes + 64 * 1024)
      return uploadLink(token, "too_large");
    const photo = (await request.formData()).get("front");
    if (!(photo instanceof File) || !photo.size) return uploadLink(token, "missing");
    if (photo.size > maxProofUploadBytes) return uploadLink(token, "too_large");
    const image = await normalizeSignedCheckInForm(photo).catch(() => null);
    if (!image) return uploadLink(token, "invalid");
    const saved = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "CheckIn" WHERE id = ${row.checkInId} FOR UPDATE`;
      const now = new Date();
      const { count } = await tx.signedCheckInForm.updateMany({
        where: { id: row.id, uploadedAt: null, expiresAt: { gt: now },
          createdBy: { active: true, mustChangePassword: false, level: { in: [...deskRoles] } },
          checkIn: { status: { in: acceptedStatuses } },
        },
        data: { image, uploadedAt: now },
      });
      if (count !== 1) return false;
      await logEvent(tx, row.createdById, "CHECK_IN_FORM_UPLOADED", row.checkInId);
      return true;
    });
    if (!saved) return uploadLink(token, "upload");
    revalidatePath("/");
    revalidatePath("/check-ins/" + row.checkInId);
    return uploadLink(token);
  } catch {
    console.error("Signed check-in form upload failed.");
    return uploadLink(token, "upload");
  }
}
