import { GetObjectCommand } from "@aws-sdk/client-s3";
import { NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";
import { r2, R2_BUCKET_NAME } from "@/lib/r2";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{
    token: string;
    side: string;
  }>;
};

function isR2NotFoundError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }

  const errorWithMetadata = error as Error & {
    $metadata?: {
      httpStatusCode?: number;
    };
  };

  return (
    error.name === "NoSuchKey" ||
    error.name === "NotFound" ||
    errorWithMetadata.$metadata?.httpStatusCode === 404
  );
}

export async function GET(
  _request: Request,
  { params }: RouteContext,
): Promise<Response> {
  const { token, side } = await params;

  if (side !== "front" && side !== "back") {
    return NextResponse.json(
      {
        error: 'Invalid image side. Expected "front" or "back".',
      },
      {
        status: 400,
      },
    );
  }

  const session = await prisma.idUploadSession.findUnique({
    where: {
      token,
    },
    select: {
      expiresAt: true,
      idFrontFileKey: true,
      idBackFileKey: true,
    },
  });

  if (!session) {
    return NextResponse.json(
      {
        error: "Upload session not found.",
      },
      {
        status: 404,
      },
    );
  }

  if (session.expiresAt < new Date()) {
    return NextResponse.json(
      {
        error: "Upload session expired.",
      },
      {
        status: 410,
      },
    );
  }

  const fileKey =
    side === "front" ? session.idFrontFileKey : session.idBackFileKey;

  if (!fileKey) {
    return NextResponse.json(
      {
        error: `${side === "front" ? "Front" : "Back"} image has not been uploaded.`,
      },
      {
        status: 404,
      },
    );
  }

  try {
    const object = await r2.send(
      new GetObjectCommand({
        Bucket: R2_BUCKET_NAME,
        Key: fileKey,
      }),
    );

    if (!object.Body) {
      return NextResponse.json(
        {
          error: "R2 returned an empty image body.",
        },
        {
          status: 502,
        },
      );
    }

    const byteArray = await object.Body.transformToByteArray();

    const imageBuffer = new Uint8Array(byteArray).buffer;

    const headers = new Headers();

    headers.set(
      "Content-Type",
      object.ContentType ?? "application/octet-stream",
    );
    headers.set("Content-Disposition", "inline");
    headers.set("Cache-Control", "private, no-store, max-age=0");
    headers.set("Pragma", "no-cache");
    headers.set("X-Content-Type-Options", "nosniff");

    if (object.ETag) {
      headers.set("ETag", object.ETag);
    }

    if (object.LastModified) {
      headers.set("Last-Modified", object.LastModified.toUTCString());
    }

    headers.set("Content-Length", byteArray.byteLength.toString());

    return new Response(imageBuffer, {
      status: 200,
      headers,
    });
  } catch (error: unknown) {
    if (isR2NotFoundError(error)) {
      return NextResponse.json(
        {
          error: "The uploaded image was not found in R2.",
          fileKey,
        },
        {
          status: 404,
        },
      );
    }

    console.error("Failed to retrieve ID image from R2:", {
      token,
      side,
      fileKey,
      error,
    });

    return NextResponse.json(
      {
        error: "Failed to retrieve the uploaded image.",
      },
      {
        status: 500,
      },
    );
  }
}
