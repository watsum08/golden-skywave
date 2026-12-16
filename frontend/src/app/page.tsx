import {
  ArrowRight, BedDouble, CalendarPlus, CalendarX2, ChevronRight, CircleCheck,
  ClockAlert, DoorClosed, Eye, FileText, HandCoins, LogIn, LogOut, Search,
  Sparkles, TriangleAlert, Users, Wallet, type LucideIcon,
} from "lucide-react";
import Link from "@/components/layout/link";
import { PageContainer } from "@/components/layout/PageContainer";
import { DashboardRefresh } from "@/components/layout/dashboard-refresh";
import { DashboardRoomCalendar } from "@/components/layout/room-calendar";
import { Button } from "@/components/ui/button";
import { paymentLabels } from "@/lib/payment-methods";
import { pesos } from "@/lib/reservations/calendar";
import { getDashboard, type Dashboard, type Movement } from "./dashboard";

export const dynamic = "force-dynamic";

const clock = new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", timeStyle: "short" });
const date = new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", dateStyle: "full" });
const panel = "min-w-0 scroll-mt-24 rounded-xl border bg-card";
const heading = "flex items-center justify-between gap-2 px-4 py-4 sm:px-5";
const count = (n: number, label: string) => n + " " + label + (n === 1 ? "" : "s");
const remaining = (rows: Movement[]) => rows.filter(r => !r.done).length;

function Metric({ href, icon: Icon, label, value, detail, color, wide }: {
  href: string; icon: LucideIcon; label: string; value: string | number;
  detail: string; color: string; wide?: boolean;
}) {
  return (
    <Link href={href} className={panel + " group flex flex-col gap-1.5 p-4 transition-colors hover:border-primary/70 sm:p-5" +
      (wide ? " col-span-2 lg:col-span-1" : "")}>
      <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground group-hover:text-foreground sm:gap-2 sm:text-sm">
        <Icon aria-hidden className={"size-4 shrink-0 " + color} />{label}
      </div>
      <div className="text-2xl font-semibold tracking-tight tabular-nums [overflow-wrap:anywhere] xl:text-3xl">{value}</div>
      <div className="mt-auto text-xs leading-snug text-muted-foreground sm:text-sm">{detail}</div>
    </Link>
  );
}

function CashierPrompt({ cashierShift }: Pick<Dashboard, "cashierShift">) {
  return (
    <section aria-labelledby="cashier-status"
      className={"flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 sm:px-5 " +
        (cashierShift ? "bg-card" : "border-primary/50 bg-primary/10")}>
      <div className="flex min-w-0 items-start gap-3">
        <div className={"mt-0.5 rounded-lg p-2 " + (cashierShift ? "bg-teal-300/10 text-teal-300" : "bg-primary/15 text-primary")}>
          <Wallet aria-hidden className="size-5" />
        </div>
        <div>
          <h2 id="cashier-status" className="font-semibold">
            {cashierShift ? "Cashier shift is open" : "Open a cashier shift"}
          </h2>
          <p className="text-sm text-muted-foreground">
            {cashierShift
              ? "Opened by " + cashierShift.openedBy.firstName + " " + cashierShift.openedBy.lastName + " · " +
                date.format(cashierShift.openedAt) + " at " + clock.format(cashierShift.openedAt)
              : "Count the cash in the drawer and open a shift before taking payments or locker deposits."}
          </p>
        </div>
      </div>
      <Button size="sm" variant={cashierShift ? "outline" : "default"} asChild>
        <Link href="/cashier">{cashierShift ? "View shift" : "Open shift"}</Link>
      </Button>
    </section>
  );
}

function Overview({ data: d }: { data: Dashboard }) {
  const total = d.privateRooms.total + d.beds.total;
  const used = d.privateRooms.occupied + d.beds.occupied;
  return (
    <section aria-label="Today at a glance" className="grid grid-cols-2 gap-3 lg:grid-cols-5 xl:gap-4">
      <Metric href="#availability" icon={BedDouble} color="text-primary" label="Occupancy"
        value={total ? Math.round(used / total * 100) + "%" : "—"} detail={used + " of " + total + " units in use"} />
      <Metric href="#arrivals" icon={LogIn} color="text-teal-300" label="Arrivals today"
        value={d.arrivals.length} detail={remaining(d.arrivals) + " to check in"} />
      <Metric href="#departures" icon={LogOut} color="text-sky-300" label="Departures today"
        value={d.departures.length} detail={remaining(d.departures) + " to check out"} />
      <Metric href="/guests?status=in-house" icon={Users} color="text-violet-300" label="In-house guests"
        value={d.inHouse} detail={"Across " + count(d.occupiedRooms, "room")} />
      <Metric href="#payments" icon={Wallet} color="text-primary" label="Collected today" wide
        value={d.collected} detail={count(d.counterPaymentCount, "front-desk payment")} />
    </section>
  );
}

const issues = {
  checkout: { icon: ClockAlert, label: "Overdue checkout", color: "bg-destructive/10 text-destructive" },
  missed: { icon: CalendarX2, label: "Missed arrival", color: "bg-destructive/10 text-destructive" },
  conflict: { icon: DoorClosed, label: "Room not ready", color: "bg-orange-300/10 text-orange-300" },
  payment: { icon: HandCoins, label: "Awaiting payment", color: "bg-primary/10 text-primary" },
  maintenance: { icon: DoorClosed, label: "Maintenance", color: "bg-destructive/10 text-destructive" },
  "signed-form": { icon: FileText, label: "Signed check-in form missing", color: "bg-primary/10 text-primary" },
  cleaning: { icon: Sparkles, label: "Housekeeping", color: "bg-sky-300/10 text-sky-300" },
};

function Attention({ notices }: Pick<Dashboard, "notices">) {
  return (
    <section className={panel + " flex flex-col"}>
      <div className={heading}>
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <TriangleAlert aria-hidden className="size-5 text-red-400" />Needs attention
          <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-sm text-primary">{notices.length}</span>
        </h2>
      </div>
      {notices.length === 0 ?
        <div className="flex min-h-28 flex-1 flex-col items-center justify-center gap-2 border-t p-5 text-sm text-muted-foreground">
          <CircleCheck aria-hidden className="size-7 text-teal-300" />No outstanding alerts
        </div> :
        <ul className="max-h-64 divide-y overflow-y-auto border-t">
          {notices.map(({ kind, room, href, detail }) => {
            const { icon: Icon, label, color } = issues[kind];
            return (
              <li key={kind + href + detail}>
                <Link href={href} className="group flex items-center gap-3 px-4 py-3 text-sm hover:bg-muted sm:px-5">
                  <span className={"rounded-lg p-2 " + color}><Icon aria-hidden className="size-4" /></span>
                  <span className="grid min-w-0 flex-1 gap-x-3 gap-y-0.5 xl:grid-cols-[10rem_1fr]">
                    <span className="font-medium">{label}</span>
                    <span className="text-muted-foreground [overflow-wrap:anywhere]">{detail}</span>
                  </span>
                  <span className="whitespace-nowrap text-xs text-muted-foreground sm:text-sm">Room {room}</span>
                  <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground group-hover:text-primary" />
                </Link>
              </li>
            );
          })}
        </ul>}
    </section>
  );
}

function CapacityBar({ label, group }: { label: string; group: Dashboard["beds"] }) {
  const { occupied, free, blocked, total } = group;
  return (
    <div>
      <div className="flex flex-wrap justify-between gap-x-2 gap-y-1 text-sm">
        <span className="font-medium">{label}</span>
        <span className="text-xs text-muted-foreground sm:text-sm"><span className="text-primary">{occupied} in use</span> · <span className="text-teal-200">{free} free</span> · {blocked} blocked</span>
      </div>
      <div aria-hidden className="mt-2 flex h-2 overflow-hidden rounded-full bg-muted">
        <span className="bg-primary" style={{ flex: occupied }} />
        <span className="bg-teal-400/80" style={{ flex: free }} />
        <span className="bg-slate-500" style={{ flex: blocked }} />
      </div>
      {!total && <p className="mt-1 text-xs text-muted-foreground">None configured</p>}
    </div>
  );
}

function Availability({ data: d }: { data: Dashboard }) {
  return (
    <section id="availability" className={panel + " flex flex-col"}>
      <div className={heading}>
        <h2 className="text-lg font-semibold">Room availability</h2>
        <Link className="flex items-center gap-1 text-sm font-medium text-primary hover:underline" href="/rooms">
          View rooms <ArrowRight aria-hidden className="size-4" />
        </Link>
      </div>
      <div className="flex flex-1 flex-col gap-4 px-4 pb-4 sm:px-5">
        <CapacityBar label="Private rooms" group={d.privateRooms} />
        <CapacityBar label="Dorm beds" group={d.beds} />
        <p className="text-xs leading-relaxed text-muted-foreground">
          In use includes pending payments. Free units may be reserved for later arrivals.
        </p>
      </div>
      <div className="flex flex-wrap justify-between gap-2 border-t px-4 py-3 text-sm text-muted-foreground sm:px-5">
        <Link className="hover:text-primary" href="/housekeeping">Housekeeping <b className="text-foreground">{d.cleaning}</b></Link>
        <span>Maintenance <b className="text-foreground">{d.maintenance}</b></span>
        <span>Out of order <b className="text-foreground">{d.outOfOrder}</b></span>
      </div>
    </section>
  );
}

function Movements({ arrivals, rows }: { arrivals?: boolean; rows: Movement[] }) {
  const Icon = arrivals ? LogIn : LogOut;
  const id = arrivals ? "arrivals" : "departures";
  return (
    <section className={panel} id={id}>
      <div className={heading}>
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <Icon aria-hidden className={arrivals ? "size-5 text-teal-300" : "size-5 text-sky-300"} />
          {arrivals ? "Today’s arrivals" : "Today’s departures"}
        </h2>
        <span className="text-right text-xs text-muted-foreground sm:text-sm">{remaining(rows)} remaining</span>
      </div>
      {rows.length === 0 ?
        <p className="border-t p-6 text-center text-sm text-muted-foreground">No {id} today</p> :
        <table className="w-full table-fixed text-left text-sm">
          <thead className="bg-muted text-xs text-muted-foreground">
            <tr>
              <th className="py-2 pl-4 font-medium sm:pl-5">Guest</th>
              <th className="w-14 font-medium sm:w-16">Room</th>
              <th className="hidden w-32 font-medium sm:table-cell">Status</th>
              <th className="w-24 pr-4 text-right font-medium sm:w-28 sm:pr-5">Action</th>
            </tr>
          </thead>
          <tbody>{rows.map(row => {
            const badge = <span className={"text-xs font-medium " + (row.done ? "text-teal-300" :
              row.status === "Room blocked" ? "text-destructive" : row.status === "Pending" ? "text-primary" : "text-secondary-foreground")}>
              {row.status}
            </span>;
            return (
              <tr key={row.href} className="border-t hover:bg-muted/50">
                <td className="px-4 py-3 [overflow-wrap:anywhere] sm:pl-5">
                  <div className="font-medium">{row.name}</div>
                  <div className="hidden text-xs text-muted-foreground sm:block">{count(row.guests, "guest")}</div>
                  <div className="sm:hidden">{badge}</div>
                </td>
                <td>{row.room}</td>
                <td className="hidden sm:table-cell">{badge}</td>
                <td className="pr-4 text-right sm:pr-5">
                  <Link className="inline-flex items-center gap-1 py-2 font-medium text-primary hover:underline" href={row.href}
                    aria-label={row.action + " · " + row.name + " · Room " + row.room}>
                    {row.action === "View stay" && <Eye className="size-3.5 shrink-0" aria-hidden />}{row.action}
                  </Link>
                </td>
              </tr>
            );
          })}</tbody>
        </table>}
      {arrivals && <Link href="/reservations" className="flex items-center gap-1 border-t px-4 py-3 text-sm font-medium text-primary hover:underline sm:px-5">
        View reservations <ArrowRight aria-hidden className="size-4" />
      </Link>}
    </section>
  );
}

function Payments({ payments, collected, refunded, refundCount }: Pick<Dashboard, "payments" | "collected" | "refunded" | "refundCount">) {
  return (
    <section id="payments" className={panel}>
      <div className={heading}>
        <h2 className="text-lg font-semibold">Today’s payments</h2>
        <div className="text-right text-sm text-muted-foreground">
          <p>{collected} collected at reception</p>
          {refundCount > 0 && <p>{refunded} refunded at reception</p>}
        </div>
      </div>
      {!payments.length && <p className="border-t p-6 text-center text-sm text-muted-foreground">No payments received today</p>}
      <ul className="max-h-72 overflow-y-auto">
        {payments.map(p => (
          <li key={p.id} className="border-t">
            <Link href={"/check-ins/" + p.checkInId + "/receipt/" + p.id}
              className="grid grid-cols-2 items-center gap-2 px-4 py-3 text-sm hover:bg-muted sm:grid-cols-[1fr_2fr_1fr_1fr_1fr] sm:px-5">
              <span className="text-muted-foreground">{clock.format(p.paidAt)}</span>
              <span className="col-span-2 row-start-1 text-primary [overflow-wrap:anywhere] sm:col-auto sm:row-auto">{p.receiptNumber}</span>
              <span className="text-right sm:text-left">Room {p.checkIn.room.roomNumber}</span>
              <span className="text-muted-foreground">{paymentLabels[p.method]}
                {p.status !== "PAID" && <span className="block text-xs">{p.status === "REFUNDED" ? "Refunded" : "Voided"}</span>}
              </span>
              <span className="text-right font-medium">{pesos(p.amount.toString())}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default async function Home() {
  const data = await getDashboard();

  return (
    <PageContainer>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold">Dashboard</h1>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground">
              <span>{date.format(data.now)} · Cebu</span>
              <DashboardRefresh time={clock.format(data.now)} />
            </div>
          </div>
          <nav aria-label="Quick actions" className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" asChild><Link href="/guests"><Search /> Find guest</Link></Button>
            <Button size="sm" variant="outline" asChild><Link href="/reservations/new"><CalendarPlus /> Reserve</Link></Button>
          </nav>
        </div>
        <CashierPrompt cashierShift={data.cashierShift} />
        <Overview data={data} />
        <div className="grid gap-4 lg:grid-cols-2">
          <Attention notices={data.notices} />
          <Availability data={data} />
        </div>
        <DashboardRoomCalendar calendar={data.roomCalendar} openCleaning={data.cleaning} />
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <Movements arrivals rows={data.arrivals} />
          <Movements rows={data.departures} />
        </div>
        <Payments payments={data.payments} collected={data.collected} refunded={data.refunded} refundCount={data.refundCount} />
      </div>
    </PageContainer>
  );
}
