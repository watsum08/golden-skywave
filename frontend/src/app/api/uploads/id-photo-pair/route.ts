import { PutObjectCommand } from "@aws-sdk/client-s3";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { r2, R2_BUCKET_NAME } from "@/lib/r2";

export const runtime = "nodejs";

const MAX_FILE_SIZE = 20 * 1024 * 1024;
const ALLOWED_TYPES = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
  ["image/heic", "heic"],
  ["image/heif", "heif"],
]);

function redirectToSession(request: Request, token: string, parameter: string): Response {
  const url = new URL(`/id-upload/${encodeURIComponent(token)}`, request.url);
  const [key, value] = parameter.split("=");
  url.searchParams.set(key, value);
  // 303 prevents the browser from re-posting photos on refresh.
  return NextResponse.redirect(url, 303);
}

export async function POST(request: Request): Promise<Response> {
  let token = "";

  try {
    const formData = await request.formData();
    const tokenValue = formData.get("token");
    if (typeof tokenValue !== "string" || !tokenValue) {
      return NextResponse.json({ error: "Missing upload session token." }, { status: 400 });
    }
    token = tokenValue;

    const front = formData.get("front");
    const back = formData.get("back");

    if (!(front instanceof File) || !(back instanceof File) || !front.size || !back.size) {
      return redirectToSession(request, token, "error=missing");
    }

    const frontType = front.type.toLowerCase();
    const backType = back.type.toLowerCase();
    if (!ALLOWED_TYPES.has(frontType) || !ALLOWED_TYPES.has(backType)) {
      return redirectToSession(request, token, "error=invalid");
    }

    if (front.size > MAX_FILE_SIZE || back.size > MAX_FILE_SIZE) {
      return redirectToSession(request, token, "error=too_large");
    }

    const session = await prisma.idUploadSession.findUnique({
      where: { token },
      select: { expiresAt: true },
    });
    if (!session || session.expiresAt.getTime() <= Date.now()) {
      return redirectToSession(request, token, "error=expired");
    }

    // Use the existing R2 bucket and the same key convention as the current upload API.
    const frontKey = `guest-ids/sessions/${token}/front-${crypto.randomUUID()}.${ALLOWED_TYPES.get(frontType)}`;
    const backKey = `guest-ids/sessions/${token}/back-${crypto.randomUUID()}.${ALLOWED_TYPES.get(backType)}`;

    // Await each upload. Do not report success unless both reach R2.
    await r2.send(new PutObjectCommand({
      Bucket: R2_BUCKET_NAME,
      Key: frontKey,
      Body: Buffer.from(await front.arrayBuffer()),
      ContentType: frontType,
    }));
    await r2.send(new PutObjectCommand({
      Bucket: R2_BUCKET_NAME,
      Key: backKey,
      Body: Buffer.from(await back.arrayBuffer()),
      ContentType: backType,
    }));

    // The receptionist's existing GET polling route reads these exact columns.
    const updated = await prisma.idUploadSession.updateMany({
      where: { token, expiresAt: { gt: new Date() } },
      data: { idFrontFileKey: frontKey, idBackFileKey: backKey },
    });
    if (updated.count !== 1) {
      return redirectToSession(request, token, "error=expired");
    }

    return redirectToSession(request, token, "uploaded=1");
  } catch (error) {
    console.error("Native ID photo pair upload failed:", error);
    if (token) return redirectToSession(request, token, "error=upload");
    return NextResponse.json({ error: "Could not process ID upload." }, { status: 500 });
  }
}
