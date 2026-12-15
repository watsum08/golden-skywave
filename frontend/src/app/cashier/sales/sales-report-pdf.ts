function printableText(element: HTMLElement) {
  const value = element.querySelector("[data-pdf-value]")?.textContent ?? element.innerText;
  return value.replace(/\s+/g, " ").replace(/₱/g, "PHP ").trim();
}

export async function downloadSalesReport(report: HTMLElement, date: string) {
  // Capture the rendered report before loading the PDF libraries or switching days.
  const details = Array.from(report.querySelectorAll<HTMLElement>("[data-pdf-detail]"), printableText);
  const summary = Array.from(report.querySelectorAll<HTMLElement>("[data-pdf-summary] dt, [data-pdf-summary] dd"), printableText);
  const sections = Array.from(report.querySelectorAll<HTMLElement>("[data-pdf-section]"), section => {
    const table = section.querySelector("table");
    return {
      title: section.querySelector("h2")?.textContent?.trim() ?? "",
      notes: Array.from(section.querySelectorAll<HTMLElement>("p, [data-pdf-note]"), printableText),
      head: Array.from(table?.tHead?.rows ?? [], row => Array.from(row.cells, printableText)),
      body: Array.from(table?.tBodies ?? []).flatMap(body => Array.from(body.rows, row => Array.from(row.cells, printableText))),
    };
  });

  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const pdf = new jsPDF({ orientation: "portrait", format: "a4", unit: "mm", compress: true });
  pdf.setProperties({ title: `Daily Sales & VAT - ${date}`, author: "Golden Sky Wave" });
  const margin = 11;
  const width = pdf.internal.pageSize.getWidth();
  const height = pdf.internal.pageSize.getHeight();
  let y = margin;
  function text(value: string, size: number, bold = false) {
    pdf.setFont("helvetica", bold ? "bold" : "normal");
    pdf.setFontSize(size);
    pdf.setTextColor(33, 43, 54);
    const lines = pdf.splitTextToSize(value, width - margin * 2) as string[];
    pdf.text(lines, margin, y, { baseline: "top" });
    y += lines.length * size * 0.43 + 1;
  }

  function drawTable(head: string[][], body: string[][]) {
    autoTable(pdf, {
      head, body, startY: y, margin, theme: "striped", showHead: "everyPage", rowPageBreak: "avoid",
      styles: { fontSize: 9, cellPadding: 1.7, textColor: [33, 43, 54], overflow: "linebreak" },
      headStyles: { fillColor: [34, 43, 53], textColor: 255 },
      alternateRowStyles: { fillColor: [244, 246, 248] },
      didParseCell: ({ cell, section }) => {
        if (section === "body" && /^-?PHP /.test(String(cell.raw))) cell.styles.halign = "right";
      },
    });
    y = (pdf as typeof pdf & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 5;
  }

  text("Golden Sky Wave", 10, true);
  text("Daily Sales & VAT", 19, true);
  for (const detail of details) text(detail, 10);
  y += 2;
  drawTable([summary.filter((_, i) => i % 2 === 0)], [summary.filter((_, i) => i % 2 === 1)]);

  for (const { title, notes, head, body } of sections) {
    const minimumHeight = 10 + notes.length * 7 + (head.length ? 17 : 0);
    if (y + minimumHeight > height - margin) {
      pdf.addPage();
      y = margin;
    }
    text(title, 13, true);
    for (const note of notes) text(note, 9);
    if (head.length) drawTable(head, body);
    else y += 4;
  }

  const pages = pdf.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    pdf.setPage(page);
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(9);
    pdf.setTextColor(77, 91, 104);
    pdf.text(`Golden Sky Wave | Daily Sales & VAT | ${date}`, margin, height - 7);
    pdf.text(`${page} / ${pages}`, width - margin, height - 7, { align: "right" });
  }
  pdf.save(`golden-sky-wave-sales-vat-${date}.pdf`);
}
