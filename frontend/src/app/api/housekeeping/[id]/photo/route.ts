import { prisma } from "@/lib/prisma";
import { staffSession } from "@/lib/staff";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const actor = await staffSession();
  if (!actor || actor.mustChangePassword) return new Response(null, { status: 403 });
  const { id } = await params;
  const issue = await prisma.maintenanceReport.findUnique({
    where: { id, resolvedAt: null }, select: { photo: true },
  });
  if (!issue?.photo) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(issue.photo), { headers: {
    "Cache-Control": "private, no-store", "Content-Type": "image/jpeg",
    "Cross-Origin-Resource-Policy": "same-origin", "X-Content-Type-Options": "nosniff",
  } });
}
