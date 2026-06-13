import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;

  const session = await prisma.idUploadSession.findUnique({
    where: { token },
  });

  if (!session) {
    return NextResponse.json(
      { error: "Upload session not found." },
      { status: 404 },
    );
  }

  if (session.expiresAt < new Date()) {
    return NextResponse.json(
      { error: "Upload session expired." },
      { status: 410 },
    );
  }

  return NextResponse.json({
    idFrontFileKey: session.idFrontFileKey,
    idBackFileKey: session.idBackFileKey,
  });
}