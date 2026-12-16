import { phonePhotoUploadPage } from "./phone-photo-upload-page";
import { prisma } from "./prisma";

const errorMessages = new Map([
  ["missing", "Select a photo of the front of the ID."],
  ["invalid", "Use a JPEG, PNG, WebP or HEIC photo."],
  ["too_large", "The photo must be 20 MB or smaller."],
  ["expired", "This QR session has expired. Ask reception for a new QR code."],
  ["upload", "The upload failed. Please try again."],
]);

export async function idUploadPage(token: string, query: URLSearchParams) {
  const row = await prisma.idUploadSession.findUnique({
    where: { token }, select: { expiresAt: true, idFrontFileKey: true },
  });
  return phonePhotoUploadPage({
    session: row && { expiresAt: row.expiresAt, received: !!row.idFrontFileKey },
    title: "Upload Guest ID",
    description: "Take a photo of the front of the ID, then send it to reception.",
    photoLabel: "Front of ID",
    success: "The ID photo was sent to reception.",
    action: "/api/id-upload-sessions/" + encodeURIComponent(token),
    error: errorMessages.get(query.get("error") ?? ""),
  });
}
