"use client";

import { useState } from "react";
import { LoaderCircle, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";

export function PrintReceiptButton({ receiptHref, size }: { receiptHref?: string; size?: "sm" }) {
  const [request, setRequest] = useState(0);
  const [printing, setPrinting] = useState(false);
  const [error, setError] = useState("");

  async function printFrame(frame: HTMLIFrameElement) {
    try {
      const frameWindow = frame.contentWindow;
      const printable = frame.contentDocument?.querySelector("[data-printable-receipt]");
      if (!frameWindow || !printable) throw new Error("Receipt did not load");
      await Promise.allSettled([
        printable.ownerDocument.fonts.ready,
        ...Array.from(printable.querySelectorAll("img"), image => image.decode()),
      ]);
      if (frame.isConnected) frameWindow.print();
    } catch {
      setError("Could not load the receipt for printing. Try opening View receipt.");
    } finally {
      setPrinting(false);
    }
  }

  return (
    <>
      <Button type="button" variant="outline" size={size} disabled={printing} aria-busy={printing} onClick={() => {
        if (!receiptHref) {
          window.print();
          return;
        }
        setError("");
        setPrinting(true);
        setRequest(current => current + 1);
      }}>
        {printing ? <LoaderCircle className="motion-safe:animate-spin" aria-hidden /> : <Printer aria-hidden />}
        Print / Download PDF
      </Button>
      {receiptHref && request > 0 && (
        <iframe key={request} src={receiptHref + "?print=frame"} title="Receipt print document"
          aria-hidden="true" tabIndex={-1} className="pointer-events-none fixed top-0 left-0 size-px opacity-0 print:hidden"
          onLoad={event => void printFrame(event.currentTarget)} />
      )}
      {error && <p role="alert" className="w-full text-sm text-destructive">{error}</p>}
    </>
  );
}
