import { photoActor, unavailable } from "@/lib/id-view";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function POST(request: Request) {
  const actor = await photoActor();
  if (!actor || request.headers.get("x-pms-upload") !== "1") return unavailable();
  const token = crypto.randomUUID();

  const session = await prisma.idUploadSession.create({
    data: {
      ownerId: actor.id,
      token,
      expiresAt: new Date(Date.now() + 15 * 60 * 1000),
    },
  });

  return NextResponse.json({
    token: session.token,
    remainingMs: Math.max(0, session.expiresAt.getTime() - Date.now()),
  }, { headers: { "Cache-Control": "private, no-store" } });
}
