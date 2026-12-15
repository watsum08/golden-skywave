import Link from "@/components/layout/link";
import { PageContainer } from "@/components/layout/PageContainer";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { AiosellError, aiosellCredentials, readAiosellInventory, readAiosellProperty, readAiosellRates } from "@/lib/aiosell";
import { activeBeds, openTasks } from "@/lib/housekeeping";
import { prisma } from "@/lib/prisma";
import { BookingError, dateOnly, iso, pesos, today } from "@/lib/reservations/calendar";
import {
  addNights, bookingRoomTypes, channelInventory, channelRoomClasses, previewDays, type ChannelRoomClass,
} from "@/lib/reservations/channel-preview";
import { guestRooms } from "@/lib/rooms";
import { requireStaff } from "@/lib/staff";
import { supervisors } from "@/lib/staff-roles";
import { ChannelPreviewForm } from "./channel-preview-form";
import { AiosellMappingFields } from "./aiosell-mapping-fields";

function getReadError(error: unknown) {
  if (!(error instanceof AiosellError)) throw error;
  return error.message;
}

export default async function ReservationChannels({ searchParams }: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await requireStaff(supervisors);
  const params = await searchParams;
  const propertyDay = today();
  const roomClass = typeof params.roomClass === "string" && Object.hasOwn(channelRoomClasses, params.roomClass)
    ? params.roomClass as ChannelRoomClass : "Double room";
  const bookingRoom = bookingRoomTypes[roomClass];
  let firstDay = propertyDay;
  let dateError = "";
  if (params.from !== undefined) {
    try {
      const selected = dateOnly(params.from);
      if (selected < propertyDay || selected > addNights(propertyDay, 350)) throw new BookingError();
      firstDay = selected;
    } catch (error) {
      if (!(error instanceof BookingError)) throw error;
      dateError = "Choose a start date from today through the next 350 days. Showing today’s preview.";
    }
  }
  const next = addNights(firstDay, previewDays);
  const credentials = aiosellCredentials();
  async function channelCalendar() {
    if (!credentials) return { errors: [] };
    const errors: string[] = [];
    const property = await readAiosellProperty(credentials).catch(error => { errors.push(getReadError(error)); });
    if (!property) return { errors };
    const remoteRooms = property.rooms.filter(room => room.active);
    const room = remoteRooms.find(room => room.room_id === params.room);
    const plan = room?.rateplans.find(plan => plan.rateplan_id === params.plan);
    if (params.room && !room) errors.push("Choose an active Aiosell room type from the property mapping.");
    if (room && params.plan && !plan) errors.push("Choose a rate plan for the selected Aiosell room type.");
    const end = iso(addNights(firstDay, previewDays - 1));
    const start = iso(firstDay);
    const [inventory, rates] = room && !dateError ? await Promise.all([
      readAiosellInventory(credentials, room.room_id, start, end).catch(error => { errors.push(`Inventory · ${getReadError(error)}`); }),
      plan ? readAiosellRates(credentials, room.room_id, plan.rateplan_id, start, end).catch(error => { errors.push(`Rates · ${getReadError(error)}`); }) : undefined,
    ]) : [];
    return { property, remoteRooms, room, plan, inventory, rates, errors };
  }

  const [rooms, remote] = await Promise.all([
    prisma.room.findMany({
      where: { ...guestRooms, name: roomClass },
      select: {
        roomNumber: true, type: true, status: true, baseRatePerNight: true, capacityAdults: true, capacityChildren: true,
        cleaningTasks: openTasks,
        checkIns: { where: activeBeds.where, select: { ...activeBeds.select, checkInDate: true, checkOutDate: true } },
        reservations: {
          where: { status: "CONFIRMED", arrival: { lt: next }, departure: { gt: firstDay } },
          select: { arrival: true, departure: true, guestCount: true },
        },
      },
      orderBy: { roomNumber: "asc" },
    }),
    channelCalendar(),
  ]);
  const { days, rates } = channelInventory(rooms, firstDay, propertyDay);
  const physicalUnits = rooms.reduce((total, room) => total + (room.type === "DORM" ? room.capacityAdults + room.capacityChildren : 1), 0);
  const currency = remote.property && new Intl.NumberFormat("en-PH", { style: "currency", currency: remote.property.currency });
  const connectedChannels = [...new Set(remote.property?.connected_channels?.map(entry => entry.partner_id.toLowerCase()))];

  return <PageContainer><div className="mx-auto max-w-5xl space-y-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h1 className="text-3xl font-bold">Channel calendar</h1>
        <p className="text-sm text-muted-foreground">Compare 14 nights of PMS inventory with Aiosell room inventory and rate plans.</p></div>
      <Button asChild variant="outline"><Link href="/reservations">Reservations</Link></Button>
    </div>
    {!credentials && <p className="rounded-xl border border-primary/40 bg-primary/10 p-4 text-sm">
      Aiosell PMS API access is needed to compare the trial property. Use the <a href="https://apidocs.aiosell.com/"
        target="_blank" rel="noreferrer" className="font-medium text-primary underline">Aiosell docs sandbox</a> to try the API while access is being set up.
    </p>}
    {remote.property && <div className="rounded-xl border bg-card p-4 text-sm">
      <p className="font-semibold">{remote.property.hotel_name} · {remote.property.hotel_id}</p>
      <p className="text-muted-foreground">{remote.property.currency} · {remote.property.timezone}</p>
      <p className="text-muted-foreground">Channels reported by Aiosell · {connectedChannels.join(", ") || "None returned"}</p>
    </div>}
    {remote.errors.length > 0 && <ul role="alert" className="space-y-1 rounded-xl border border-primary/40 bg-primary/10 p-4 text-sm">
      {remote.errors.map(error => <li key={error}>{error}</li>)}
    </ul>}
    <ChannelPreviewForm key={`${roomClass}/${iso(firstDay)}/${remote.room?.room_id ?? ""}/${remote.plan?.rateplan_id ?? ""}`}>
      <DateField name="from" label="First night" today={iso(propertyDay)} first={iso(propertyDay)} defaultValue={iso(firstDay)} required />
      <label className="grid gap-2 text-sm font-medium">PMS room type
        <select name="roomClass" defaultValue={roomClass}>
          {Object.entries(channelRoomClasses).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      {remote.remoteRooms?.length ? <AiosellMappingFields rooms={remote.remoteRooms}
        initialRoom={remote.room?.room_id ?? ""} initialPlan={remote.plan?.rateplan_id ?? ""} /> : null}
    </ChannelPreviewForm>
    {dateError && <p role="status" className="text-sm text-primary">{dateError}</p>}
    <section className="space-y-3 rounded-xl border bg-card p-4 sm:p-5">
      <h2 className="text-lg font-semibold">{channelRoomClasses[roomClass]}</h2>
      <dl className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
        <div><dt className="text-muted-foreground">PMS physical capacity</dt><dd className="font-semibold">{physicalUnits} {bookingRoom.unit}</dd></div>
        <div><dt className="text-muted-foreground">Booking.com listed quantity (snapshot)</dt><dd className="font-semibold">{bookingRoom.listedUnits} {bookingRoom.unit}</dd></div>
        <div><dt className="text-muted-foreground">Booking.com room type ID</dt><dd className="font-semibold">{bookingRoom.roomId}</dd></div>
        {remote.room && <div><dt className="text-muted-foreground">Aiosell configured quantity</dt><dd className="font-semibold">{remote.room.count} units</dd></div>}
      </dl>
      <p className="text-sm text-muted-foreground">
        {rooms.length ? `Rooms ${rooms.map(room => room.roomNumber).join(", ")} · PMS base ${rates.length === 1 ? "rate" : "rates"} ${rates.map(pesos).join(", ")}` : "No matching rooms in PMS inventory."}
      </p>
      <p className="text-sm text-muted-foreground">Read-only preview. Aiosell values are for its property calendar. Match the PMS and Aiosell room types before comparing counts.</p>
      {remote.inventory?.size === 0 && <p role="status" className="text-sm text-primary">Aiosell returned no inventory for this room type and date range.</p>}
      {remote.rates?.size === 0 && <p role="status" className="text-sm text-primary">Aiosell returned no rates for this rate plan and date range.</p>}
      <div className="overflow-x-auto"><table className="w-full whitespace-nowrap text-left text-sm [&_td]:p-3 [&_th]:p-3">
        <thead className="bg-muted text-muted-foreground"><tr>
          <th scope="col">Cebu date</th><th scope="col">PMS units available</th><th scope="col">Aiosell units available</th><th scope="col">Aiosell nightly rate</th><th scope="col">Inventory comparison</th>
        </tr></thead>
        <tbody>{days.map(day => {
          const available = remote.inventory?.get(day.date);
          const rate = remote.rates?.get(day.date);
          return <tr key={day.date} className="border-t">
            <th scope="row" className="font-medium"><time dateTime={day.date}>{day.date}</time></th>
            <td>{day.available}</td><td>{available ?? "—"}</td><td>{rate !== undefined && currency ? currency.format(rate) : "—"}</td>
            <td>{available === undefined ? "—" : available === day.available ? "Counts match" : <span className="text-primary">Review difference</span>}</td>
          </tr>;
        })}</tbody>
      </table></div>
    </section>
  </div></PageContainer>;
}
