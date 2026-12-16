import { photoActor, unavailable } from "@/lib/id-view";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { uploadIdFront } from "@/lib/id-photo-pair";
import { idUploadPage } from "@/lib/id-upload-page";

const headers = { "Cache-Control": "private, no-store" };

// Reception already polls this route. Submitting here avoids compiling a
// separate route for the first time in the middle of a phone upload in dev.
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  return uploadIdFront(request, (await params).token);
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const url = new URL(request.url);
  const { token } = await params;
  // Next can pass the original public URL or the rewritten URL to this handler.
  if (url.pathname.startsWith("/id-upload/") || url.searchParams.get("view") === "upload")
    return idUploadPage(token, url.searchParams);

  const actor = await photoActor();
  if (!actor) return unavailable();

  const session = await prisma.idUploadSession.findUnique({
    where: { token, ownerId: actor.id },
  });

  if (!session) {
    return NextResponse.json(
      { code: "UPLOAD_MISSING", error: "Upload session not found." },
      { status: 404, headers },
    );
  }

  if (session.expiresAt <= new Date()) {
    return NextResponse.json(
      { code: "UPLOAD_EXPIRED", error: "Upload session expired." },
      { status: 410, headers },
    );
  }

  return NextResponse.json({
    front: session.idFrontFileKey ? session.updatedAt.getTime().toString() : "",
  }, { headers });
}
