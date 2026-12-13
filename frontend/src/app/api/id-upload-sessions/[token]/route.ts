import { photoActor, unavailable } from "@/lib/id-view";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { uploadPhotoPair } from "@/lib/id-photo-pair";

const headers = { "Cache-Control": "private, no-store" };

// Reception already polls this route. Submitting here avoids compiling a
// separate route for the first time in the middle of a phone upload in dev.
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  return uploadPhotoPair(request, (await params).token);
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const actor = await photoActor();
  if (!actor) return unavailable();
  const { token } = await params;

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
    back: session.idBackFileKey ? session.updatedAt.getTime().toString() : "",
  }, { headers });
}
