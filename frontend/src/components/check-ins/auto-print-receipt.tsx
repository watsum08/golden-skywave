"use client";

import { useEffect } from "react";

export function AutoPrintReceipt({ shouldPrint }: { shouldPrint: boolean }) {
  useEffect(() => {
    if (!shouldPrint) {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      window.print();
    }, 300);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [shouldPrint]);

  return null;
}
