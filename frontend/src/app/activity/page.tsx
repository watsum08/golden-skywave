import { requireStaff } from "@/lib/staff";
import { supervisors } from "@/lib/staff-roles";
import { prisma } from "@/lib/prisma";
import { PageContainer } from "@/components/layout/PageContainer";
import Link from "@/components/layout/link";

export default async function Activity({ searchParams }: { searchParams: Promise<{ view?: string; page?: string }> }) {
  await requireStaff(supervisors);
  const params = await searchParams;
  const ids = params.view === "ids";
  const page = Math.max(1, Math.min(100000, Number.parseInt(params.page || "1", 10) || 1));
  const events = await prisma.staffEvent.findMany({
    where: ids ? { action: { startsWith: "ID_" } } : {},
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
  const href = "/activity?view=" + (ids ? "ids" : "all") + "&page=";
  return <PageContainer>
    <h1 className="text-3xl font-semibold">Activity log</h1>
    <div className="my-5 flex gap-4 text-sm">
      <Link href="/activity" className={!ids ? "text-primary underline" : ""}>All activity</Link>
      <Link href="/activity?view=ids" className={ids ? "text-primary underline" : ""}>ID access</Link>
    </div>
    <div className="overflow-x-auto rounded-xl border bg-card">
      <table className="w-full text-left text-sm [&_th]:p-4 [&_td]:p-4">
        <thead className="bg-muted"><tr><th>Cebu time</th><th>Employee</th><th>Action</th><th>Record</th><th>Reason</th></tr></thead>
        <tbody>{events.slice(0, 50).map(e => {
          const person = (e.action.startsWith("STAFF_") ? employees : guests).find(p => p.id === e.target);
          return <tr key={e.id} className="border-t">
            <td>{date.format(e.createdAt)}</td>
            <td>{e.actor ? e.actor.firstName + " " + e.actor.lastName : "Unauthenticated"}</td>
            <td>{e.action.replaceAll("_", " ")}</td>
            <td>{person ? person.firstName + " " + person.lastName : e.target || "—"}</td>
            <td>{e.reason || "—"}</td>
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
