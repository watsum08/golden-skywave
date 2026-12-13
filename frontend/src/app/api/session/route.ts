import { prisma } from "@/lib/prisma";
import { staffSession } from "@/lib/staff";
import { idleMs } from "@/lib/staff-roles";

export async function POST(request: Request) {
  if (request.headers.get("x-pms-activity") !== "1") return new Response(null, { status: 403 });
  const session = await staffSession();
  if (!session) return new Response(null, { status: 401 });
  const now = Date.now();
  const updated = await prisma.staffSession.updateMany({
    where: { tokenHash: session.tokenHash, expiresAt: { gt: new Date(now) }, lastActive: { gt: new Date(now - idleMs) } },
    data: { lastActive: new Date(now) },
  });
  return new Response(null, { status: updated.count ? 204 : 401 });
}
