// src/app/api/r2-test/route.ts

import { PutObjectCommand } from "@aws-sdk/client-s3";
import { NextResponse } from "next/server";
import { r2, R2_BUCKET_NAME } from "@/lib/r2";

export async function GET() {
  const key = `tests/r2-test-${Date.now()}.txt`;

  await r2.send(
    new PutObjectCommand({
      Bucket: R2_BUCKET_NAME,
      Key: key,
      Body: "Hello from Golden Sky Wave PMS",
      ContentType: "text/plain",
    }),
  );

  return NextResponse.json({
    success: true,
    key,
  });
}