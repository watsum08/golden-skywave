import { requireStaff } from "@/lib/staff";
import { notesPath, noteTargets, type NoteTarget } from "@/lib/note-targets";
import { supervisors } from "@/lib/staff-roles";
import { prisma } from "@/lib/prisma";
import { PageContainer } from "@/components/layout/PageContainer";
import Link from "@/components/layout/link";
import { Eye } from "lucide-react";

export default async function Activity({ searchParams }: { searchParams: Promise<{ view?: string; page?: string }> }) {
  await requireStaff(supervisors);
  const params = await searchParams;
  const view = params.view === "ids" || params.view === "maintenance" || params.view === "note-removals" ? params.view : "all";
  const page = Math.max(1, Math.min(100000, Number.parseInt(params.page || "1", 10) || 1));
  const events = await prisma.staffEvent.findMany({
    where: view === "ids" ? { action: { startsWith: "ID_" } } : view === "maintenance" ? {
      action: { in: ["HOUSEKEEPING_REPORT", "HOUSEKEEPING_BLOCK", "HOUSEKEEPING_RESOLVE"] },
    } : view === "note-removals" ? {
      action: { in: [noteTargets.guest.removalEvent, noteTargets.room.removalEvent] },
    } : {},
    orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 51, skip: 50 * (page - 1),
    include: { actor: { select: { firstName: true, lastName: true } } },
  });
  const targets = (prefix: string) => events.flatMap(e => e.action.startsWith(prefix) && e.target ? [e.target] : []);
  const select = { id: true, firstName: true, lastName: true } as const;
  const [guests, employees] = await Promise.all([
    prisma.guest.findMany({ where: { id: { in: targets("ID_") } }, select }),
    prisma.user.findMany({ where: { id: { in: targets("STAFF_") } }, select }),
  ]);
  const date = new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeStyle: "medium", timeZone: "Asia/Manila" });
  const href = "/activity?view=" + view + "&page=";
  return <PageContainer>
    <h1 className="text-3xl font-semibold">Activity log</h1>
    <div className="my-5 flex flex-wrap gap-4 text-sm">
      <Link href="/activity" className={view === "all" ? "text-primary underline" : ""}>All activity</Link>
      <Link href="/activity?view=ids" className={view === "ids" ? "text-primary underline" : ""}>ID access</Link>
      <Link href="/activity?view=maintenance" className={view === "maintenance" ? "text-primary underline" : ""}>Maintenance</Link>
      <Link href="/activity?view=note-removals" className={view === "note-removals" ? "text-primary underline" : ""}>Note removals</Link>
    </div>
    <div className="overflow-x-auto rounded-xl border bg-card">
      <table className="w-full text-left text-sm [&_th]:p-4 [&_td]:p-4">
        <thead className="bg-muted"><tr><th>Cebu time</th><th>Employee</th><th>Action</th><th>Record</th><th>Reason</th></tr></thead>
        <tbody>{events.slice(0, 50).map(e => {
          const person = (e.action.startsWith("STAFF_") ? employees : guests).find(p => p.id === e.target);
          const noteTarget = (Object.keys(noteTargets) as NoteTarget[]).find(kind => {
            const target = noteTargets[kind];
            return target.event === e.action || ("removalEvent" in target && target.removalEvent === e.action);
          });
          const noteLink = noteTarget && e.target ? notesPath(noteTarget, e.target) + "#staff-notes" : null;
          const stayLink = (e.action === "STAY_MOVED" || e.action === "KEYCARD_LOST" || e.action === "CASH_COLLECTION_CONFIRMED" ||
            e.action.startsWith("KEYCARD_DEPOSIT_") || e.action.startsWith("SECURITY_DEPOSIT_") ||
            e.action.startsWith("GCASH_PROOF_") || e.action.startsWith("CHECK_IN_FORM_")) && e.target ?
            "/check-ins/" + e.target : null;
          return <tr key={e.id} className="border-t">
            <td>{date.format(e.createdAt)}</td>
            <td>{e.actor ? e.actor.firstName + " " + e.actor.lastName : e.action === "ID_PHOTO_CLEANUP" ? "System" : "Unauthenticated"}</td>
            <td>{e.action.replaceAll("_", " ")}</td>
            <td>{noteLink ? <Link href={noteLink} className="text-primary hover:underline">View notes</Link> :
              stayLink ? <Link href={stayLink} className="inline-flex items-center gap-1.5 text-primary hover:underline">
                <Eye className="size-4 shrink-0" aria-hidden /> View stay
              </Link> :
              person ? person.firstName + " " + person.lastName : e.target || "—"}</td>
            <td className="whitespace-pre-wrap [overflow-wrap:anywhere]">{e.reason || "—"}</td>
          </tr>;
        })}</tbody>
      </table>
      {!events.length && <p className="p-5">No events yet.</p>}
    </div>
    <div className="mt-4 flex gap-5 text-sm text-primary">
      {page > 1 && <Link href={href + (page - 1)}>Previous</Link>}
      {events.length > 50 && <Link href={href + (page + 1)}>Next</Link>}
    </div>
  </PageContainer>;
}
