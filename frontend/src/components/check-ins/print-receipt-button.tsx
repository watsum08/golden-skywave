"use client";

import { Button } from "@/components/ui/button";

export function PrintReceiptButton() {
  return (
    <Button
      type="button"
      onClick={() => window.print()}
    >
      Browser print
    </Button>
  );
}
