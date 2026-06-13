import { PutObjectCommand } from "@aws-sdk/client-s3";
import { NextResponse } from "next/server";
import { r2, R2_BUCKET_NAME } from "@/lib/r2";
import { prisma } from "@/lib/prisma";

const MAX_FILE_SIZE = 8 * 1024 * 1024;

export async function POST(request: Request) {
  const formData = await request.formData();

  const file = formData.get("file");
  const token = formData.get("token");
  const side = formData.get("side");

  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No file provided." }, { status: 400 });
  }

  if (typeof token !== "string" || !token) {
    return NextResponse.json({ error: "Missing token." }, { status: 400 });
  }

  if (side !== "front" && side !== "back") {
    return NextResponse.json({ error: "Invalid ID side." }, { status: 400 });
  }

  if (!file.type.startsWith("image/")) {
    return NextResponse.json(
      { error: "Only image uploads are allowed." },
      { status: 400 },
    );
  }

  if (file.size > MAX_FILE_SIZE) {
    return NextResponse.json(
      { error: "Image is too large. Max size is 4MB." },
      { status: 400 },
    );
  }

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

  const fileExtension = file.name.split(".").pop() || "jpg";
  const fileKey = `guest-ids/sessions/${token}/${side}-${crypto.randomUUID()}.${fileExtension}`;

  const arrayBuffer = await file.arrayBuffer();

  await r2.send(
    new PutObjectCommand({
      Bucket: R2_BUCKET_NAME,
      Key: fileKey,
      Body: Buffer.from(arrayBuffer),
      ContentType: file.type,
    }),
  );

  await prisma.idUploadSession.update({
    where: { token },
    data:
      side === "front"
        ? { idFrontFileKey: fileKey }
        : { idBackFileKey: fileKey },
  });

  return NextResponse.json({
    fileKey,
  });
}
