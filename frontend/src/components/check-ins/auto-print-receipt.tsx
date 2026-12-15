"use client";

import { useEffect } from "react";

export function AutoPrintReceipt({ shouldPrint }: { shouldPrint: boolean }) {
  useEffect(() => {
    if (!shouldPrint) {
      return;
    }

    let cancelled = false;
    const print = async () => {
      const image = document.querySelector<HTMLImageElement>("[data-receipt-image]");
      if (image) {
        try {
          await image.decode();
        } catch {
          return;
        }
      }
      if (!cancelled) window.print();
    };
    const timeoutId = window.setTimeout(() => void print(), 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, [shouldPrint]);

  return null;
}
