import assert from "node:assert/strict";
import { createServer } from "node:net";
import { test } from "node:test";
import { encodeTextReceipt, encodeThermalReceipt, receiptRows } from "../lib/thermal-receipt.ts";
import { sendThermalReceipt, thermalPrinter } from "../lib/thermal-printer.ts";
import { sampleThermalReceipt } from "../scripts/sample-thermal-receipt.ts";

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

test("only the configured LAN printer is available", () => {
  assert.deepEqual(thermalPrinter({ PMS_THERMAL_PRINTER_HOST: "192.168.178.25" }), {
    host: "192.168.178.25", port: 9100,
  });
  assert.equal(thermalPrinter({ PMS_THERMAL_PRINTER_HOST: "8.8.8.8" }), null);
  assert.equal(thermalPrinter({ PMS_THERMAL_PRINTER_HOST: "192.168.178.25", PMS_THERMAL_PRINTER_PORT: "0" }), null);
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
  const bytes = await encodeThermalReceipt(sampleThermalReceipt, true);
  assert.deepEqual([...bytes.subarray(0, 2)], [27, 64]);
  let offset = 2;
  let height = 0;
  while (offset < bytes.length - 4) {
    assert.deepEqual([...bytes.subarray(offset, offset + 6)], [29, 118, 48, 0, 72, 0]);
    const strip = bytes.readUInt16LE(offset + 6);
    assert.ok(strip > 0 && strip <= 128);
    height += strip;
    offset += 8 + 72 * strip;
  }
  assert.equal(offset, bytes.length - 4);
  assert.ok(height > 900);
  assert.deepEqual([...bytes.subarray(-4)], [29, 86, 66, 0]);
  await sendThermalReceipt({ host: "127.0.0.1", port: server.address().port }, bytes);
  assert.deepEqual(await received, bytes);
});
