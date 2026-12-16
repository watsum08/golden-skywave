import path from "node:path";
import sharp from "sharp";
import QRCode from "qrcode";
import type { loadReceipt } from "./receipts";
import { isOtaPrepayment, paymentLabels } from "./payment-methods";
import { depositReference, depositTerms } from "./deposit-acknowledgment";
import { summarizeReceipt } from "./receipt-summary";

export type ThermalReceipt = NonNullable<Awaited<ReturnType<typeof loadReceipt>>>;

const width = 576;
const bodyWidth = 500;
const side = (width - bodyWidth) / 2;
const website = "https://goldenskywave.com";
const init = Buffer.from([0x1b, 0x40]);
const cut = Buffer.from([0x1d, 0x56, 66, 0]);
const cebuTime = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Manila", year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
});
const date = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC", year: "numeric", month: "short", day: "numeric",
});
const amounts = new Intl.NumberFormat("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

type Font = "body" | "bold" | "brand" | "heading" | "small";
type Row = { kind: "text"; cells: string[]; font: Font; center?: boolean } |
  { kind: "rule" | "space" | "qr" };

function clean(text: string) {
  return text.replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim();
}

function wrap(value: string, columns = 46) {
  let text = clean(value);
  const lines: string[] = [];
  while (text.length > columns) {
    const at = text.lastIndexOf(" ", columns);
    const split = at > 0 ? at : columns;
    lines.push(text.slice(0, split));
    text = text.slice(split).trimStart();
  }
  return [...lines, text];
}

const pesos = (amount: { toFixed(digits: number): string }) => amounts.format(Number(amount.toFixed(2)));

function receiptLayout() {
  const rows: Row[] = [];
  const line = (text: string, font: Font = "body", center = false) =>
    wrap(text).forEach(cell => rows.push({ kind: "text", cells: [cell], font, center }));
  const pair = (label: string, value: string, font: Font = "body") =>
    rows.push({ kind: "text", cells: [label, value], font });
  const rule = () => rows.push({ kind: "rule" });
  const space = () => rows.push({ kind: "space" });

  line("GOLDEN SKY WAVE", "brand", true);
  line("C O N D O T E L", "bold", true);
  space();
  line("3351 Basak-Marigondon Rd.", "body", true);
  line("Lapu-Lapu City, Cebu", "body", true);
  rule();
  return { rows, line, pair, rule, space };
}

function receiptGuest(receipt: ThermalReceipt) {
  return (receipt.checkIn.guests.find(entry => entry.isPrimaryGuest) ?? receipt.checkIn.guests[0])?.guest;
}

export function receiptRows(receipt: ThermalReceipt, sample = false): Row[] {
  const prepaid = isOtaPrepayment(receipt.method);
  const corrected = receipt.status !== "PAID";
  const guest = receiptGuest(receipt);
  const { room, totalGuests } = receipt.checkIn;
  const { rows, line, pair, rule, space } = receiptLayout();
  line(prepaid ? "OTA PREPAYMENT ACKNOWLEDGMENT" : "PAYMENT RECEIPT", prepaid ? "bold" : "heading", true);
  line(sample ? "SAMPLE - NOT A TAX INVOICE" : "NOT A TAX INVOICE", "small", true);
  if (corrected) {
    line(receipt.status === "VOIDED" ? "VOIDED - ORIGINAL RECEIPT" : "REFUNDED - ORIGINAL RECEIPT", "bold", true);
    if (receipt.correction) line("Corrected " + cebuTime.format(receipt.correction.createdAt) + " Cebu", "small", true);
  }
  rule();
  line("Receipt No.: " + receipt.receiptNumber);
  line((prepaid ? "Recorded: " : "Date: ") + cebuTime.format(receipt.paidAt) + " Cebu");
  line((prepaid ? "Recorded by: " : "Cashier: ") + receipt.receivedBy.firstName + " " + receipt.receivedBy.lastName);
  if (guest) line("Guest: " + guest.firstName + " " + guest.lastName);
  rule();
  rows.push({ kind: "text", cells: ["Qty / Nights", "Rate", "Amount"], font: "bold" });
  for (const charge of receipt.folioLines) {
    rule();
    const lodging = charge.kind === "ROOM" || charge.kind === "EXTENSION";
    line(lodging ? (charge.kind === "ROOM" ? "Stay" : "Extra nights") + " - " +
      (room.name || room.type) + " (R" + room.roomNumber + ")" : charge.description, "bold");
    if (charge.startsOn && charge.endsOn) {
      line("Check-in:  " + date.format(charge.startsOn));
      line("Check-out: " + date.format(charge.endsOn));
    }
    if (lodging) line("Guests:    " + totalGuests);
    const unit = lodging ? room.type === "DORM" ? " bed night" : " night" : " unit";
    rows.push({ kind: "text", cells: [charge.quantity + unit + (charge.quantity === 1 ? "" : "s"),
      pesos(charge.unitPrice), pesos(charge.gross)], font: "body" });
    for (const [name, amount] of [
      ["Direct rate adjustment", charge.walkInDiscount], ["VAT removed", charge.vatRemoved],
      ["Senior discount", charge.seniorDiscount], ["PWD discount", charge.pwdDiscount],
    ] as const) if (amount.gt(0)) pair(name, "-" + pesos(amount));
    if (!charge.gross.eq(charge.amount)) pair("Net charge", pesos(charge.amount), "bold");
  }

  if (receipt.folioLines.length) {
    const summary = summarizeReceipt(receipt);
    rule();
    pair("Gross charges", pesos(summary.gross));
    for (const { label, amount } of summary.adjustments) pair(label, "-" + pesos(amount));
    if (summary.tax.length) {
      space();
      for (const { label, amount } of summary.tax) pair(label, pesos(amount));
    }
    if (summary.hasHistoricalCharges)
      line("Historical charge - VAT split unavailable", "small");
  }

  rule();
  pair(corrected ? "ORIGINAL AMOUNT" : prepaid ? "TOTAL PREPAID" : "TOTAL", "PHP " + pesos(receipt.amount), "heading");
  rule();
  line("Payment method: " + paymentLabels[receipt.method]);
  if (receipt.referenceNumber) line((prepaid ? "Booking reference: " : "Reference: ") + receipt.referenceNumber);
  if (receipt.cash) {
    pair(receipt.depositAmount ? "Cash tendered for stay" : "Cash tendered", amounts.format(Number(receipt.cash.tendered)));
    pair("Change", amounts.format(Number(receipt.cash.change)), "bold");
  }
  rule();
  line("Thank you for staying with us!", "bold", true);
  line("We hope to welcome you again.", "body", true);
  rows.push({ kind: "qr" });
  line("goldenskywave.com", "bold", true);
  line("Scan to visit our website", "small", true);
  space();
  line("THIS DOCUMENT IS NOT VALID FOR", "small", true);
  line("CLAIM OF INPUT TAX.", "small", true);
  return rows;
}

function depositRows(receipt: ThermalReceipt, amount: NonNullable<ThermalReceipt["depositAmount"]>, sample: boolean) {
  const guest = receiptGuest(receipt);
  const { room } = receipt.checkIn;
  const { rows, line, pair, rule, space } = receiptLayout();
  line("REFUNDABLE DEPOSIT", "heading", true);
  line("ACKNOWLEDGMENT", "heading", true);
  if (sample) line("SAMPLE", "small", true);
  rule();
  line("Deposit ref.: " + depositReference(receipt.receiptNumber));
  line("Stay receipt: " + receipt.receiptNumber);
  line("Date: " + cebuTime.format(receipt.paidAt) + " Cebu");
  line("Cashier: " + receipt.receivedBy.firstName + " " + receipt.receivedBy.lastName);
  if (guest) line("Guest: " + guest.firstName + " " + guest.lastName);
  line("Room: " + room.roomNumber + (room.name ? " - " + room.name : ""));
  rule();
  pair("CASH RECEIVED", "PHP " + pesos(amount), "heading");
  rule();
  line(depositTerms);
  space();
  line("THIS DOCUMENT IS NOT VALID FOR", "small", true);
  line("CLAIM OF INPUT TAX.", "small", true);
  return rows;
}

export function receiptDocuments(receipt: ThermalReceipt, sample = false) {
  const documents = [{ label: "Payment receipt", rows: receiptRows(receipt, sample) }];
  if (receipt.depositAmount) documents.push({
    label: "Refundable deposit acknowledgment",
    rows: depositRows(receipt, receipt.depositAmount, sample),
  });
  return documents;
}

const fonts: Record<Font, { family: string; file: string; size: number; line: number }> = {
  body: { family: "DejaVu Sans Mono", file: "DejaVuSansMono.ttf", size: 18, line: 24 },
  bold: { family: "DejaVu Sans Mono Bold", file: "DejaVuSansMono-Bold.ttf", size: 18, line: 24 },
  brand: { family: "DejaVu Sans Bold", file: "DejaVuSans-Bold.ttf", size: 37, line: 49 },
  heading: { family: "DejaVu Sans Mono Bold", file: "DejaVuSansMono-Bold.ttf", size: 30, line: 40 },
  small: { family: "DejaVu Sans Mono", file: "DejaVuSansMono.ttf", size: 16, line: 21 },
};

function xml(text: string) {
  return text.replace(/[&<>]/g, character => character === "&" ? "&amp;" : character === "<" ? "&lt;" : "&gt;");
}

function svg(width: number, height: number, art: string) {
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${art}</svg>`);
}

function qrImage() {
  const modules = QRCode.create(website, { errorCorrectionLevel: "M" }).modules;
  const size = (modules.size + 8) * 4;
  const blocks: string[] = [];
  for (let row = 0; row < modules.size; row++) {
    for (let col = 0; col < modules.size; col++) {
      if (modules.get(row, col)) blocks.push(`M${(col + 4) * 4} ${(row + 4) * 4}h4v4h-4z`);
    }
  }
  return { size, input: svg(size, size, `<path d="${blocks.join("")}" fill="black"/>`) };
}

export async function renderReceiptImage(rows: Row[]) {
  const images: sharp.OverlayOptions[] = [];
  let top = 18;
  for (const row of rows) {
    if (row.kind === "space") { top += 10; continue; }
    if (row.kind === "rule") {
      images.push({ input: svg(bodyWidth, 2, `<path d="M0 1h${bodyWidth}" stroke="black" stroke-dasharray="4 4"/>`),
        top: top + 8, left: side });
      top += 17;
      continue;
    }
    if (row.kind === "qr") {
      const { size, input } = qrImage();
      images.push({ input, top, left: (width - size) / 2 });
      top += size;
      continue;
    }
    if (row.kind !== "text") continue;
    const font = fonts[row.font];
    for (let i = 0; i < row.cells.length; i++) {
      if (!row.cells[i]) continue;
      const text = sharp({ text: {
        text: xml(clean(row.cells[i])),
        font: font.family + " " + font.size,
        fontfile: path.join(process.cwd(), "assets", "receipt-fonts", font.file),
        dpi: 72,
        rgba: true,
      } });
      let image = await text.png().toBuffer({ resolveWithObject: true });
      const maxWidth = row.cells.length === 2 ? (i === 0 ? 270 : 225)
        : row.cells.length === 3 ? (i === 0 ? 190 : 145) : bodyWidth;
      if (image.info.width > maxWidth)
        image = await sharp(image.data).resize({ width: maxWidth }).png().toBuffer({ resolveWithObject: true });
      const right = row.cells.length === 3 && i === 1 ? 388 : width - side;
      const x = row.center ? Math.floor((width - image.info.width) / 2) : i ? right - image.info.width : side;
      images.push({ input: image.data, left: x, top: top + font.line - 5 - image.info.height });
    }
    top += font.line;
  }
  return sharp({ create: { width, height: top + 24, channels: 3, background: "white" } })
    .composite(images).png().toBuffer();
}

async function encodeRasterDocument(rows: Row[]) {
  const image = await renderReceiptImage(rows);
  const { data, info } = await sharp(image).greyscale().raw().toBuffer({ resolveWithObject: true });
  const rowBytes = width / 8;
  const commands: Buffer[] = [init];
  // Send short strips so budget printers can handle long folios without a large image buffer.
  for (let start = 0; start < info.height; start += 128) {
    const height = Math.min(128, info.height - start);
    const raster = Buffer.alloc(rowBytes * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (data[(start + y) * width + x] < 165) raster[y * rowBytes + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
    // GS v 0, normal size. Width is in bytes and height is in dots.
    commands.push(Buffer.from([0x1d, 0x76, 0x30, 0, rowBytes, 0, height, 0]), raster);
  }
  return Buffer.concat([...commands, cut]);
}

export async function encodeThermalReceipt(receipt: ThermalReceipt, sample = false) {
  const jobs = await Promise.all(receiptDocuments(receipt, sample).map(({ rows }) => encodeRasterDocument(rows)));
  return Buffer.concat(jobs);
}

function encodeTextDocument(rows: Row[]) {
  const columns = 48;
  const ascii = (value: string) => value.normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^ -~]/gu, "?");
  const lines = rows.flatMap(row => {
    if (row.kind === "rule") return ["-".repeat(columns)];
    if (row.kind === "space") return [""];
    if (row.kind !== "text") return [];
    const cells = row.cells.map(ascii);
    if (cells.length === 1) return row.center ? [cells[0].padStart(Math.floor((columns + cells[0].length) / 2))] : cells;
    if (cells.length === 2) return [cells[0].padEnd(columns - cells[1].length) + cells[1]];
    return [cells[0].padEnd(20) + cells[1].padStart(13) + cells[2].padStart(15)];
  });
  return Buffer.concat([init, Buffer.from(lines.join("\n") + "\n", "ascii"), cut]);
}

export function encodeTextReceipt(receipt: ThermalReceipt, sample = false) {
  return Buffer.concat(receiptDocuments(receipt, sample).map(({ rows }) => encodeTextDocument(rows)));
}
