import { randomUUID } from "node:crypto";
import { ArrowLeft } from "lucide-react";
import Link from "@/components/layout/link";
import { PageContainer } from "@/components/layout/PageContainer";
import { requireBookingPage } from "@/lib/reservations/access";
import { iso, today } from "@/lib/reservations/calendar";
import { BookingForm } from "../booking-form";

export const dynamic = "force-dynamic";

export default async function NewReservationPage() {
  await requireBookingPage();
  return (
    <PageContainer>
      <div className="mx-auto max-w-7xl">
        <Link href="/reservations" className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline">
          <ArrowLeft className="size-4" /> Reservations
        </Link>
        <h1 className="mt-2 mb-6 text-3xl font-bold">New reservation</h1>
        <BookingForm requestId={randomUUID()} today={iso(today())} />
      </div>
    </PageContainer>
  );
}
