import { createHash, timingSafeEqual } from "node:crypto";
import { cleanIdPhotos } from "@/lib/id-photo-cleanup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const headers = { "Cache-Control": "no-store" };
const digest = (value: string) => createHash("sha256").update(value).digest();

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !timingSafeEqual(digest(request.headers.get("authorization") ?? ""), digest("Bearer " + secret)))
    return new Response(null, { status: 401, headers });

  try {
    const dryRun = new URL(request.url).searchParams.get("dryRun") === "1";
    const report = await cleanIdPhotos({ dryRun });
    return Response.json(report, { status: report.failedObjects ? 503 : 200, headers });
  } catch {
    // Storage and database exceptions can contain photo paths or QR tokens.
    console.error("ID photo cleanup did not complete.");
    return Response.json({ error: "ID photo cleanup did not complete." }, { status: 503, headers });
  }
}
