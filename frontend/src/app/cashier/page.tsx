import type { CashierMovementKind, Prisma } from "@prisma/client";
import { notFound } from "next/navigation";
import Link from "@/components/layout/link";
import { PageContainer } from "@/components/layout/PageContainer";
import { Button } from "@/components/ui/button";
import { drawerTotals } from "@/lib/cashier-balance";
import { paymentLabels } from "@/lib/payment-methods";
import { prisma } from "@/lib/prisma";
import { requireBookingPage } from "@/lib/reservations/access";
import { pesos } from "@/lib/reservations/calendar";
import { supervisors } from "@/lib/staff-roles";
import { CloseShiftForm, OpenShiftForm, ReviewShiftForm } from "./shift-forms";

const time = new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", dateStyle: "medium", timeStyle: "short" });
const employee = { firstName: true, lastName: true } as const;
const fullName = (person: { firstName: string; lastName: string }) => person.firstName + " " + person.lastName;
const php = (amount: { toFixed: (n: number) => string }) => pesos(amount.toFixed(2));
const box = "rounded-xl border bg-card p-5";
const labels: Record<CashierMovementKind, string> = {
  PAYMENT: "Payment", REFUND: "Refund", VOID: "Void",
  DEPOSIT_TAKEN: "Locker deposit taken", DEPOSIT_RETURNED: "Locker deposit returned",
  DEPOSIT_FORFEITED: "Locker deposit forfeited",
};

export default async function CashierPage({ searchParams }: {
  searchParams: Promise<{ shift?: string }>;
}) {
  const actor = await requireBookingPage();
  const { shift: selected } = await searchParams;
  const supervisor = supervisors.includes(actor.level);
  const visible: Prisma.CashierShiftWhereInput = supervisor ? {} : {
    OR: [{ openedById: actor.id }, { closedById: actor.id }, { movements: { some: { actorId: actor.id } } }],
  };
  const current = await prisma.cashierShift.findFirst({ where: { closedAt: null }, select: { id: true } });
  const id = typeof selected === "string" && selected ? selected : current?.id;
  const [shift, history] = await Promise.all([
    id ? prisma.cashierShift.findFirst({
      where: { id, ...(id === current?.id ? {} : visible) },
      include: { openedBy: { select: employee }, closedBy: { select: employee },
        review: { include: { reviewedBy: { select: employee } } }, movements: {
        include: { actor: { select: employee } },
        orderBy: [{ recordedAt: "desc" }, { id: "desc" }],
      } },
    }) : null,
    prisma.cashierShift.findMany({
      where: { closedAt: { not: null }, ...visible },
      orderBy: { closedAt: "desc" }, take: 20,
      include: { openedBy: { select: employee }, review: { select: { shiftId: true } } },
    }),
  ]);
  if (selected && !shift) notFound();
  const totals = shift ? drawerTotals(shift.openingCash, shift.movements) : null;
  const canClose = !!shift && (supervisor || shift.openedById === actor.id);
  const metrics = shift && totals ? [
    ["Opening cash", php(shift.openingCash)],
    ["Cash payments", php(totals.cash.collected)],
    ["Cash voided", php(totals.cash.voids)],
    ["Cash refunded", php(totals.cash.refunds)],
    ["Deposits taken", php(totals.depositTaken)],
    ["Deposits returned", php(totals.depositReturned)],
  ] : [];

  return <PageContainer>
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold">Cashier shifts</h1>
          <p className="text-sm text-muted-foreground">Shared front-desk drawer · Cebu time</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {selected && <Button variant="outline" asChild><Link href="/cashier">Current shift</Link></Button>}
          {supervisor && <Button variant="outline" asChild><Link href="/cashier/sales">Daily sales &amp; VAT</Link></Button>}
          {supervisor && <Button variant={selected ? "outline" : "default"} asChild>
            <Link href="/cashier/review">Review cash differences</Link>
          </Button>}
        </div>
      </div>

      {shift && totals ? <>
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)]">
          <section className={box + " flex min-w-0 flex-col"}>
            <h2 className="text-lg font-semibold">{shift.closedAt ? "Closed shift" : "Open shift"}</h2>
            <p className="text-sm text-muted-foreground">Opened by {fullName(shift.openedBy)} · {time.format(shift.openedAt)}</p>
            {shift.closedAt && shift.closedBy && <p className="text-sm text-muted-foreground">
              Closed by {fullName(shift.closedBy)} · {time.format(shift.closedAt)}
            </p>}
            <dl className="my-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
              {metrics.map(([label, value]) => <div key={label} className="rounded-lg border bg-background p-3">
                <dt className="text-muted-foreground">{label}</dt><dd className="mt-1 font-semibold">{value}</dd>
              </div>)}
            </dl>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4 mt-auto">
              <span>Expected cash</span>
              <strong className="text-2xl text-primary">{php(shift.expectedCash ?? totals.expectedCash)}</strong>
            </div>
          </section>

          <section className={box + " flex min-w-0 flex-col gap-3"}>
            <h2 className="text-lg font-semibold">{shift.closedAt ? "Closing count" : "Close shift"}</h2>
            {shift.closedAt && shift.countedCash && shift.variance ? <dl className="space-y-2 text-sm">
              <div className="flex justify-between gap-2"><dt>Counted cash</dt><dd>{php(shift.countedCash)}</dd></div>
              <div className="flex justify-between gap-2"><dt>Difference</dt><dd>{php(shift.variance)}</dd></div>
              {shift.varianceReason && <div><dt className="font-medium">Reason</dt><dd className="break-words">{shift.varianceReason}</dd></div>}
            </dl> : canClose ? <>
              <p className="text-sm text-muted-foreground">At handover, count the cash in the drawer and enter the total below.</p>
              <CloseShiftForm key={shift.id} id={shift.id} version={shift.version} expected={totals.expectedCash.toFixed(2)} />
            </>
              : <p className="text-sm text-muted-foreground">The cashier who opened the shift or a supervisor can close it.</p>}
          </section>
        </div>

        {shift.closedAt && shift.variance && !shift.variance.isZero() && (
          <section id="shift-review" className={box + " scroll-mt-28 space-y-3"}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold">Cash difference review</h2>
              <span className={"rounded-full px-3 py-1 text-xs font-medium " +
                (shift.review ? "bg-teal-300/10 text-teal-300" : "bg-primary/10 text-primary")}>
                {shift.review ? "Reviewed" : "Needs review"}
              </span>
            </div>
            {shift.review ? <>
              <p className="text-sm text-muted-foreground">
                Reviewed by {fullName(shift.review.reviewedBy)} · {time.format(shift.review.reviewedAt)}
              </p>
              {supervisor && <p className="whitespace-pre-wrap break-words text-sm">{shift.review.note}</p>}
            </> : supervisor ? <>
              <p className="text-sm text-muted-foreground">Review the closing count, the cashier’s reason, and the activity below before saving your note.</p>
              <ReviewShiftForm id={shift.id} />
            </> : <p className="text-sm text-muted-foreground">A manager or admin will review this difference.</p>}
          </section>
        )}
        <section className={box}>
          <h2 className="text-lg font-semibold">Payments by method</h2>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full whitespace-nowrap text-left text-sm [&_td]:py-2 [&_th]:pb-2 [&_td]:pr-4 [&_th]:pr-4">
              <thead className="text-muted-foreground"><tr><th>Method</th><th>Recorded</th><th>Refunds</th><th>Voids</th></tr></thead>
              <tbody>{(Object.keys(paymentLabels) as (keyof typeof paymentLabels)[]).map(method => {
                const entry = totals.methods.get(method);
                return <tr key={method} className="border-t">
                  <th scope="row" className="font-medium">{paymentLabels[method]}</th>
                  <td>{entry ? php(entry.collected) : "—"}</td>
                  <td>{entry ? php(entry.refunds) : "—"}</td>
                  <td>{entry ? php(entry.voids) : "—"}</td>
                </tr>;
              })}</tbody>
            </table>
          </div>
        </section>
        <section className={box}>
          <h2 className="text-lg font-semibold">Shift activity</h2>
          {shift.movements.length ? <div className="mt-3 overflow-x-auto">
            <table className="w-full whitespace-nowrap text-left text-sm [&_td]:py-2 [&_td]:pr-4 [&_th]:pb-2 [&_th]:pr-4">
              <thead className="text-muted-foreground"><tr><th>Recorded at</th><th>Action</th><th>Employee</th><th>Amount</th></tr></thead>
              <tbody>{shift.movements.map(movement => <tr key={movement.id} className="border-t">
                <td>{time.format(movement.recordedAt)}</td>
                <td>{labels[movement.kind]} · {paymentLabels[movement.method]}</td>
                <td>{fullName(movement.actor)}</td>
                <td>{php(movement.amount)}</td>
              </tr>)}</tbody>
            </table>
          </div> : <p className="mt-2 text-sm text-muted-foreground">No movements recorded in this shift yet.</p>}
        </section>
      </> : <section className={box + " space-y-3"}>
        <h2 className="text-lg font-semibold">Open the front-desk shift</h2>
        <p className="text-sm text-muted-foreground">Count the starting cash in the drawer before taking your first payment or locker deposit.</p>
        <OpenShiftForm />
      </section>}

      <section className={box}>
        <h2 className="text-lg font-semibold">Recent closed shifts</h2>
        {history.length ? <ul className="mt-3 divide-y">
          {history.map(prior => <li key={prior.id}>
            <Link href={"/cashier?shift=" + prior.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm hover:text-primary">
              <span>{fullName(prior.openedBy)} · {prior.closedAt && time.format(prior.closedAt)}</span>
              <span className="text-muted-foreground">
                {prior.variance && !prior.variance.isZero()
                  ? <>Difference {php(prior.variance)} · <span className={prior.review ? "" : "text-primary"}>
                    {prior.review ? "Reviewed" : "Needs review"}
                  </span></>
                  : "Count balanced"}
              </span>
            </Link>
          </li>)}
        </ul> : <p className="mt-2 text-sm text-muted-foreground">No closed shifts to show.</p>}
      </section>
    </div>
  </PageContainer>;
}
