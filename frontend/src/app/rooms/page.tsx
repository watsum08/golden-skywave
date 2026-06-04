import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { PageContainer } from "@/components/layout/PageContainer";
import { Button } from "@/components/ui/button";

export default async function RoomsPage() {
  const rooms = await prisma.room.findMany({
    orderBy: {
      roomNumber: "asc",
    },
  });

  return (
    <PageContainer>
      <div className="space-y-6">
        <div>
          <h1 className="text-3xl font-bold">Rooms</h1>
          <p className="text-muted-foreground">
            Manage room availability and start guest check-ins.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {rooms.map((room) => (
            <div
              key={room.id}
              className="rounded-xl border bg-card p-5 shadow-sm"
            >
              <div className="flex items-start justify-between">
                <div>
                  <h2 className="text-xl font-semibold">
                    Room {room.roomNumber}
                  </h2>
                  <p className="text-sm text-muted-foreground">
                    {room.type}
                  </p>
                </div>

                <span className="rounded-full border px-3 py-1 text-xs">
                  {room.status}
                </span>
              </div>

              <div className="mt-4">
                <p className="text-lg font-semibold">
                  ₱{room.baseRatePerNight.toString()} / night
                </p>
              </div>

              <div className="mt-5">
                {room.status === "AVAILABLE" ? (
                  <Button asChild className="w-full">
                    <Link href={`/check-ins/new?roomId=${room.id}`}>
                      Check in
                    </Link>
                  </Button>
                ) : (
                  <Button disabled className="w-full">
                    Not available
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </PageContainer>
  );
}