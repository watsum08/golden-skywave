import assert from "node:assert/strict";
import { createServer } from "node:net";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PrintableReceipt } from "../components/check-ins/printable-receipt.tsx";
import { encodeTextReceipt, encodeThermalReceipt, receiptRows } from "../lib/thermal-receipt.ts";
import { sendThermalReceipt, thermalPrinter } from "../lib/thermal-printer.ts";
import { sampleReceiptWithDeposit, sampleThermalReceipt } from "../scripts/sample-thermal-receipt.ts";

test("80 mm receipt uses saved totals, marks corrected receipts, and strips control bytes from names", () => {
  const sample = {
    ...sampleThermalReceipt, status: "REFUNDED",
    referenceNumber: "ref".repeat(50),
    receivedBy: { firstName: "José\u001bp", lastName: "Cashier" },
  };
  const bytes = encodeTextReceipt(sample, true);
  assert.deepEqual([...bytes.subarray(0, 2)], [27, 64]);
  assert.deepEqual([...bytes.subarray(-4)], [29, 86, 66, 0]);
  const text = bytes.subarray(2, -4).toString("ascii");
  assert.match(text, /SAMPLE - NOT A TAX INVOICE/);
  assert.match(text, /Cash tendered +1,200\.00/);
  assert.match(text, /Change +80\.00/);
  assert.ok(receiptRows(sample).some(row => row.kind === "qr"));
  assert.match(text, /REFUNDED - ORIGINAL RECEIPT/);
  assert.match(text, /VATable sales +1,000\.00/);
  assert.match(text, /VAT \(12%\) +120\.00/);
  assert.match(text, /ORIGINAL AMOUNT +PHP 1,120\.00/);
  assert.match(text, /Jose p Cashier/);
  assert.ok(text.split("\n").every(line => line.length <= 48 && /^[ -~]*$/.test(line)));
});

test("text printing ends each slip separately and limits the deposit to the acknowledgment", () => {
  const bytes = encodeTextReceipt(sampleReceiptWithDeposit, true);
  const cut = Buffer.from([29, 86, 66, 0]);
  const boundary = bytes.indexOf(cut);
  const payment = bytes.subarray(2, boundary).toString("ascii");
  const acknowledgment = bytes.subarray(boundary + cut.length + 2, -cut.length).toString("ascii");
  assert.deepEqual(bytes.subarray(boundary + cut.length, boundary + cut.length + 2), Buffer.from([27, 64]));
  assert.deepEqual(bytes.subarray(-cut.length), cut);
  assert.match(payment, /TOTAL +PHP 1,350\.00/);
  assert.doesNotMatch(payment, /REFUNDABLE DEPOSIT|1,000\.00/);
  assert.match(acknowledgment, /Deposit ref\.: DEP-SAMPLE-80MM-001/);
  assert.match(acknowledgment, /CASH RECEIVED +PHP 1,000\.00/);
  assert.match(acknowledgment, /Refundable at checkout/);
  assert.doesNotMatch(acknowledgment, /VATable sales/);
});

test("only the configured LAN printer is available", () => {
  assert.deepEqual(thermalPrinter({ PMS_THERMAL_PRINTER_HOST: "192.168.178.25" }), {
    host: "192.168.178.25", port: 9100,
  });
  assert.equal(thermalPrinter({ PMS_THERMAL_PRINTER_HOST: "8.8.8.8" }), null);
  assert.equal(thermalPrinter({ PMS_THERMAL_PRINTER_HOST: "192.168.178.25", PMS_THERMAL_PRINTER_PORT: "0" }), null);
});

test("the browser PDF uses the saved VAT summary and a separate deposit page", () => {
  const html = renderToStaticMarkup(createElement(PrintableReceipt, { receipt: sampleReceiptWithDeposit }));
  const [payment, deposit] = html.split("</article>");
  assert.match(payment, /Payment receipt/);
  assert.match(payment, /VAT \(12%\)<\/dt><dd>₱144\.64/);
  assert.match(payment, /Total paid<\/dt><dd>₱1,350\.00/);
  assert.doesNotMatch(payment, /₱1,000\.00/);
  assert.match(deposit, /payment-receipt-print break-before-page/);
  assert.match(deposit, /Refundable deposit acknowledgment/);
  assert.match(deposit, /DEP-SAMPLE-80MM-001/);
  assert.match(deposit, /Cash received <span>₱1,000\.00/);
  assert.doesNotMatch(deposit, /VAT \(12%\)/);
});

test("thermal transport delivers the full byte stream to a listening socket", async t => {
  let read;
  const received = new Promise(resolve => { read = resolve; });
  const server = createServer(socket => {
    const chunks = [];
    socket.on("data", chunk => chunks.push(chunk));
    socket.on("end", () => read(Buffer.concat(chunks)));
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const bytes = await encodeThermalReceipt(sampleReceiptWithDeposit, true);
  let offset = 0;
  for (const minimumHeight of [900, 400]) {
    assert.deepEqual([...bytes.subarray(offset, offset + 2)], [27, 64]);
    offset += 2;
    let height = 0;
    while (bytes[offset] === 29 && bytes[offset + 1] === 118) {
      assert.deepEqual([...bytes.subarray(offset, offset + 6)], [29, 118, 48, 0, 72, 0]);
      const strip = bytes.readUInt16LE(offset + 6);
      assert.ok(strip > 0 && strip <= 128);
      height += strip;
      offset += 8 + 72 * strip;
    }
    assert.ok(height > minimumHeight);
    assert.deepEqual([...bytes.subarray(offset, offset + 4)], [29, 86, 66, 0]);
    offset += 4;
  }
  assert.equal(offset, bytes.length);
  await sendThermalReceipt({ host: "127.0.0.1", port: server.address().port }, bytes);
  assert.deepEqual(await received, bytes);
});
