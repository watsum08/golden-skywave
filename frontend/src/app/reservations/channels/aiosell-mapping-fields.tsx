"use client";

import { useState } from "react";
import type { AiosellProperty } from "@/lib/aiosell";

export function AiosellMappingFields({ rooms, initialRoom, initialPlan }: {
  rooms: AiosellProperty["rooms"]; initialRoom: string; initialPlan: string;
}) {
  const [room, setRoom] = useState(initialRoom);
  const [plan, setPlan] = useState(initialPlan);
  const selectedRoom = rooms.find(item => item.room_id === room);
  return <>
    <label className="grid min-w-0 gap-2 text-sm font-medium">Aiosell room type
      <select name="room" value={room} onChange={event => { setRoom(event.target.value); setPlan(""); }}>
        <option value="">Select room type</option>
        {rooms.map(item => <option key={item.room_id} value={item.room_id}>{item.room_name} · {item.room_id}</option>)}
      </select>
    </label>
    <label className="grid min-w-0 gap-2 text-sm font-medium">Aiosell rate plan
      <select name="plan" value={plan} onChange={event => setPlan(event.target.value)} disabled={!selectedRoom?.rateplans.length}>
        <option value="">Select plan to compare rates</option>
        {selectedRoom?.rateplans.map(item => <option key={item.rateplan_id} value={item.rateplan_id}>
          {item.rateplan_name} · {item.occupancy} {item.occupancy === 1 ? "guest" : "guests"} · {item.rateplan_id}
        </option>)}
      </select>
    </label>
  </>;
}
