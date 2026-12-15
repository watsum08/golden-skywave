"use client";

import { useState } from "react";
import { Download, LoaderCircle, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { downloadSalesReport } from "./sales-report-pdf";

export function SalesExportButtons({ date, reportId }: { date: string; reportId: string }) {
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState("");

  async function download() {
    const report = document.getElementById(reportId);
    if (!report) return;
    setDownloading(true);
    setError("");
    try {
      await downloadSalesReport(report, date);
    } catch {
      setError("The PDF could not be downloaded. Try again or use Print.");
    } finally {
      setDownloading(false);
    }
  }

  return <div className="space-y-2 print:hidden">
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" onClick={() => window.print()}><Printer aria-hidden="true" /> Print</Button>
      <Button type="button" variant="outline" onClick={download} disabled={downloading} aria-busy={downloading}>
        {downloading ? <LoaderCircle aria-hidden="true" className="motion-safe:animate-spin" /> : <Download aria-hidden="true" />}
        {downloading ? "Preparing PDF…" : "Download PDF"}
      </Button>
    </div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </div>;
}
