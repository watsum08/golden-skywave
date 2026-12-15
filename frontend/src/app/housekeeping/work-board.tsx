"use client";

import { useActionState, useState, type ReactNode } from "react";
import { Brush, CheckCheck, ClipboardCheck, Clock3, Plus, Wrench } from "lucide-react";
import type { CleaningStage } from "@prisma/client";
import { Button } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { stages } from "@/lib/housekeeping";
import { updateHousekeeping } from "./actions";

type Room = { id: string; number: string; name: string | null; status: string; priority: boolean; units: number[] };
type Worker = { id: string; firstName: string; lastName: string };
type Task = {
  id: string; stage: CleaningStage; roomId: string; bed: number; version: number;
  name: string | null; assignee: string | null; queued: string;
  started: string | null; finished: string | null; ready: string | null;
};
type Issue = { id: string; roomId: string; blocks: boolean; photo: boolean; reporter: string; when: string; note: string };
type Props = {
  rooms: Room[]; issues: Issue[]; workers: Worker[]; employee: string; desk: boolean; tasks: Task[]; initialRoom?: string; maintenance?: boolean;
};
const columns = [
  { key: "NEEDED", icon: Clock3, color: "text-orange-300" },
  { key: "CLEANING", icon: Brush, color: "text-sky-300" },
  { key: "INSPECTION", icon: ClipboardCheck, color: "text-primary" },
  { key: "READY", icon: CheckCheck, color: "text-teal-300" },
] as const;

function TaskForm({ item, children }: { item: Task | Issue; children: ReactNode }) {
  const [error, action] = useActionState(updateHousekeeping, "");
  return <form action={action} className="flex flex-wrap items-center gap-2">
    <input type="hidden" name="roomId" value={item.roomId} />
    <input type="hidden" name="itemId" value={item.id} />
    {"version" in item && <input type="hidden" name="version" value={item.version} />}
    {children}
    {error && <p className="w-full text-sm text-destructive" role="alert">{error}</p>}
  </form>;
}

function Action({ value, label, secondary = false, disabled }: { value: string; label: string; secondary?: boolean; disabled?: boolean }) {
  return <SubmitButton name="operation" value={value} pendingLabel="Saving…" variant={secondary ? "outline" : "default"} disabled={disabled}>
    {label}
  </SubmitButton>;
}

function DeskCleaningStart({ item, workers }: { item: Task; workers: Worker[] }) {
  const [worker, setWorker] = useState(workers.some(person => person.id === item.assignee) ? item.assignee ?? "" : "");
  return <TaskForm item={item}>
    <label className="grid w-full gap-2 text-sm font-medium">
      Housekeeper
      <select aria-label="Assign housekeeper" name="assignee" value={worker} onChange={event => setWorker(event.target.value)}>
        <option value="">Select housekeeper</option>
        {workers.map(person => <option key={person.id} value={person.id}>{person.firstName} {person.lastName}</option>)}
      </select>
    </label>
    {workers.length ? (
      <>
        <Action value="start" label="Start cleaning" disabled={!worker} />
        <Action value="assign" label="Assign only" secondary disabled={worker === (item.assignee ?? "")} />
      </>
    ) : <p className="text-xs text-muted-foreground">An admin can add a housekeeper to the staff roster.</p>}
  </TaskForm>;
}

async function compressPhoto(file: File) {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob =>
      blob ? resolve(blob) : reject(), "image/jpeg", 0.76));
  } finally {
    bitmap.close();
  }
}

function NewItem({ rooms, initial, report, done }: {
  rooms: Room[]; initial: string; report: boolean; done: (id: string) => void;
}) {
  const [selected, select] = useState(report || rooms.some(r => r.id === initial && r.units.length) ? initial : "");
  const room = rooms.find(r => r.id === selected);
  const [note, setNote] = useState("");
  const [error, submit] = useActionState(async (_: string, form: FormData) => {
    const photo = form.get("photo");
    if (photo instanceof File && photo.size) {
      try { form.set("photo", await compressPhoto(photo), "issue.jpg"); }
      catch { return "Choose another image or submit without a photo."; }
    }
    const message = await updateHousekeeping("", form);
    if (!message) done(String(form.get("roomId")));
    return message;
  }, "");
  return <form action={submit} className="mb-5 grid gap-4 rounded-xl border border-primary/50 bg-card p-5 text-sm">
    <h2 className="text-lg font-semibold">{report ? "Report a maintenance issue" : "Request cleaning"}</h2>
    <div className="flex flex-wrap gap-3">
      <label>Room<select name="roomId" required value={selected} onChange={e => select(e.target.value)}>
        <option value="" disabled>Choose room</option>
        {rooms.map(r => <option key={r.id} value={r.id} disabled={!report && !r.units.length}>
          {r.number} · {r.name}
        </option>)}
      </select></label>
      {!report && room && (room.units[0] === 0 ? <input type="hidden" name="bed" value="0" /> :
        <label>Bed<select key={room.id} required name="bed">{room.units.map(n => <option key={n} value={n}>Bed {n}</option>)}</select></label>)}
    </div>
    {report ? <>
      <label>Problem<textarea required name="note" maxLength={600} rows={3} value={note} onChange={e => setNote(e.target.value)}
        placeholder="Describe the issue and its location" className="block w-full rounded-lg border bg-background p-3" /></label>
      <label>Optional photo<input type="file" name="photo" accept="image/*" className="mt-1 block w-full file:mr-3 file:rounded-lg file:bg-muted file:px-3 file:py-2" /></label>
      <p className="text-muted-foreground">Keep guests, documents and personal items out of the report. Reception can block the room if needed.</p>
    </> : <p className="text-muted-foreground">Only vacant rooms and beds can be queued. They will be held until approved.</p>}
    <div><Action value={report ? "report" : "request"} label={report ? "Send report" : "Add to queue"} /></div>
    {error && <p role="alert" className="text-destructive">{error}</p>}
  </form>;
}

export function WorkBoard({ rooms, tasks, workers, employee, desk, issues, initialRoom, maintenance }: Props) {
  const [floor, setFloor] = useState("");
  const [roomId, setRoom] = useState(rooms.find(r => r.id === initialRoom)?.id ?? "");
  const [filter, setFilter] = useState<CleaningStage | "OPEN" | "ISSUES">(maintenance ? "ISSUES" : "OPEN");
  const [mine, setMine] = useState(false);
  const [panel, setPanel] = useState<"report" | "request" | null>(null);
  const floors = [...new Set(rooms.map(r => r.number[0]))].sort();
  const byId = new Map(rooms.map(r => [r.id, r]));
  const inScope = (id: string) => (!roomId || id === roomId) && (!floor || byId.get(id)?.number.startsWith(floor));
  const scoped = tasks.filter(t => byId.has(t.roomId) && inScope(t.roomId) && (!mine || t.assignee === employee));
  const repairs = issues.filter(i => byId.has(i.roomId) && inScope(i.roomId));
  const visible = scoped.filter(t => filter === "OPEN" ? t.stage !== "READY" : filter === t.stage)
    .sort((a, b) => Number(byId.get(b.roomId)!.priority) - Number(byId.get(a.roomId)!.priority));
  const pick = (id: string) => {
    setRoom(id); setFloor(""); setMine(false);
    setFilter(panel === "report" ? "ISSUES" : "OPEN");
    setPanel(null);
  };
  return <>
    <div className="mb-5 grid grid-cols-2 gap-2 lg:grid-cols-4">
      {columns.map(({ key, icon: Icon, color }) => <button key={key} type="button"
        className="rounded-xl border bg-card p-4 text-left transition-colors hover:border-primary/60 aria-pressed:border-primary"
        aria-pressed={filter === key} onClick={() => setFilter(filter === key ? "OPEN" : key)}>
        <span className={"flex items-center justify-between text-2xl font-semibold " + color}>
          {scoped.filter(t => t.stage === key).length}<Icon className="size-5" />
        </span>
        <span className="text-sm">{key === "READY" ? "Ready today" : stages[key]}</span>
      </button>)}
    </div>
    <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
      <Button variant={filter === "OPEN" ? "default" : "outline"} onClick={() => setFilter("OPEN")}>Open tasks</Button>
      <Button variant={filter === "ISSUES" ? "default" : "outline"} onClick={() => setFilter("ISSUES")}>
        <Wrench /> Maintenance ({repairs.length})
      </Button>
      <select aria-label="Floor" className="w-auto" value={floor} onChange={e => { setFloor(e.target.value); setRoom(""); }}>
        <option value="">All floors</option>
        {floors.map(n => <option value={n} key={n}>Floor {n}</option>)}
      </select>
      <select aria-label="Room" className="w-auto" value={roomId} onChange={e => setRoom(e.target.value)}>
        <option value="">All rooms</option>
        {rooms.filter(r => !floor || r.number.startsWith(floor)).map(r => <option key={r.id} value={r.id}>Room {r.number}</option>)}
      </select>
      {filter !== "ISSUES" && <label className="flex items-center gap-2 p-2"><input type="checkbox" checked={mine}
        onChange={e => setMine(e.target.checked)} />My tasks</label>}
      <div className="ml-auto flex flex-wrap gap-2">
        {desk && <Button variant="outline" onClick={() => setPanel(panel === "request" ? null : "request")}>
          <Plus /> {panel === "request" ? "Cancel" : "Request cleaning"}
        </Button>}
        <Button variant="outline" onClick={() => setPanel(panel === "report" ? null : "report")}>
          {panel === "report" ? "Cancel" : "Report issue"}
        </Button>
      </div>
    </div>
    {panel && <NewItem key={panel + roomId} rooms={rooms} initial={roomId} report={panel === "report"} done={pick} />}
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {filter === "ISSUES" ? repairs.map(i => {
        const room = byId.get(i.roomId)!;
        return <article key={i.id} className="space-y-3 rounded-xl border bg-card p-5">
          <h2 className="text-xl font-semibold">Room {room.number} {i.blocks && <span className="text-sm text-destructive"> · Blocked</span>}</h2>
          <p className="text-xs text-muted-foreground">{i.when} · {i.reporter}</p>
          <p className="whitespace-pre-wrap break-words">{i.note}</p>
          {i.photo && <details><summary className="cursor-pointer text-primary">View photo</summary>
            <img loading="lazy" src={"/api/housekeeping/" + i.id + "/photo"} alt={"Maintenance issue in " + room.number} className="mt-2 w-full rounded-lg" /></details>}
          {desk && <>
            {!["MAINTENANCE", "OUT_OF_ORDER"].includes(room.status) && <TaskForm item={i}>
              <Action value="block" label="Block whole room" secondary />
            </TaskForm>}
            <details className="space-y-2">
              <summary className="cursor-pointer text-sm font-medium text-primary">Resolve issue</summary>
              <TaskForm item={i}>
                <label className="grid w-full gap-2 text-sm">Fix note (optional)
                  <textarea name="note" maxLength={600} rows={2} className="w-full rounded-lg border bg-background p-2"
                    placeholder="What was fixed or who handled it?" />
                </label>
                <Action value="resolve" label="Mark resolved" />
              </TaskForm>
            </details>
          </>}
        </article>;
      }) : visible.map(t => {
        const room = byId.get(t.roomId)!;
        const own = !t.assignee || t.assignee === employee;
        return <article key={t.id + t.version} className="space-y-4 rounded-xl border bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <h2 className="text-2xl font-bold">{room.number}{t.bed > 0 && " · Bed " + t.bed}</h2>
            {room.priority && !t.ready && <span className="rounded-md bg-primary/10 px-2 py-1 text-xs font-semibold text-primary">Arrival today</span>}
          </div>
          <div className="space-y-1 text-sm">
            <p className={columns.find(c => c.key === t.stage)?.color}>{stages[t.stage]} · {room.name}</p>
            <p>{t.name ? "Housekeeper · " + t.name : "No housekeeper assigned"}</p>
            <p className="text-xs text-muted-foreground">Queued {t.queued}{t.started && " · Started " + t.started}
              {t.finished && " · Finished " + t.finished}{t.ready && " · Approved " + t.ready}</p>
            {["MAINTENANCE", "OUT_OF_ORDER"].includes(room.status) && <p className="text-destructive">Room blocked separately</p>}
          </div>
          {t.stage === "NEEDED" && desk && <DeskCleaningStart item={t} workers={workers} />}
          {t.stage === "NEEDED" && !desk && own && <TaskForm item={t}><Action value="start" label="Start cleaning" /></TaskForm>}
          {t.stage === "CLEANING" && (desk || own) && <TaskForm item={t}>
            <Action value="finish" label={desk ? "Mark cleaning finished" : "Finish cleaning"} />
          </TaskForm>}
          {t.stage === "CLEANING" && desk && <details className="space-y-2">
            <summary className="cursor-pointer text-sm text-muted-foreground">Reassign cleaning</summary>
            <TaskForm item={t}>
              <label className="grid w-full gap-2 text-sm">
                New housekeeper
                <select name="assignee" defaultValue={t.assignee ?? ""}>
                  <option value="">Unassigned</option>
                  {workers.map(person => <option key={person.id} value={person.id}>{person.firstName} {person.lastName}</option>)}
                </select>
              </label>
              <Action value="assign" label="Reassign and reset start" secondary />
            </TaskForm>
          </details>}
          {t.stage === "INSPECTION" && desk && <TaskForm item={t}>
            <Action value="approve" label="Approve cleaning" />
            <Action value="return" label="Send back" secondary />
          </TaskForm>}
        </article>;
      })}
    </div>
    {!(filter === "ISSUES" ? repairs.length : visible.length) && (
      <div className="rounded-xl border border-dashed bg-card/40 p-10 text-center">
        <CheckCheck className="mx-auto mb-3 text-primary" />
        <p className="font-semibold">{filter === "ISSUES" ? "No open issues" : "No matching tasks"}</p>
        <p className="mt-1 text-sm text-muted-foreground">{filter === "OPEN" && !floor && !roomId && !mine ?
          "When a guest checks out, their room or bed will appear here." : "Try another floor, room or status."}</p>
        {(floor || roomId || filter !== "OPEN" || mine) && <Button variant="link" onClick={() => {
          setRoom(""); setFloor(""); setFilter("OPEN"); setMine(false);
        }}>Show all open tasks</Button>}
      </div>
    )}
  </>;
}
