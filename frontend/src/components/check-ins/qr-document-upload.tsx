"use client";

import { useEffect, useRef, useState } from "react";
import { CircleCheck, QrCode } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { Button } from "@/components/ui/button";
import { receptionUploadOrigin } from "@/lib/reception-upload-origin";

const documents = {
  gcash: {
    api: "/api/gcash-proofs", phone: "/gcash-proof", label: "GCash proof of payment *",
    scan: "Scan with a phone and take a clear photo of the GCash receipt.",
    prompt: "Generate a QR code to take a photo of the GCash receipt with a phone.",
    received: "Receipt photo received", alt: "Uploaded GCash transaction receipt",
    referenceField: "gcashProofId",
  },
  signedForm: {
    api: "/api/signed-check-in-forms", phone: "/signed-check-in-form", label: "Signed check-in form",
    scan: "Scan with a phone and photograph the whole signed page.",
    prompt: "Generate a QR code when the guest’s signed paper form is ready to photograph.",
    received: "Signed form uploaded", alt: "Signed check-in form",
    referenceField: null,
  },
};

export function QrDocumentUpload({ kind, checkInId, uploadedId, onUploaded, disabled }: {
  kind: keyof typeof documents;
  checkInId: string;
  uploadedId: string;
  onUploaded: (id: string) => void;
  disabled: boolean;
}) {
  const { api, phone, label, scan, prompt, received, alt, referenceField } = documents[kind];
  const [session, setSession] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => request.current?.abort(), []);

  async function start() {
    request.current?.abort();
    const controller = request.current = new AbortController();
    const { signal } = controller;
    onUploaded("");
    setSession("");
    setMessage("");
    setBusy(true);
    try {
      const created = await fetch(api + "/new", {
        method: "POST", signal, headers: { "Content-Type": "application/json", "X-PMS-Upload": "1" },
        body: JSON.stringify({ checkInId }),
      });
      const draft = await created.json();
      if (!created.ok || typeof draft.id !== "string") throw new Error(draft.error || "Could not start the upload.");
      if (!signal.aborted) setSession(draft.id);
    } catch (error) {
      if (!signal.aborted) setMessage(error instanceof Error ? error.message : "Could not generate a QR code.");
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    if (!session || uploadedId || disabled) return;
    const controller = new AbortController();
    let timer: number;
    async function poll() {
      try {
        const status = await fetch(api + "/" + encodeURIComponent(session), {
          signal: controller.signal, cache: "no-store",
        });
        const result = await status.json();
        if (controller.signal.aborted) return;
        if (status.ok && result.uploaded) {
          setMessage("");
          onUploaded(session);
          return;
        }
        if (status.status === 404 || status.status === 403) {
          setSession("");
          setMessage(status.status === 404 ? "This QR link is no longer available. Generate a new one." : "Sign in again to check the upload.");
          return;
        }
        if (!status.ok) throw new Error();
        setMessage("");
      } catch {
        if (controller.signal.aborted) return;
        setMessage("Could not check the upload yet. Retrying…");
      }
      timer = window.setTimeout(poll, 1500);
    }
    void poll();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [api, session, uploadedId, disabled, onUploaded]);

  const qrUrl = session && !uploadedId ? receptionUploadOrigin() + phone + "/" + encodeURIComponent(session) : "";
  const imageUrl = uploadedId ? api + "/" + encodeURIComponent(uploadedId) + "?image=1" : "";

  return (
    <fieldset className="space-y-3 rounded-lg border p-4 print:hidden">
      <legend className="px-1 font-semibold">{label}</legend>
      {referenceField && <input type="hidden" name={referenceField} value={uploadedId} />}
      {imageUrl ? (
        <figure className="space-y-3 rounded-lg border bg-background/50 p-3">
          <figcaption className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span role="status" className="inline-flex items-center gap-2 font-medium text-emerald-300">
              <CircleCheck aria-hidden="true" className="size-4" /> {received}
            </span>
            <a className="text-primary underline underline-offset-4" href={imageUrl} target="_blank" rel="noreferrer">
              View full-size photo
            </a>
          </figcaption>
          {/* The original image endpoint requires the current staff session. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={imageUrl} alt={alt} draggable={false}
            className="mx-auto max-h-[28rem] max-w-full rounded-md object-contain" />
          <Button type="button" size="sm" variant="outline" disabled={busy || disabled} onClick={start}>
            <QrCode aria-hidden="true" /> Replace photo
          </Button>
        </figure>
      ) : (
        <div className="grid items-center gap-4 rounded-lg border bg-background/50 p-4 sm:grid-cols-[1fr_auto]">
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              {qrUrl ? scan : prompt}
            </p>
            <Button type="button" size="sm" variant={qrUrl ? "outline" : "default"}
              disabled={busy || disabled} aria-busy={busy} onClick={start}>
              <QrCode aria-hidden="true" /> {busy ? "Generating…" : qrUrl ? "Generate new QR" : "Generate QR code"}
            </Button>
            {qrUrl && !message && <p role="status" className="text-xs text-muted-foreground">Waiting for the photo…</p>}
          </div>
          {qrUrl && <div className="mx-auto w-fit max-w-full rounded-lg bg-white p-4 [&_svg]:h-auto [&_svg]:max-w-full">
            <QRCodeSVG value={qrUrl} size={200} title={"Scan to upload " + alt.toLowerCase()} />
          </div>}
        </div>
      )}
      {message && <p role="status" className="text-sm text-destructive">{message}</p>}
    </fieldset>
  );
}
