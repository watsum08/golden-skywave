import { notFound } from "next/navigation";
import Link from "@/components/layout/link";
import { PageContainer } from "@/components/layout/PageContainer";
import { NotesPanel } from "@/components/notes/notes-panel";
import { loadStaffNotes } from "@/lib/staff-notes";
import { prisma } from "@/lib/prisma";
import { requireBookingPage } from "@/lib/reservations/access";

export default async function RoomNotesPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ notesPage?: string }>;
}) {
  const actor = await requireBookingPage();
  const { id } = await params;
  const { notesPage } = await searchParams;
  const room = await prisma.room.findUnique({
    where: { id }, select: { roomNumber: true, name: true, type: true },
  });
  if (!room) notFound();

  const staffNotes = await loadStaffNotes({ kind: "room", id, page: notesPage, level: actor.level });
  return <PageContainer>
    <div className="mx-auto max-w-4xl space-y-5">
      <Link href={"/rooms#room-" + id} className="text-sm font-medium text-primary hover:underline">Back to rooms</Link>
      <div>
        <h1 className="text-3xl font-bold">Room {room.roomNumber}</h1>
        <p className="text-sm text-muted-foreground">{room.name || room.type}</p>
      </div>
      <NotesPanel {...staffNotes} />
    </div>
  </PageContainer>;
}
