"use client";

import { useEffect } from "react";

export function AutoPrintReceipt({ shouldPrint }: { shouldPrint: boolean }) {
  useEffect(() => {
    if (!shouldPrint) {
      return;
    }

    let cancelled = false;
    const print = async () => {
      const images = document.querySelectorAll<HTMLImageElement>("[data-printable-receipt] img");
      await Promise.allSettled([document.fonts.ready, ...Array.from(images, image => image.decode())]);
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
