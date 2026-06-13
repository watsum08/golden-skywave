import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function POST() {
  const token = crypto.randomUUID();

  const session = await prisma.idUploadSession.create({
    data: {
      token,
      expiresAt: new Date(Date.now() + 15 * 60 * 1000),
    },
  });

  return NextResponse.json({
    token: session.token,
  });
}