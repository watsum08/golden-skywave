import { randomBytes } from "node:crypto";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import sharp from "sharp";
import { z } from "zod";
import { prisma } from "./prisma";
import { documentFields, documentFor, documentProblem, matchesStayDocument, stayDocumentFields } from "./id-documents";
import { digest, logEvent, staffSession } from "./staff";
import { deskRoles, supervisors } from "./staff-roles";

type Actor = NonNullable<Awaited<ReturnType<typeof staffSession>>>;

export async function photoActor() {
  const actor = await staffSession();
  return actor && !actor.mustChangePassword && deskRoles.includes(actor.level) ? actor : null;
}

// The audit record doubles as a server-side grant. Never store the raw proof.
function grantId(actor: Actor, id: string, version: string, until: number, proof: string) {
  return digest(JSON.stringify([actor.tokenHash, id, version, until, proof]));
}

export async function checkInGrant(actor: Actor, id: string, version: string) {
  const until = Date.now() + 5 * 60000;
  const proof = randomBytes(32).toString("hex");
  await prisma.staffEvent.create({ data: {
    id: grantId(actor, id, version, until, proof),
    actorId: actor.id, action: "ID_PREVIEW_GRANTED", target: id, reason: "Returning guest selected",
  } });
  return { version, until, proof };
}

const context = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("selection"), version: z.iso.datetime(), until: z.number().int(),
    proof: z.string().regex(/^[a-f0-9]{64}$/) }),
  z.object({ kind: z.literal("stay"), stay: z.string().min(1).max(100) }),
  z.object({ kind: z.literal("review"), reason: z.enum(["Identity discrepancy", "Documented incident", "Guest request"]) }),
]);
const viewSchema = z.object({
  guest: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/),
  documentKind: z.enum(["primary", "senior"]).default("primary"),
  side: z.enum(["front", "back"]), context,
});

export async function findDocument(actor: Actor, input: z.infer<typeof viewSchema>) {
  const { guest, context, documentKind } = input;
  if (!deskRoles.includes(actor.level) || actor.mustChangePassword) return null;
  if (context.kind === "review" && !supervisors.includes(actor.level)) return null;
  if (context.kind === "selection") {
    if (context.until <= Date.now()) return null;
    const grant = await prisma.staffEvent.findUnique({
      where: {
        id: grantId(actor, guest, context.version, context.until, context.proof),
        actorId: actor.id, action: "ID_PREVIEW_GRANTED", target: guest,
      },
      select: { id: true },
    });
    if (!grant) return null;
  }
  const profile = await prisma.guest.findUnique({
    where: { id: guest, ...(context.kind === "selection" && { updatedAt: new Date(context.version) }) },
    select: documentFields,
  });
  if (!profile) return null;
  const doc = documentFor(profile, documentKind);
  if (documentProblem(doc)) return null;
  if (context.kind === "stay") {
    const stay = await prisma.checkInGuest.findFirst({
      where: {
        guestId: guest, checkInId: context.stay, checkIn: { status: "CHECKED_IN" },
      },
      select: stayDocumentFields,
    });
    if (!stay || !matchesStayDocument(stay, documentKind, doc)) return null;
  }
  return doc;
}

const headers = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
};

export function unavailable(status = 403) {
  return new Response(null, { status, headers });
}

// Rasterize the watermark before sending bytes. Do not expose R2 URLs, original metadata or unmarked images.
export async function markedPhoto(key: string, actor: Actor) {
  const { r2, R2_BUCKET_NAME } = await import("./r2");
  const file = await r2.send(new GetObjectCommand({ Bucket: R2_BUCKET_NAME, Key: key }));
  if (!file.Body || (file.ContentLength ?? 0) > 20 * 1024 * 1024) throw new Error("Invalid photo");
  const image = sharp(await file.Body.transformToByteArray(), { limitInputPixels: 48000000 });
  const { format } = await image.metadata();
  if (!["jpeg", "png", "webp", "heif"].includes(format ?? "")) throw new Error("Unsupported photo");
  const stamp = (actor.firstName + " " + actor.lastName).replace(/[<>&"']/g, "").slice(0, 35) +
    " · " + new Date().toISOString().slice(0, 19).replace("T", " ") + " UTC";
  const overlay = Buffer.from(`<svg width="540" height="160" xmlns="http://www.w3.org/2000/svg">
    <text x="15" y="135" transform="rotate(-12 15 135)" font-family="sans-serif" font-size="14"
      fill="white" stroke="black" stroke-width="0.6" opacity="0.65">${stamp}</text></svg>`);
  const output = await image.rotate().resize(1500, 1200, { fit: "contain", background: "#191f26" })
    .composite([{ input: overlay, tile: true }]).jpeg({ quality: 85 }).toBuffer();
  return new Response(new Uint8Array(output), { headers: { ...headers, "Content-Type": "image/jpeg" } });
}

export async function viewId(request: Request) {
  const actor = await staffSession();
  const parsed = request.headers.get("x-pms-view") === "1" &&
    viewSchema.safeParse(await request.json().catch(() => null));
  if (!actor || !parsed || !parsed.success) {
    await logEvent(prisma, actor?.id ?? null, "ID_DENIED");
    return unavailable();
  }
  const input = parsed.data;
  const label = input.documentKind === "senior" ? "Senior Citizen ID" : "Primary ID";
  const reason = label + " · " + (input.context.kind === "selection" ? "Returning guest check-in" :
    input.context.kind === "stay" ? "In-house verification" : input.context.reason) + " · " + input.side;
  const log = (action: string) => logEvent(prisma, actor.id, action, input.guest, reason);
  try {
    const doc = await findDocument(actor, input);
    if (!doc) {
      await log("ID_DENIED");
      return unavailable();
    }
    const result = await markedPhoto(doc[input.side]!, actor);
    const current = await photoActor();
    const verified = current?.tokenHash === actor.tokenHash && await findDocument(current, input);
    if (!verified || verified.front !== doc.front || verified.back !== doc.back) {
      await log("ID_DENIED");
      return unavailable();
    }
    await log("ID_VIEWED");
    return result;
  } catch {
    await log("ID_UNAVAILABLE");
    return unavailable(503);
  }
}
