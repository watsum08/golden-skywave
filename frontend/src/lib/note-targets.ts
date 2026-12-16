export const noteTargets = {
  stay: { label: "Stay notes", route: "/check-ins/", field: "checkInId", event: "STAY_NOTE_ADDED" },
  guest: { label: "Guest notes", route: "/guests/", field: "guestId", event: "GUEST_NOTE_ADDED", removalEvent: "GUEST_NOTE_REMOVED" },
  room: { label: "Room notes", route: "/rooms/", field: "roomId", event: "ROOM_NOTE_ADDED", removalEvent: "ROOM_NOTE_REMOVED" },
} as const;

export type NoteTarget = keyof typeof noteTargets;

export function notesPath(kind: NoteTarget, id: string) {
  return noteTargets[kind].route + encodeURIComponent(id);
}
