import assert from "node:assert/strict";
import { test } from "node:test";
import { mockSession } from "./session.mjs";
import { sampleReceiptWithDeposit, sampleThermalReceipt } from "../scripts/sample-thermal-receipt.ts";
import { buildReceiptEmail } from "../lib/receipt-email.ts";

process.env.NODE_ENV = "development";
const db = {
  user: { findUnique: () => ({ id: "desk", level: "RECEPTIONIST" }) },
  $transaction: fn => fn(db),
  $queryRaw: () => [{ id: sampleThermalReceipt.id }],
};
const session = mockSession(db);
globalThis.prisma = db;
const { sendReceiptEmail } = await import("../app/check-ins/[checkInId]/receipt/[paymentId]/email-actions.ts");

test("receipt email reflects saved totals and escapes guest content", () => {
  const message = buildReceiptEmail({
    ...sampleThermalReceipt,
    checkIn: { ...sampleThermalReceipt.checkIn, guests: [{
      isPrimaryGuest: true, guest: { firstName: '<b>Guest</b>', lastName: "Test", email: "guest@example.test" },
    }] },
  });
  assert.match(message.html, /Hi &lt;b&gt;Guest&lt;\/b&gt;,/);
  assert.match(message.text, /₱1,120\.00/);
  assert.match(message.html, /goldenskywave\.com/);
  assert.match(message.html, /cid:golden-sky-wave-email-logo/);
  assert.match(message.html, /mailto:info@goldenskywave\.com/);
  assert.match(message.text, /3351 Basak-Marigondon Road/);
  assert.match(message.text, /Lapu-Lapu City, Cebu 6015, Philippines/);
  assert.doesNotMatch(message.html, /guest@example\.test|<b>Guest<\/b>/);
});

test("receipt email lists the deposit separately from the stay total", () => {
  const message = buildReceiptEmail(sampleReceiptWithDeposit);
  assert.match(message.text, /Total paid  ₱1,350\.00/);
  assert.match(message.text, /Refundable cash deposit received  ₱1,000\.00/);
  assert.match(message.html, /Deposit reference DEP-SAMPLE-80MM-001/);
  assert.doesNotMatch(message.text, /₱2,350\.00/);
});

test("retrying a receipt email uses the same provider key and records one accepted send", async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  process.env.RESEND_API_KEY = "test-key";
  process.env.PMS_RECEIPT_FROM = "Golden Sky Wave <receipts@example.test>";
  const payment = { ...sampleThermalReceipt, receivedById: "desk" };
  db.keycardDeposit = { aggregate: ({ where }) => {
    assert.deepEqual(where, { checkInId: "stay", takenAt: payment.paidAt, takenById: "desk" });
    return { _sum: { amount: sampleReceiptWithDeposit.depositAmount } };
  } };
  db.staffEvent.findFirst = () => ({ reason: "Cash · PHP 1120.00 · SAMPLE-80MM-001 · Cash received PHP 1200.00 · Change PHP 80.00" });
  db.payment = {
    findUnique: () => payment,
    findFirst: () => payment,
    update: ({ data }) => Object.assign(payment, data),
  };
  const requests = [];
  globalThis.fetch = async (url, options) => {
    assert.equal(url, "https://api.resend.com/emails");
    const message = JSON.parse(options.body);
    assert.match(message.text, /Refundable cash deposit received  ₱1,000\.00/);
    assert.deepEqual(message.to, ["guest@example.test"]);
    assert.match(message.attachments[0].content, /^iVBORw0KGgo/);
    assert.equal(message.reply_to, "info@goldenskywave.com");
    assert.equal(message.attachments[1].content_id, "golden-sky-wave-email-logo");
    assert.match(message.attachments[1].content, /^iVBORw0KGgo/);
    requests.push(options.headers["Idempotency-Key"]);
    return requests.length === 1
      ? new Response(null, { status: 503 })
      : Response.json({ id: "provider-test-id" });
  };

  const send = (recipient = "guest@example.test", confirmed = true, version = "") => {
    const form = new FormData();
    form.set("recipient", recipient);
    if (confirmed) form.set("confirmRecipient", "on");
    return sendReceiptEmail("stay", payment.id, version, {}, form);
  };
  assert.equal((await send("guest@example.test", false)).sent, false);
  assert.equal(requests.length, 0);
  assert.match((await send()).message, /could not be confirmed/);
  assert.equal(payment.receiptEmailedAt, null);
  assert.equal((await send()).sent, true);
  assert.equal(requests[0], requests[1]);
  assert.equal((await send()).sent, true);
  assert.equal(requests.length, 2);
  assert.ok(payment.receiptEmailedAt instanceof Date);
  assert.equal(session.events.filter(e => e.action === "RECEIPT_EMAIL_SENT").length, 1);
  assert.doesNotMatch(JSON.stringify(session.events), /guest@example\.test|test-key/);
  assert.match((await send("other@example.test")).message, /already emailed/);
  payment.status = "REFUNDED";
  assert.match((await send("other@example.test")).message, /current paid receipts/);
  assert.equal(requests.length, 2);
});
