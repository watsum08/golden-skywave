import Link from "@/components/layout/link";
import { PageContainer } from "@/components/layout/PageContainer";
import { Button } from "@/components/ui/button";
import { prisma } from "@/lib/prisma";
import { pesos } from "@/lib/reservations/calendar";
import { requireStaff } from "@/lib/staff";
import { supervisors } from "@/lib/staff-roles";

const size = 25;
const employee = { firstName: true, lastName: true } as const;
const cebuTime = new Intl.DateTimeFormat("en-PH", {
  timeZone: "Asia/Manila", dateStyle: "medium", timeStyle: "short",
});

export default async function CashierReviewPage({ searchParams }: {
  searchParams: Promise<{ view?: string; page?: string }>;
}) {
  await requireStaff(supervisors);
  const params = await searchParams;
  const reviewed = params.view === "reviewed";
  const page = Math.max(1, Math.min(10000, Number.parseInt(params.page ?? "1", 10) || 1));
  const viewUrl = "/cashier/review?view=" + (reviewed ? "reviewed" : "pending");
  const rows = await prisma.cashierShift.findMany({
    where: { closedAt: { not: null }, variance: { not: 0 }, review: reviewed ? { isNot: null } : { is: null } },
    orderBy: [{ closedAt: reviewed ? "desc" : "asc" }, { id: "asc" }],
    skip: (page - 1) * size,
    take: size + 1,
    select: {
      id: true, closedAt: true, expectedCash: true, countedCash: true, variance: true, varianceReason: true,
      closedBy: { select: employee },
      review: { select: { reviewedBy: { select: employee }, reviewedAt: true } },
    },
  });

  return <PageContainer>
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold">Review cashier shifts</h1>
          <p className="text-sm text-muted-foreground">Check cash differences and record what you found. Times shown in Cebu time.</p>
        </div>
        <Button asChild variant="outline"><Link href="/cashier">Cashier shifts</Link></Button>
      </div>
      <nav aria-label="Review status" className="flex flex-wrap gap-2">
        <Button asChild variant={reviewed ? "outline" : "default"}>
          <Link href="/cashier/review" aria-current={!reviewed ? "page" : undefined}>Needs review</Link>
        </Button>
        <Button asChild variant={reviewed ? "default" : "outline"}>
          <Link href="/cashier/review?view=reviewed" aria-current={reviewed ? "page" : undefined}>Reviewed</Link>
        </Button>
      </nav>
      {rows.length ? <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-left text-sm [&_td]:p-4 [&_th]:p-4">
          <thead className="bg-muted text-muted-foreground"><tr>
            <th>Closed</th><th>Expected</th><th>Counted</th><th>Difference</th><th>Cashier’s reason</th><th>Action</th>
          </tr></thead>
          <tbody>{rows.slice(0, size).map(shift => (
            <tr key={shift.id} className="border-t align-top">
              <td className="whitespace-nowrap">
                {shift.closedAt && cebuTime.format(shift.closedAt)}
                {shift.closedBy && <span className="block text-muted-foreground">{shift.closedBy.firstName} {shift.closedBy.lastName}</span>}
              </td>
              <td className="whitespace-nowrap">{shift.expectedCash && pesos(shift.expectedCash.toFixed(2))}</td>
              <td className="whitespace-nowrap">{shift.countedCash && pesos(shift.countedCash.toFixed(2))}</td>
              <td className="whitespace-nowrap font-medium text-primary">
                {shift.variance && (shift.variance.isNegative() ? "Short " : "Over ") + pesos(shift.variance.abs().toFixed(2))}
              </td>
              <td className="min-w-44 break-words">{shift.varianceReason}</td>
              <td className="whitespace-nowrap">
                <Link className="font-medium text-primary hover:underline" href={"/cashier?shift=" + shift.id + "#shift-review"}>
                  {shift.review ? "View review" : "Review shift"}
                </Link>
                {shift.review && <span className="block text-xs text-muted-foreground">
                  {shift.review.reviewedBy.firstName} {shift.review.reviewedBy.lastName} · {cebuTime.format(shift.review.reviewedAt)}
                </span>}
              </td>
            </tr>
          ))}</tbody>
        </table>
      </div> : <p className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">
        {page > 1 ? "No shifts on this page." : reviewed ? "No cashier shifts have been reviewed yet." : "No cash differences are waiting for review."}
      </p>}
      <div className="flex flex-wrap gap-3">
        {page > 1 && <Button asChild variant="outline" size="sm"><Link href={viewUrl + "&page=" + (page - 1)}>Previous</Link></Button>}
        {rows.length > size && <Button asChild variant="outline" size="sm"><Link href={viewUrl + "&page=" + (page + 1)}>Next</Link></Button>}
      </div>
    </div>
  </PageContainer>;
}
