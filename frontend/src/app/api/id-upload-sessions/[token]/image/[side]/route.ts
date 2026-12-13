import { prisma } from "@/lib/prisma";
import { staffSession, logEvent } from "@/lib/staff";
import { deskRoles } from "@/lib/staff-roles";
import { unavailable, markedPhoto } from "@/lib/id-view";

export async function GET(request: Request, { params }: { params: Promise<{ token: string; side: string }> }) {
  const actor = await staffSession();
  const { token, side } = await params;
  if (request.headers.get("x-pms-view") !== "1" || !actor || actor.mustChangePassword || !deskRoles.includes(actor.level) || !["front", "back"].includes(side)) {
    await logEvent(prisma, actor?.id ?? null, "ID_UPLOAD_DENIED");
    return unavailable();
  }
  const upload = await prisma.idUploadSession.findUnique({
    where: { token, ownerId: actor.id, expiresAt: { gt: new Date() } },
  });
  const key = side === "front" ? upload?.idFrontFileKey : upload?.idBackFileKey;
  if (!upload || !key) {
    await logEvent(prisma, actor.id, "ID_UPLOAD_DENIED");
    return unavailable(404);
  }
  try {
    const result = await markedPhoto(key, actor);
    if ((await staffSession())?.tokenHash !== actor.tokenHash ||
        !await prisma.idUploadSession.findUnique({ where: { token, ownerId: actor.id, expiresAt: { gt: new Date() } }, select: { id: true } })) {
      await logEvent(prisma, actor.id, "ID_UPLOAD_DENIED");
      return unavailable();
    }
    await logEvent(prisma, actor.id, "ID_UPLOAD_PREVIEW", upload.id, side);
    return result;
  } catch {
    await logEvent(prisma, actor.id, "ID_UPLOAD_UNAVAILABLE", upload.id, side);
    return unavailable(503);
  }
}
