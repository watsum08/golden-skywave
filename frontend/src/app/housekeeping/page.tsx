import { PageContainer } from "@/components/layout/PageContainer";
import { DashboardRefresh } from "@/components/layout/dashboard-refresh";
import { requireStaff } from "@/lib/staff";
import { deskRoles } from "@/lib/staff-roles";
import { guestRooms } from "@/lib/rooms";
import { activeBeds, bedInventory, openTasks } from "@/lib/housekeeping";
import { iso, today } from "@/lib/reservations/calendar";
import { prisma } from "@/lib/prisma";
import { WorkBoard } from "./work-board";

const clock = new Intl.DateTimeFormat("en-PH", {
  timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit",
});
const time = (d: Date | null) => d && clock.format(d);
const staffName = { firstName: true, lastName: true };

export default async function Housekeeping({ searchParams }: { searchParams: Promise<{ room?: string; view?: string }> }) {
  const actor = await requireStaff();
  const desk = deskRoles.includes(actor.level);
  const { room, view } = await searchParams;
  const now = new Date();
  const day = today(now);
  const midnight = new Date(iso(day) + "T00:00:00+08:00");
  const [rooms, tasks, issues, photos, workers] = await prisma.$transaction([
    prisma.room.findMany({
      where: guestRooms, orderBy: { roomNumber: "asc" },
      select: {
        id: true, roomNumber: true, name: true, status: true, type: true,
        capacityAdults: true, capacityChildren: true, checkIns: activeBeds, cleaningTasks: openTasks,
        reservations: { where: { arrival: day, status: "CONFIRMED" }, take: 1, select: { arrival: true } },
      },
    }),
    prisma.cleaningTask.findMany({
      where: { OR: [{ stage: { not: "READY" } }, { readyAt: { gte: midnight } }] },
      include: { assignee: { select: staffName } }, orderBy: { createdAt: "asc" },
    }),
    prisma.maintenanceReport.findMany({
      where: { resolvedAt: null }, orderBy: { createdAt: "asc" },
      select: { id: true, roomId: true, note: true, blocksRoom: true, createdAt: true, reporter: { select: staffName } },
    }),
    prisma.maintenanceReport.findMany({ where: { resolvedAt: null, photo: { not: null } }, select: { id: true } }),
    prisma.user.findMany({ where: { active: true, level: "HOUSEKEEPING" }, select: { id: true, ...staffName }, orderBy: { firstName: "asc" } }),
  ], { isolationLevel: "RepeatableRead" });

  return <PageContainer>
    <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
      <h1 className="text-3xl font-bold">Housekeeping</h1>
      <DashboardRefresh time={clock.format(now)} />
    </div>
    <WorkBoard key={(room ?? "all") + view} maintenance={view === "maintenance"} initialRoom={room} desk={desk} employee={actor.id} workers={desk ? workers : []}
      rooms={rooms.map(r => ({
        id: r.id, number: r.roomNumber, name: r.name, status: r.status, priority: r.reservations.length > 0,
        units: !desk ? [] : r.type === "DORM" ? bedInventory(r).ready :
          r.checkIns.length || r.cleaningTasks.length ? [] : [0],
      }))}
      tasks={tasks.map(t => ({
        id: t.id, roomId: t.roomId, bed: t.bedNumber, version: t.version, stage: t.stage,
        assignee: t.assigneeId, name: t.assignee && t.assignee.firstName + " " + t.assignee.lastName,
        queued: (t.createdAt < midnight ? "Earlier · " : "") + clock.format(t.createdAt),
        started: time(t.startedAt), finished: time(t.finishedAt), ready: time(t.readyAt),
      }))}
      issues={issues.map(i => ({
        id: i.id, roomId: i.roomId, note: i.note, blocks: i.blocksRoom, photo: photos.some(p => p.id === i.id),
        reporter: i.reporter.firstName + " " + i.reporter.lastName,
        when: i.createdAt.toLocaleString("en-PH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Manila" }),
      }))} />
  </PageContainer>;
}
