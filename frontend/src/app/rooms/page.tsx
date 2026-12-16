import { outstanding } from "@/lib/folio";
import Link from "@/components/layout/link";
import {
  CheckInStatus,
  RoomStatus,
  RoomType,
} from "@prisma/client";

import { bedInventory, openTasks, stages } from "@/lib/housekeeping";
import { requireStaff } from "@/lib/staff";
import { today, iso, pesos } from "@/lib/reservations/calendar";
import { prisma } from "@/lib/prisma";
import { PageContainer } from "@/components/layout/PageContainer";
import { ArrowRight, BedSingle, BrushCleaning, Eye, KeyRound, Users } from "lucide-react";
import { RoomBoard, type RoomTile } from "./room-board";

const statusStyles = {
  AVAILABLE: "bg-teal-400/10 text-teal-300",
  OCCUPIED: "bg-sky-400/10 text-sky-300",
  FULL: "bg-secondary text-secondary-foreground",
  CLEANING: "bg-primary/10 text-primary",
  MAINTENANCE: "bg-destructive/10 text-destructive",
  OUT_OF_ORDER: "bg-destructive/10 text-destructive",
};

const footerAction = "flex items-center gap-2 px-4 py-3 text-sm font-medium text-primary hover:bg-muted";

const OCCUPYING_STATUSES: CheckInStatus[] = [
  CheckInStatus.PENDING_PAYMENT,
  CheckInStatus.CHECKED_IN,
];

function getDisplayedStatus({
  storedStatus,
  roomType,
  occupiedGuests,
  totalCapacity,
}: {
  storedStatus: RoomStatus;
  roomType: RoomType;
  occupiedGuests: number;
  totalCapacity: number;
}): RoomStatus {
  if (
    storedStatus === RoomStatus.CLEANING ||
    storedStatus === RoomStatus.MAINTENANCE ||
    storedStatus === RoomStatus.OUT_OF_ORDER
  ) {
    return storedStatus;
  }

  if (roomType === RoomType.DORM) {
    if (occupiedGuests <= 0) {
      return RoomStatus.AVAILABLE;
    }

    if (occupiedGuests >= totalCapacity) {
      return RoomStatus.FULL;
    }

    return RoomStatus.OCCUPIED;
  }

  return occupiedGuests > 0
    ? RoomStatus.OCCUPIED
    : RoomStatus.AVAILABLE;
}

export default async function RoomsPage() {
  const actor = await requireStaff();
  if (actor.level === "HOUSEKEEPING") {
    const rooms = await prisma.room.findMany({
      orderBy: { roomNumber: "asc" },
      select: { id: true, roomNumber: true, name: true, type: true, status: true,
        capacityAdults: true, capacityChildren: true },
    });
    return (
      <PageContainer>
        <h1 className="mb-6 text-3xl font-bold">Room status</h1>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {rooms.map(room => (
            <section key={room.id} className="rounded-xl border bg-card p-4">
              <h2 className="font-semibold">Room {room.roomNumber} · {room.name || room.type}</h2>
              <p className="mt-2 text-sm text-primary">{room.capacityAdults + room.capacityChildren
                ? room.status.replaceAll("_", " ") : "Storage"}</p>
            </section>
          ))}
        </div>
      </PageContainer>
    );
  }
  const day = today();
  const arrivals = await prisma.reservation.findMany({
    where: { status: "CONFIRMED", arrival: { gte: day } },
    orderBy: { arrival: "asc" },
    select: { id: true, arrival: true, guestCount: true, roomId: true },
  });
  const rooms = await prisma.room.findMany({
    include: {
      _count: { select: { internalNotes: true } },
      cleaningTasks: openTasks,
      checkIns: {
        where: {
          status: { in: OCCUPYING_STATUSES },
        },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          status: true,
          checkInDate: true,
          checkOutDate: true,
          totalGuests: true,
          finalAmount: true,
          payments: { where: { status: "PAID" }, select: { amount: true } },
          reservationId: true,
          guests: {
            orderBy: [{ isPrimaryGuest: "desc" }, { createdAt: "asc" }],
            select: {
              bedNumber: true,
              guest: { select: { id: true, firstName: true, lastName: true } },
            },
          },
        },
      },
    },
    orderBy: {
      roomNumber: "asc",
    },
  });

  const tiles: RoomTile[] = rooms.map(room => {
    const number = room.roomNumber;
    const label = room.name || room.type;
    const noteCount = room._count.internalNotes;
    const dorm = room.type === RoomType.DORM;
    const total = room.capacityAdults + room.capacityChildren;
    const storage = total === 0 && room.type === RoomType.OTHER;
    const occupied = room.checkIns.reduce((sum, stay) => sum + stay.totalGuests, 0);
    const inventory = dorm ? bedInventory(room) : null;
    const remaining = inventory?.ready.length ?? (room.cleaningTasks.length ? 0 : Math.max(0, total - occupied));
    const status = getDisplayedStatus({
      storedStatus: room.status, roomType: room.type, occupiedGuests: occupied, totalCapacity: total,
    });
    const available = remaining > 0 && (status === RoomStatus.AVAILABLE || (dorm && status === RoomStatus.OCCUPIED));
    const upcoming = arrivals.filter(a => a.roomId === room.id);
    const statusText = storage ? "Storage" : inventory?.unassigned ? "Confirm beds" :
      room.cleaningTasks.length && !available && !["MAINTENANCE", "OUT_OF_ORDER"].includes(status)
        ? (dorm ? "No ready beds" : stages[room.cleaningTasks[0].stage]) : dorm && available
      ? remaining + (remaining === 1 ? " bed free" : " beds free")
      : status[0] + status.slice(1).toLowerCase().replaceAll("_", " ");

    const otherPending = room.checkIns.slice(1).filter(s => s.status === CheckInStatus.PENDING_PAYMENT).length;
    const stays = room.checkIns.map((stay, index) => {
      const guest = stay.guests[0]?.guest;
      const name = guest ? `${guest.firstName} ${guest.lastName}` : "Guest not linked";
      const pending = stay.status === CheckInStatus.PENDING_PAYMENT;
      const due = outstanding(stay.finalAmount, stay.payments);
      const href = "/check-ins/" + stay.id;
      return { name, href, summary: (
        <section key={stay.id} className="space-y-1 border-t px-4 py-3 text-sm first:border-t-0">
          <h4 className="font-medium [overflow-wrap:anywhere]">
            {guest?.id ?
              <Link href={"/guests/" + guest.id} className="hover:text-primary hover:underline">{name}</Link> : name}
          </h4>
          <p className="text-xs text-muted-foreground">
            {stay.totalGuests} {stay.totalGuests === 1 ? "guest" : "guests"} · {pending ?
              <span className="text-primary">Pending payment · {pesos(due.toString())} due</span> : "Checked in"}
          </p>
          {dorm && <p className="text-xs text-primary">Beds · {stay.guests.map(g => g.bedNumber ?? "Unassigned").join(", ")}</p>}
          <p className="text-xs text-muted-foreground">
            <span className="sr-only">Check-in </span>{iso(stay.checkInDate)} →{" "}
            <span className="sr-only">Expected checkout </span>{stay.checkOutDate ? iso(stay.checkOutDate) : "Not set"}
          </p>
          {index > 0 && <Link href={href} aria-label={`View stay details for ${name}, room ${number}`}
            className="inline-flex items-center gap-1 py-1 font-medium text-primary hover:underline">
            <Eye className="size-4 shrink-0" aria-hidden /> View stay details <ArrowRight className="size-3.5" aria-hidden />
          </Link>}
          {!pending && due.gt(0) && <Link href={href + "/payment"} className="block font-medium text-primary hover:underline">
            Settle balance · {pesos(due.toString())}
          </Link>}
          {pending && (
            <Link href={href + "/payment"} className="block font-medium text-primary hover:underline">
              {stay.reservationId ? "Resume payment or return to reservation" : "Resume payment or cancel stay"}
            </Link>
          )}
        </section>
      ) };
    });
    const [primaryStay, ...otherStays] = stays;
    const needsHousekeeping = room.cleaningTasks.length > 0;

    return {
      id: room.id, number, label, dorm, available,
      card: (
        <article id={`room-${room.id}`} aria-label={`Room ${number} · ${label}`}
          className="flex h-full scroll-mt-24 flex-col rounded-xl border bg-card shadow-sm target:ring-2 target:ring-primary">
          <div className="shrink-0 space-y-3 p-4">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-1">
                <h3 className="text-2xl font-semibold tracking-tight"><span className="sr-only">Room </span>{number}</h3>
                <span className={"rounded-full px-2 py-1 text-xs font-medium " +
                  (storage ? "bg-muted text-muted-foreground" : statusStyles[status])}>
                  {statusText}
                </span>
              </div>
              <p className="text-sm font-medium">{label}</p>
            </div>
            {storage ? <p className="text-sm text-muted-foreground">Not bookable</p> : (
              <div className="space-y-1 text-sm text-muted-foreground">
                <p className="flex items-center gap-1.5">
                  {dorm ? <><BedSingle className="size-4" aria-hidden />{occupied} / {total} beds occupied</> :
                    <><Users className="size-4" aria-hidden />Maximum {total} {total === 1 ? "guest" : "guests"}</>}
                </p>
                <p>{pesos(room.baseRatePerNight.toString())} / {dorm && "bed / "}night</p>
              </div>
            )}
          </div>

          <Link href={"/rooms/" + room.id + "#staff-notes"}
            aria-label={`Room notes for ${number}, ${noteCount} ${noteCount === 1 ? "note" : "notes"}`}
            className="flex shrink-0 items-center gap-2 border-y px-4 py-3 text-sm font-medium text-primary hover:underline">
            Room notes
            <span aria-hidden className="rounded-full bg-muted px-2 py-0.5 text-xs tabular-nums text-muted-foreground">
              {noteCount}
            </span>
          </Link>

          <div className="min-h-0 flex-1 overflow-y-auto">
            {dorm && needsHousekeeping && (
              <p className="px-4 py-3 text-sm text-muted-foreground">
                Beds in cleaning queue · {room.cleaningTasks.map(task => task.bedNumber).join(", ")}
              </p>
            )}
            {primaryStay?.summary}
            {otherStays.length > 0 && (
              <details className="border-t text-sm first:border-t-0">
                <summary className="cursor-pointer px-4 py-3 text-primary hover:underline">
                  {otherStays.length} more {otherStays.length === 1 ? "stay" : "stays"}
                  {otherPending > 0 && ` · ${otherPending} pending payment`}
                </summary>
                {otherStays.map(stay => stay.summary)}
              </details>
            )}
            {upcoming.length > 0 && (
              <div className="space-y-1 border-t px-4 py-3 text-sm first:border-t-0">
                <p className="font-medium">Reserved arrivals</p>
                {upcoming.slice(0, 3).map(a => (
                  <Link key={a.id} className="block text-primary hover:underline" href={"/reservations/" + a.id}>
                    {+a.arrival === +day ? "Today" : iso(a.arrival)} · {a.guestCount} {a.guestCount === 1 ? "guest" : "guests"}
                  </Link>
                ))}
                {upcoming.length > 3 && <Link href={"/reservations?view=all&room=" + room.id}>See all</Link>}
              </div>
            )}
          </div>

          {(primaryStay || needsHousekeeping || available) && (
            <footer className="shrink-0 divide-y overflow-hidden rounded-b-xl border-t">
              {(primaryStay || needsHousekeeping) && (
                <div className="flex divide-x">
                  {primaryStay && (
                    <Link href={primaryStay.href} aria-label={`View stay details for ${primaryStay.name}, room ${number}`}
                      className={footerAction + " flex-1"}>
                      <Eye className="size-4 shrink-0" aria-hidden /> View stay details
                      <ArrowRight className="ml-auto size-4 shrink-0" aria-hidden />
                    </Link>
                  )}
                  {needsHousekeeping && (
                    <Link href={"/housekeeping?room=" + room.id} aria-label={`View housekeeping for room ${number}`}
                      title="View housekeeping" className={footerAction + (primaryStay ? " shrink-0" : " flex-1")}>
                      <BrushCleaning className="size-4 shrink-0" aria-hidden />
                      {!primaryStay && "View housekeeping"}
                    </Link>
                  )}
                </div>
              )}
              {available && (
                <Link href={`/check-ins/new?roomId=${room.id}`}
                  aria-label={`Check in to room ${number}`} className={footerAction}>
                  <KeyRound aria-hidden className="size-4 shrink-0" />
                  {occupied > 0 ? "Check in more guests" : "Check in"}
                  <ArrowRight aria-hidden className="ml-auto size-4 shrink-0" />
                </Link>
              )}
            </footer>
          )}
        </article>
      ),
    };
  });

  return <PageContainer><RoomBoard rooms={tiles} /></PageContainer>;
}
