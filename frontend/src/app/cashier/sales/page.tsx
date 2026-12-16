import { Prisma } from "@prisma/client";
import Link from "@/components/layout/link";
import { PageContainer } from "@/components/layout/PageContainer";
import { Button } from "@/components/ui/button";
import { drawerTotals } from "@/lib/cashier-balance";
import { cebuBusinessDay, dailySales, salesLineSelect } from "@/lib/daily-sales";
import { isOtaPrepayment, paymentLabels } from "@/lib/payment-methods";
import { prisma } from "@/lib/prisma";
import { BookingError, iso, pesos, today } from "@/lib/reservations/calendar";
import { requireStaff } from "@/lib/staff";
import { supervisors } from "@/lib/staff-roles";
import { SalesDateForm } from "./sales-date-form";
import { SalesExportButtons } from "./sales-export-buttons";

const clock = new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", timeStyle: "short" });
const shiftTime = new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", dateStyle: "medium", timeStyle: "short" });
const businessDate = new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", dateStyle: "full" });
const php = (amount: Prisma.Decimal) => pesos(amount.toFixed(2));
const table = "w-full text-left text-sm [&_td]:px-4 [&_td]:py-3 [&_th]:px-4 [&_th]:py-3";
const box = "space-y-3 rounded-xl border bg-card p-5";
const entryLabels = { PAYMENT: "Receipt issued", REFUND: "Refund", VOID: "Void" };
const zero = new Prisma.Decimal(0);
const taxRows = [
  ["vatable", "VATable sales"], ["vat", "VAT"], ["exempt", "VAT-exempt sales"],
  ["nonVat", "Non-VAT sales"], ["unclassified", "Tax breakdown unavailable"],
  ["amount", "Receipt total"], ["senior", "Senior discount"], ["pwd", "PWD discount"],
  ["direct", "Direct discount"], ["vatRemoved", "VAT removed for eligible guests"],
] as const;

function frontDeskNet({ methods }: ReturnType<typeof drawerTotals>) {
  let total = zero;
  for (const [method, value] of methods) {
    if (!isOtaPrepayment(method)) total = total.plus(value.collected).minus(value.refunds).minus(value.voids);
  }
  return total;
}

async function loadSales(day: ReturnType<typeof cebuBusinessDay>) {
  const range = { gte: day.start, lt: day.end };
  return prisma.$transaction(async tx => {
    const payments = await tx.payment.findMany({
      where: { OR: [{ paidAt: range }, { correction: { is: { createdAt: range } } }] },
      select: {
        id: true, checkInId: true, receiptNumber: true, amount: true, method: true, paidAt: true, status: true,
        receiptRoomNumber: true,
        checkIn: { select: {
          room: { select: { roomNumber: true } },
          guests: {
            orderBy: [{ isPrimaryGuest: "desc" }, { createdAt: "asc" }, { id: "asc" }],
            take: 1,
            select: { guest: { select: { id: true, firstName: true, lastName: true } } },
          },
        } },
        folioLines: { select: salesLineSelect },
        correction: { select: { kind: true, createdAt: true, originalLineIds: true } },
      },
    });
    const ids = [...new Set(payments.flatMap(payment => payment.correction?.originalLineIds ?? []))];
    const [originalLines, movements, shifts] = await Promise.all([
      ids.length ? tx.folioLine.findMany({ where: { id: { in: ids } }, select: salesLineSelect }) : [],
      tx.cashierMovement.findMany({
        where: { OR: [{ recordedAt: range }, {
          kind: { in: ["PAYMENT", "REFUND", "VOID"] }, sourceId: { in: payments.map(payment => payment.id) },
        }] },
        select: { kind: true, method: true, amount: true, sourceId: true, shiftId: true, recordedAt: true },
      }),
      tx.cashierShift.findMany({
        where: { openedAt: { lt: day.end }, OR: [{ closedAt: null }, { closedAt: { gt: day.start } }] },
        select: { id: true, openedAt: true, closedAt: true, expectedCash: true, countedCash: true, variance: true },
        orderBy: { openedAt: "asc" },
      }),
    ]);
    return { report: dailySales(day, payments, originalLines, movements), shifts, movements, payments };
  }, { isolationLevel: "RepeatableRead" });
}

export default async function SalesPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  await requireStaff(supervisors);
  const current = iso(today());
  const { date } = await searchParams;
  let selected = current;
  let day = cebuBusinessDay(current);
  let invalid = false;
  if (date !== undefined) {
    try {
      if (typeof date !== "string" || date < "0001-01-01" || date > current) throw new BookingError();
      day = cebuBusinessDay(date);
      selected = date;
    } catch (error) {
      if (!(error instanceof BookingError)) throw error;
      invalid = true;
    }
  }
  const { report, shifts, movements, payments } = await loadSales(day);
  const generatedAt = new Date();
  const paymentsById = new Map(payments.map(payment => [payment.id, payment]));
  const shiftOpenedAt = new Map(shifts.map(shift => [shift.id, shiftTime.format(shift.openedAt)]));
  const dailyMovement = movements.filter(movement => movement.recordedAt >= day.start && movement.recordedAt < day.end);
  const loggedDeskNet = frontDeskNet(drawerTotals(zero, dailyMovement));
  const ledgerDifference = report.deskNet.minus(loggedDeskNet);
  const summary = [
    ["Net receipt total", report.net.amount], ["VAT on net sales", report.net.vat],
    ["Front-desk payment net", report.deskNet], ["OTA prepayment net", report.otaNet],
  ] as const;

  const reportId = "daily-sales-report";
  return <PageContainer><div id={reportId} className="daily-sales-print mx-auto max-w-6xl space-y-5 print:space-y-3">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="hidden text-sm font-semibold print:block">Golden Sky Wave</p>
        <h1 className="text-3xl font-bold">Daily sales &amp; VAT</h1>
        <p className="text-sm text-muted-foreground">Room stays and hotel charges by Cebu business date.</p></div>
      <div className="flex flex-wrap items-start gap-2 print:hidden">
        <SalesExportButtons key={selected} date={selected} reportId={reportId} />
        <Button asChild variant="outline"><Link href="/cashier">Cashier shifts</Link></Button>
      </div>
    </div>
    <div className="print:hidden">
      <SalesDateForm key={selected} selected={selected} today={current} />
      {invalid && <p role="status" className="text-primary">Choose today or an earlier date. Showing today’s report.</p>}
    </div>
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b pb-3">
      <h2 data-pdf-detail className="font-semibold">Report for <time dateTime={selected}>{businessDate.format(day.start)}</time></h2>
      <p data-pdf-detail className="text-sm text-muted-foreground">Generated <time dateTime={generatedAt.toISOString()}>{shiftTime.format(generatedAt)} Cebu time</time></p>
    </div>
    <dl data-pdf-summary className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4 print:grid-cols-4">
      {summary.map(([label, value]) => <div className={box} key={label}>
        <dt className="text-sm text-muted-foreground">{label}</dt><dd className="text-2xl font-semibold text-primary print:text-lg">{php(value)}</dd>
      </div>)}
    </dl>
    <section data-pdf-section className={box}>
      <h2 className="text-lg font-semibold">Tax and discounts</h2>
      <p className="text-sm text-muted-foreground">Receipts count on the date issued. Refunds and voids reduce totals on the date recorded.</p>
      {(!report.byKind.PAYMENT.unclassified.isZero() || !report.byKind.REFUND.unclassified.isZero() || !report.byKind.VOID.unclassified.isZero()) &&
        <p className="text-sm text-primary">Some receipts have an incomplete or historical tax split. Their amounts are included under Tax breakdown unavailable.</p>}
      {report.missingCorrections > 0 && <p className="text-sm text-primary">{report.missingCorrections} corrected receipt(s) have no dated correction record.</p>}
      <div className="overflow-x-auto"><table className={table}>
        <thead className="bg-muted text-muted-foreground"><tr><th scope="col">Amount</th><th scope="col">Issued</th><th scope="col">Refunded</th><th scope="col">Voided</th><th scope="col">Net</th></tr></thead>
        <tbody>{taxRows.map(([key, label]) => <tr key={key} className="border-t">
          <th scope="row" className="font-medium">{label}</th><td>{php(report.byKind.PAYMENT[key])}</td><td>{php(report.byKind.REFUND[key])}</td>
          <td>{php(report.byKind.VOID[key])}</td><td className="font-semibold">{php(report.net[key])}</td>
        </tr>)}</tbody>
      </table></div>
    </section>
    <section data-pdf-section className={box}>
      <h2 className="text-lg font-semibold">Payment methods</h2>
      <div className="overflow-x-auto"><table className={table}>
        <thead className="bg-muted text-muted-foreground"><tr><th scope="col">Method</th><th scope="col">Issued</th><th scope="col">Refunded</th><th scope="col">Voided</th><th scope="col">Net</th></tr></thead>
        <tbody>{(Object.keys(paymentLabels) as (keyof typeof paymentLabels)[]).map(method => {
          const { PAYMENT = zero, REFUND = zero, VOID = zero } = report.byMethod.get(method) ?? {};
          return <tr key={method} className="border-t"><th scope="row" className="font-medium">{paymentLabels[method]}</th>
            <td>{php(PAYMENT)}</td><td>{php(REFUND)}</td><td>{php(VOID)}</td><td className="font-semibold">{php(PAYMENT.minus(REFUND).minus(VOID))}</td></tr>;
        })}</tbody>
      </table></div>
    </section>
    <section data-pdf-section className={box}>
      <h2 className="text-lg font-semibold">Cashier reconciliation</h2>
      <p className="text-sm text-muted-foreground">Cash movement covers this date, including security and locker deposits. Closing figures cover the whole shift.</p>
      <dl className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
        <div data-pdf-note><dt className="text-muted-foreground">Front-desk net in shift logs</dt><dd className="font-semibold">{php(loggedDeskNet)}</dd></div>
        <div data-pdf-note><dt className="text-muted-foreground">Receipt net less shift logs</dt><dd className="font-semibold">{php(ledgerDifference)}</dd></div>
      </dl>
      {!ledgerDifference.isZero() && <p className="text-sm text-primary">Review receipt activity for missing shift entries, such as voids recorded after a shift closed.</p>}
      {shifts.length ? <div className="overflow-x-auto"><table className={table}>
        <thead className="bg-muted text-muted-foreground"><tr><th scope="col">Shift opened</th><th scope="col">Front-desk net</th><th scope="col">Net cash movement</th><th scope="col">Deposits taken / returned</th><th scope="col">Closing expected</th><th scope="col">Closing counted</th><th scope="col">Difference</th></tr></thead>
        <tbody>{shifts.map(shift => {
          const totals = drawerTotals(zero, dailyMovement.filter(movement => movement.shiftId === shift.id));
          return <tr key={shift.id} className="border-t"><th scope="row" className="font-medium">
            <Link className="text-primary hover:underline" href={"/cashier?shift=" + shift.id}>{shiftTime.format(shift.openedAt)}</Link>
            {!shift.closedAt && <span className="block text-xs text-muted-foreground">Open</span>}
          </th><td>{php(frontDeskNet(totals))}</td><td>{php(totals.expectedCash)}</td><td>{php(totals.depositTaken)} / {php(totals.depositReturned)}</td>
            <td>{shift.expectedCash ? php(shift.expectedCash) : "—"}</td><td>{shift.countedCash ? php(shift.countedCash) : "—"}</td>
            <td>{shift.variance ? php(shift.variance) : "—"}</td></tr>;
        })}</tbody>
      </table></div> : <p className="text-sm text-muted-foreground">No cashier shifts on this date.</p>}
    </section>
    <section data-pdf-section className={box}>
      <h2 className="text-lg font-semibold">Receipt activity</h2>
      {report.entries.length ? <div className="overflow-x-auto"><table className={table}>
        <thead className="bg-muted text-muted-foreground"><tr><th scope="col">Time</th><th scope="col">Receipt</th><th scope="col">Guest</th><th scope="col">Room</th><th scope="col">Activity</th><th scope="col">Method</th><th scope="col">Amount</th><th scope="col">Shift</th></tr></thead>
        <tbody>{report.entries.map(({ kind, time, payment, shiftId }) => {
          const detail = paymentsById.get(payment.id);
          const stay = detail?.checkIn;
          const guest = stay?.guests[0]?.guest;
          return <tr key={kind + payment.id} className="border-t">
            <td className="whitespace-nowrap">{clock.format(time)}</td><td><Link className="text-primary hover:underline"
              href={`/check-ins/${payment.checkInId}/receipt/${payment.id}`}>{payment.receiptNumber}</Link></td>
            <td>{guest ? <Link className="text-primary hover:underline" href={"/guests/" + guest.id}>
              {guest.firstName} {guest.lastName}</Link> : "—"}</td>
            <td>{detail?.receiptRoomNumber ?? stay?.room.roomNumber}</td><td>{entryLabels[kind]}</td><td>{paymentLabels[payment.method]}</td>
            <td>{php(kind === "PAYMENT" ? payment.amount : payment.amount.negated())}</td>
            <td>{shiftId ? <>
              <Link className="text-primary hover:underline print:hidden" href={"/cashier?shift=" + shiftId}>View shift</Link>
              <span data-pdf-value className="hidden print:inline">{shiftOpenedAt.get(shiftId) ?? "Shift recorded"}</span>
            </> :
              <span className="text-muted-foreground">{isOtaPrepayment(payment.method) ? "OTA prepaid" : "No shift entry"}</span>}</td>
          </tr>;
        })}</tbody>
      </table></div> : <p className="text-sm text-muted-foreground">No receipts, refunds, or voids on this date.</p>}
    </section>
  </div></PageContainer>;
}
