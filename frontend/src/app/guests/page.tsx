import Link from "@/components/layout/link";
import type { Prisma } from "@prisma/client";
import { PageContainer } from "@/components/layout/PageContainer";
import { Button } from "@/components/ui/button";
import Form from "next/form";
import { SubmitButton } from "@/components/ui/submit-button";
import { Input } from "@/components/ui/input";
import { displayName, literal } from "@/lib/guests";
import { prisma } from "@/lib/prisma";
import { requireBookingPage } from "@/lib/reservations/access";
import { dateOnly, iso } from "@/lib/reservations/calendar";

const pageSize = 25;
const visited = { status: { in: ["CHECKED_IN", "CHECKED_OUT"] } } satisfies Prisma.CheckInWhereInput;

export default async function GuestsPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireBookingPage();
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    if (typeof value === "string" && value.trim()) params.set(key, value.trim());
  }
  const query = params.get("q") ?? "";
  const nationality = params.get("nationality") ?? "";
  const status = params.get("status") ?? "";
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  const returning = params.has("returning");
  const senior = params.has("senior");
  const filters: Prisma.GuestWhereInput[] = [];
  if (query) {
    const contains = { contains: literal(query), mode: "insensitive" as const };
    const names = query.split(/\s+/).map(word => {
      const part = { contains: literal(word), mode: "insensitive" as const };
      return { OR: [{ firstName: part }, { middleName: part }, { lastName: part }] };
    });
    filters.push({ OR: [{ AND: names }, { phoneNumber: contains }, { email: contains }] });
  }
  if (nationality) filters.push({ nationality: { equals: literal(nationality), mode: "insensitive" } });
  if (senior) filters.push({ isSeniorCitizen: true });
  if (status === "in-house") filters.push({ checkInGuests: { some: { checkIn: { status: "CHECKED_IN" } } } });
  if (status === "previous") filters.push({ checkInGuests: {
    some: { checkIn: { status: "CHECKED_OUT" } }, none: { checkIn: { status: "CHECKED_IN" } },
  } });
  if (status === "pending") filters.push({ checkInGuests: { some: { checkIn: { status: "PENDING_PAYMENT" } } } });

  let invalid = !!from && !!to && from > to;
  try {
    if (from || to) filters.push({ checkInGuests: {
      some: { checkIn: { ...visited, checkInDate: from ? { gte: dateOnly(from) } : undefined } },
      none: to ? { checkIn: { ...visited, checkInDate: { gte: new Date(+dateOnly(to) + 86400000) } } } : undefined,
    } });
  } catch { invalid = true; }
  if (returning && !invalid) {
    const repeat = await prisma.checkInGuest.groupBy({
      by: ["guestId"], where: { checkIn: visited, guest: { AND: filters } },
      having: { guestId: { _count: { gt: 1 } } },
    });
    filters.push({ id: { in: repeat.map(row => row.guestId) } });
  }
  const where: Prisma.GuestWhereInput = invalid ? { id: { in: [] } } : { AND: filters };
  const [total, countries] = await Promise.all([
    prisma.guest.count({ where }),
    prisma.guest.findMany({
      distinct: ["nationality"], select: { nationality: true }, orderBy: { nationality: "asc" },
    }),
  ]);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(pages, Math.max(1, parseInt(params.get("page") ?? "1", 10) || 1));
  function href(n: number) {
    const next = new URLSearchParams(params);
    next.set("page", String(n));
    return "/guests?" + next.toString();
  }
  const guests = await prisma.guest.findMany({
    where, take: pageSize, skip: (page - 1) * pageSize,
    orderBy: [{ lastName: "asc" }, { firstName: "asc" }, { id: "asc" }],
    select: {
      id: true, firstName: true, middleName: true, lastName: true, nationality: true, isSeniorCitizen: true,
      checkInGuests: {
        where: { checkIn: { status: { not: "CANCELLED" } } },
        orderBy: { checkIn: { checkInDate: "desc" } },
        select: { checkIn: { select: { status: true, checkInDate: true, room: { select: { roomNumber: true } } } } },
      },
    },
  });

  return (
    <PageContainer>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold">Guests</h1>
            <p className="text-sm text-muted-foreground">Find a guest to review their stays, payments and identification.</p>
          </div>
          <Button asChild><Link href="/check-ins/new">Check-in</Link></Button>
        </div>
        <Form action="/guests" key={params.toString()} className="space-y-4 rounded-xl border bg-card p-5 text-sm">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[2fr_repeat(4,1fr)]">
            <label>Search guests<Input name="q" type="search" placeholder="Name, phone or email" defaultValue={query} /></label>
            <label>Nationality<select name="nationality" defaultValue={nationality}>
              <option value="">All nationalities</option>
              {countries.map(({ nationality: value }) => value && <option key={value}>{value}</option>)}
            </select></label>
            <label>Stay status<select name="status" defaultValue={status}>
              <option value="">All guests</option>
              <option value="in-house">In-house</option>
              <option value="previous">Previous guest</option>
              <option value="pending">Pending payment</option>
            </select></label>
            <label>Last visit from<Input type="date" name="from" defaultValue={from} /></label>
            <label>Last visit through<Input type="date" name="to" defaultValue={to} /></label>
          </div>
          <div className="flex flex-wrap items-center gap-5">
            <label className="flex items-center gap-2"><input type="checkbox" name="returning" defaultChecked={returning} />Returning guests</label>
            <label className="flex items-center gap-2"><input type="checkbox" name="senior" defaultChecked={senior} />Senior citizens</label>
            <SubmitButton pendingLabel="Filtering…" size="sm" className="sm:ml-auto">Apply filters</SubmitButton>
            <Link href="/guests" className="text-primary hover:underline">Clear</Link>
          </div>
        </Form>
        {invalid ? <p role="alert">Check the last visit date range.</p> : !total ?
          <p className="rounded-xl border border-dashed p-10 text-center text-muted-foreground">
            No guests found. Guest profiles are created during check-in.
          </p> : (
          <>
            <div className="overflow-x-auto rounded-xl border bg-card">
              <table className="w-full whitespace-nowrap text-left text-sm">
                <thead className="bg-muted text-muted-foreground"><tr>
                  {["Guest", "Nationality", "Status", "Visits", "Last visit", "Profile"].map(label =>
                    <th className="p-4 font-medium" key={label}>{label}</th>)}
                </tr></thead>
                <tbody>{guests.map(guest => {
                  const stays = guest.checkInGuests.map(row => row.checkIn);
                  const visits = stays.filter(s => s.status !== "PENDING_PAYMENT");
                  const rooms = visits.filter(s => s.status === "CHECKED_IN").map(s => s.room.roomNumber);
                  const pending = stays.some(s => s.status === "PENDING_PAYMENT");
                  const path = "/guests/" + guest.id;
                  return (
                    <tr key={guest.id} className="border-t hover:bg-muted">
                      <td className="p-4">
                        <Link href={path} className="font-semibold hover:underline">{displayName(guest)}</Link>
                        <p className="text-xs text-muted-foreground">
                          {[visits.length > 1 && "Returning", guest.isSeniorCitizen && "Senior citizen"].filter(Boolean).join(" · ")}
                        </p>
                      </td>
                      <td className="p-4">{guest.nationality || "—"}</td>
                      <td className="p-4">
                        {rooms.length > 0 ? <span className="rounded-md bg-accent px-2 py-1 text-primary">In-house · Room {rooms.join(", ")}</span>
                          : visits.length ? "Previous guest" : !pending && "No visits"}
                        {pending && <p className="text-muted-foreground">Pending payment</p>}
                      </td>
                      <td className="p-4">{visits.length}</td>
                      <td className="p-4">{visits.length ? iso(visits[0].checkInDate) : "—"}</td>
                      <td className="p-4"><Link className="text-primary hover:underline" href={path}>View profile</Link></td>
                    </tr>
                  );
                })}</tbody>
              </table>
            </div>
            <div className="flex flex-wrap gap-4 text-sm">
              <p className="mr-auto text-muted-foreground">{total} {total === 1 ? "guest" : "guests"} · Page {page} of {pages}</p>
              {page > 1 && <Link className="text-primary" href={href(page - 1)}>Previous</Link>}
              {page < pages && <Link className="text-primary" href={href(page + 1)}>Next</Link>}
            </div>
          </>
        )}
      </div>
    </PageContainer>
  );
}
