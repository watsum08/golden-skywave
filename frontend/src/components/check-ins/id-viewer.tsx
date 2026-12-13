"use client";

import { useEffect, useRef, useState } from "react";
import { Eye, EyeOff, RotateCw, X, ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Side } from "@/lib/id-documents";

type Context =
  | { kind: "upload"; token: string }
  | { kind: "selection"; version: string; until: number; proof: string }
  | { kind: "stay"; stay: string }
  | { kind: "review" };

async function uploadPhoto(token: string, side: "front" | "back", signal: AbortSignal) {
  const response = await fetch("/api/id-upload-sessions/" + encodeURIComponent(token) + "/image/" + side,
    { cache: "no-store", signal, headers: { "X-PMS-View": "1" } });
  if (!response.ok) throw new Error("Preview unavailable");
  return response.blob();
}

// Only freshly received uploads appear inline. Retained IDs still require an explicit view.
export function UploadPreview({ token, documentKind }: { token: string; documentKind: Side }) {
  const [visible, setVisible] = useState(true);
  const [images, setImages] = useState<Partial<Record<"front" | "back", string>>>({});
  const [seconds, setSeconds] = useState(30);
  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    const urls: string[] = [];
    const until = Date.now() + 30000;
    function hide() {
      controller.abort();
      setVisible(false);
      setImages({});
    }
    function tick() {
      const left = Math.ceil((until - Date.now()) / 1000);
      if (document.hidden || left <= 0) hide();
      else setSeconds(left);
    }
    tick();
    if (controller.signal.aborted) return;
    const timer = window.setInterval(tick, 500);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("pagehide", hide);
    window.addEventListener("beforeprint", hide);
    for (const side of ["front", "back"] as const) {
      uploadPhoto(token, side, controller.signal).then(blob => {
        if (controller.signal.aborted || Date.now() >= until) return;
        const url = URL.createObjectURL(blob);
        urls.push(url);
        setImages(previous => ({ ...previous, [side]: url }));
      }).catch(() => {
        if (!controller.signal.aborted) setImages(previous => ({ ...previous, [side]: "" }));
      });
    }
    return () => {
      controller.abort();
      urls.forEach(url => URL.revokeObjectURL(url));
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("beforeprint", hide);
    };
  }, [token, visible]);

  const label = documentKind === "senior" ? "Senior Citizen ID" : "primary ID";
  return <div className="w-full space-y-2 print:hidden">
    {visible && <div className="grid gap-3 sm:grid-cols-2" onContextMenu={e => e.preventDefault()}>
      {(["front", "back"] as const).map(side => (
        <figure key={side} className="min-w-0">
          <figcaption className="mb-1 font-medium capitalize">{side}</figcaption>
          <div className="grid aspect-[1.6] place-items-center overflow-hidden rounded-lg border bg-background text-muted-foreground">
            {images[side] ? <img src={images[side]} alt={side + " of uploaded " + label}
              draggable={false} className="size-full min-h-0 min-w-0 select-none object-contain" /> :
              <span role="status">{images[side] === "" ? "Preview unavailable" : "Loading photo…"}</span>}
          </div>
        </figure>
      ))}
    </div>}
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      {visible && <Button type="button" size="sm" variant="ghost"
        onClick={() => { setVisible(false); setImages({}); }}>
        <EyeOff /> Hide photos ({seconds}s)
      </Button>}
      <IdViewer documentKind={documentKind} context={{ kind: "upload", token }} />
      <span>Access logged</span>
    </div>
  </div>;
}

export function IdViewer({ guest, context, documentKind = "primary" }: {
  guest?: string; context: Context; documentKind?: Side;
}) {
  const label = documentKind === "senior" ? "Senior Citizen ID" : "Primary ID";
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef<AbortController | null>(null);
  const image = useRef("");
  const [url, setUrl] = useState("");
  const [side, setSide] = useState<"front" | "back">("front");
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState("");
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [seconds, setSeconds] = useState(30);
  const [viewing, setViewing] = useState(false);
  const deadline = useRef(0);

  function clear() {
    pending.current?.abort();
    if (image.current) URL.revokeObjectURL(image.current);
    image.current = "";
  }
  function close() {
    clear();
    dialog.current?.close();
    setUrl("");
    setMessage("");
    setReason("");
    setViewing(false);
    deadline.current = 0;
  }

  useEffect(() => {
    function tick() {
      if (!deadline.current) return;
      const left = Math.ceil((deadline.current - Date.now()) / 1000);
      if (left <= 0 || document.hidden) close();
      else setSeconds(left);
    }
    const timer = setInterval(tick, 500);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("pagehide", close);
    window.addEventListener("beforeprint", close);
    return () => {
      clear();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("pagehide", close);
      window.removeEventListener("beforeprint", close);
    };
  }, []);

  async function load(next: "front" | "back") {
    clear();
    const controller = pending.current = new AbortController();
    if (!deadline.current) deadline.current = Date.now() + 30000;
    setViewing(true);
    setSide(next);
    setZoom(1);
    setRotation(0);
    setUrl("");
    setMessage("Loading ID…");
    try {
      let blob: Blob;
      if (context.kind === "upload") {
        blob = await uploadPhoto(context.token, next, controller.signal);
      } else {
        const response = await fetch("/api/id-view", {
          method: "POST", cache: "no-store", signal: controller.signal,
          headers: { "Content-Type": "application/json", "X-PMS-View": "1" },
          body: JSON.stringify({ guest, documentKind, side: next, context: { ...context, reason } }),
        });
        if (!response.ok) throw new Error();
        blob = await response.blob();
      }
      if (controller.signal.aborted || Date.now() >= deadline.current) return;
      image.current = URL.createObjectURL(blob);
      setUrl(image.current);
      setMessage("");
    } catch {
      if (!controller.signal.aborted) setMessage("ID unavailable. Check your access and the guest’s current ID status.");
    }
  }

  return <>
    <Button type="button" size="sm" variant="outline" className="my-1 print:hidden"
      onClick={() => {
        setSeconds(30);
        dialog.current?.showModal();
        if (context.kind !== "review") void load("front");
      }}>
      <Eye aria-hidden /> {documentKind === "senior" ? "View senior ID" : "View ID"}
    </Button>
    <dialog ref={dialog} aria-label={label + " verification"} onCancel={close}
      className="fixed inset-0 m-auto w-[94vw] max-w-3xl rounded-xl border bg-card p-4 text-foreground shadow-xl backdrop:bg-black/80 print:hidden">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">{context.kind === "upload" && "New upload · "}{label} · Access logged</h2>
        <Button type="button" variant="ghost" aria-label="Close ID" onClick={close}><X /></Button>
      </div>
      {context.kind === "review" && !viewing ?
        <div className="mt-3 space-y-4">
          <label>Reason for access<select value={reason} onChange={e => setReason(e.target.value)}>
            <option value="">Select a reason</option>
            <option>Identity discrepancy</option><option>Documented incident</option><option>Guest request</option>
          </select></label>
          <Button type="button" disabled={!reason} onClick={() => load("front")}>Open ID</Button>
        </div> :
        <>
          <div className="my-3 flex flex-wrap items-center gap-2">
            {(["front", "back"] as const).map(s =>
              <Button key={s} type="button" size="sm" variant={side === s ? "default" : "outline"}
                onClick={() => load(s)}>{s === "front" ? "Front" : "Back"}</Button>)}
            <Button type="button" variant="outline" size="icon" aria-label="Zoom out" onClick={() => setZoom(z => Math.max(1, z - 0.5))}><ZoomOut /></Button>
            <Button type="button" variant="outline" size="icon" aria-label="Zoom in" onClick={() => setZoom(z => Math.min(3, z + 0.5))}><ZoomIn /></Button>
            <Button type="button" variant="outline" size="icon" aria-label="Rotate" onClick={() => setRotation(r => r + 90)}><RotateCw /></Button>
            <span className="ml-auto text-sm text-muted-foreground">Closes in {seconds}s</span>
          </div>
          <div className="h-[55vh] overflow-auto rounded-lg bg-background" onContextMenu={e => e.preventDefault()}>
            {message && <p role="status" className="whitespace-normal p-5">{message}</p>}
            {url && <div className="grid place-items-center" style={{ width: zoom * 100 + "%", height: zoom * 100 + "%" }}>
              <img src={url} draggable={false} alt={side + " of " + label}
                className="size-full min-h-0 min-w-0 select-none object-contain"
                style={{ transform: "rotate(" + rotation + "deg) " + (rotation % 180 ? "scale(0.72)" : "") }} />
            </div>}
          </div>
        </>}
    </dialog>
  </>;
}
