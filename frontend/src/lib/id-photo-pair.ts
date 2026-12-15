import { prisma } from "@/lib/prisma";
import { r2, R2_BUCKET_NAME } from "@/lib/r2";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { NextResponse } from "next/server";

const MAX_FILE_SIZE = 20 * 1024 * 1024;
const ALLOWED_TYPES = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
  ["image/heic", "heic"],
  ["image/heif", "heif"],
]);

function redirectToSession(token: string, parameter: string): Response {
  const [key, value] = parameter.split("=");
  const query = new URLSearchParams({ [key]: value });
  return new Response(null, {
    status: 303,
    headers: { Location: `/id-upload/${encodeURIComponent(token)}?${query}` },
  });
}

// Never log the exception text. It may include an object key or a QR token.
function failureCode(error: unknown) {
  const err = error as { name?: string; code?: string; cause?: { code?: string } } | null;
  const code = err?.code ?? err?.cause?.code ?? err?.name;
  const known = ["TypeError", "AbortError", "TimeoutError", "AccessDenied", "InvalidAccessKeyId",
    "SignatureDoesNotMatch", "NoSuchBucket", "InvalidRequest", "BadDigest", "RequestTimeout",
    "ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN"];
  return code && (known.includes(code) || /^P\d{4}$/.test(code)) ? code : "Unknown";
}

export async function uploadIdFront(request: Request, sessionToken?: string): Promise<Response> {
  let token = "";
  let stage = "read photo";

  try {
    const formData = await request.formData();
    const tokenValue = sessionToken ?? formData.get("token");
    if (typeof tokenValue !== "string" || !tokenValue) {
      return NextResponse.json(
        { error: "Missing upload session token." },
        { status: 400 },
      );
    }
    token = tokenValue;

    const front = formData.get("front");
    if (!(front instanceof File) || !front.size) return redirectToSession(token, "error=missing");
    const frontType = front.type.toLowerCase();
    if (!ALLOWED_TYPES.has(frontType)) return redirectToSession(token, "error=invalid");
    if (front.size > MAX_FILE_SIZE) {
      return redirectToSession(token, "error=too_large");
    }

    stage = "check session";
    const session = await prisma.idUploadSession.findUnique({
      where: { token, owner: { active: true, level: { in: ["ADMIN", "MANAGER", "RECEPTIONIST"] } },
        idFrontFileKey: null },
      select: { expiresAt: true },
    });
    if (!session || session.expiresAt.getTime() <= Date.now()) {
      return redirectToSession(token, "error=expired");
    }

    // Use the existing R2 bucket and the same key convention as the current upload API.
    const frontKey = `guest-ids/sessions/${token}/front-${crypto.randomUUID()}.${ALLOWED_TYPES.get(frontType)}`;
    stage = "store front";
    await r2.send(
      new PutObjectCommand({
        Bucket: R2_BUCKET_NAME,
        Key: frontKey,
        Body: Buffer.from(await front.arrayBuffer()),
        ContentType: frontType,
      }),
    );

    // The receptionist's existing GET polling route reads these exact columns.
    stage = "save session";
    const updated = await prisma.idUploadSession.updateMany({
      where: { token, idFrontFileKey: null, expiresAt: { gt: new Date() } },
      data: { idFrontFileKey: frontKey },
    });
    if (updated.count !== 1) {
      return redirectToSession(token, "error=expired");
    }

    return redirectToSession(token, "uploaded=1");
  } catch (error) {
    console.error("ID photo upload failed", { stage, code: failureCode(error) });
    if (token) return redirectToSession(token, "error=upload");
    return NextResponse.json(
      { error: "Could not process ID upload." },
      { status: 500 },
    );
  }
}
