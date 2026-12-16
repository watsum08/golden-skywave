import { test } from "node:test";
import assert from "node:assert/strict";
import { cents, money, priceCharge } from "../lib/billing.ts";
import { guestBenefit } from "../lib/folio.ts";
import { Prisma } from "@prisma/client";
import { catalog, lostKeycardFee } from "../lib/billing-catalog.ts";
import { drawerTotals } from "../lib/cashier-balance.ts";
import { canApplyKeycardDeposit, refundableKeycardDeposit } from "../lib/keycard-deposit.ts";

const price = values => priceCharge({ rate: "1120.00", quantity: 1, taxMode: "INCLUSIVE", ...values });

test("a lost-keycard fee only uses an eligible held deposit with enough funds", () => {
  const decimal = value => new Prisma.Decimal(value);
  const fee = priceCharge(lostKeycardFee);
  assert.equal(fee.amount, "300.00");
  assert.equal(fee.vat, "32.14");
  const lost = { catalogCode: lostKeycardFee.code, amount: decimal(fee.amount), paymentId: null, beneficiaryId: "guest-a" };
  const held = { guestEntryId: "guest-a", amount: decimal(500), returnedAt: null, payments: [] };
  assert.ok(canApplyKeycardDeposit(held, lost));
  assert.ok(canApplyKeycardDeposit({ ...held, guestEntryId: null, amount: decimal(1000) }, lost));
  assert.equal(canApplyKeycardDeposit(held, { ...lost, beneficiaryId: "guest-b" }), false);
  assert.equal(canApplyKeycardDeposit(held, { ...lost, paymentId: "paid" }), false);
  assert.equal(canApplyKeycardDeposit(held, { ...lost, catalogCode: "LAUNDRY" }), false);
  assert.equal(canApplyKeycardDeposit({ ...held, returnedAt: new Date() }, lost), false);
  const afterFee = { ...held, payments: [{ amount: lost.amount }] };
  assert.equal(refundableKeycardDeposit(afterFee).toFixed(2), "200.00");
  assert.equal(canApplyKeycardDeposit(afterFee, lost), false);
});

test("deposit settlement recognizes a payment without counting the cash twice", () => {
  const decimal = value => new Prisma.Decimal(value);
  const totals = drawerTotals(decimal(0), [
    { kind: "DEPOSIT_TAKEN", method: "CASH", amount: decimal(1000) },
    { kind: "PAYMENT", method: "KEYCARD_DEPOSIT", amount: decimal(300) },
    { kind: "DEPOSIT_RETURNED", method: "CASH", amount: decimal(700) },
  ]);
  assert.equal(totals.expectedCash.toFixed(2), "300.00");
  assert.equal(totals.cash.collected.toFixed(2), "0.00");
  assert.equal(totals.methods.get("KEYCARD_DEPOSIT").collected.toFixed(2), "300.00");
});

test("one verified guest in a double room gets 20% on half the VAT-exclusive room rate", () => {
  for (const benefit of ["seniors", "pwd"]) {
    const mixed = price({ guests: 2, [benefit]: 1 });
    assert.equal(mixed.vatRemoved, "60.00");
    assert.equal(mixed[benefit === "seniors" ? "seniorDiscount" : "pwdDiscount"], "100.00");
    assert.equal(mixed.exempt, "400.00");
    assert.equal(mixed.vat, "60.00");
    assert.equal(mixed.amount, "960.00");
  }
  assert.equal(price({ guests: 2, seniors: 1, pwd: 1 }).amount, "800.00");
  assert.equal(price({ guests: 2 }).amount, "1120.00");
});

test("VAT is included and removed only from eligible shares before the statutory discount", () => {
  assert.equal(price({}).amount, "1120.00");
  assert.equal(price({}).vat, "120.00");
  assert.equal(price({ seniors: 1, walkIn: true }).amount, "720.00");
  const mixed = price({ guests: 2, pwd: 1, walkIn: true });
  assert.equal(mixed.gross, "1120.00");
  assert.equal(mixed.vatRemoved, "54.00");
  assert.equal(mixed.pwdDiscount, "90.00");
  assert.equal(mixed.exempt, "360.00");
  assert.equal(mixed.walkInDiscount, "112.00");
  assert.equal(mixed.vat, "54.00");
  assert.equal(mixed.amount, "864.00");
});

test("the direct price covers every guest before senior or PWD proration", () => {
  const room = { rate: "1500.00", guests: 2, walkIn: true };
  for (const benefits of [{}, { seniors: 1 }, { pwd: 1 }, { seniors: 2 }, { seniors: 1, pwd: 1 }]) {
    assert.equal(price({ ...room, ...benefits }).walkInDiscount, "150.00");
  }
  const mixed = price({ ...room, seniors: 1 });
  assert.equal(mixed.vatRemoved, "72.32");
  assert.equal(mixed.seniorDiscount, "120.54");
  assert.equal(mixed.exempt, "482.14");
  assert.equal(mixed.vat, "72.32");
  assert.equal(mixed.amount, "1157.14");
  assert.equal(price({ ...room, seniors: 1, pwd: 1 }).amount, "964.29");
  const dorm = price({ rate: "350.00", quantity: 6, guests: 3, seniors: 1, pwd: 1, walkIn: true });
  assert.equal(dorm.walkInDiscount, "210.00");
  assert.equal(dorm.amount, "1530.00");
});

test("dorm bed nights and both benefits reconcile to the centavo", () => {
  const dorm = price({ rate: "350", quantity: 6, guests: 3, seniors: 1, pwd: 1 });
  assert.equal(dorm.seniorDiscount, "125.00");
  assert.equal(dorm.pwdDiscount, "125.00");
  assert.equal(dorm.amount, "1700.00");
  for (const rate of ["0.01", "123.45", "9999.99"]) {
    for (let guests = 1; guests <= 9; guests++) {
      for (let seniors = 0; seniors <= guests; seniors++) {
        for (let pwd = 0; pwd <= guests - seniors; pwd++) {
          const l = price({ rate, quantity: 3, guests, seniors, pwd, walkIn: true });
          assert.equal(cents(l.gross), cents(l.amount) + cents(l.vatRemoved) + cents(l.pwdDiscount) +
            cents(l.seniorDiscount) + cents(l.walkInDiscount));
          assert.ok(cents(l.amount) >= cents(l.vat) + cents(l.exempt));
        }
      }
    }
  }
});

test("rejects invalid quantities, overflows, discount stacking and fractional centavos", () => {
  for (const change of [{ rate: "2.003" }, { rate: "-2" }, { rate: "1e2" }, { quantity: 0 }, { quantity: 1.1 },
    { guests: 0 }, { seniors: -1 }, { seniors: 1, pwd: 1 }, { quantity: 1000000 }]) assert.throws(() => price(change));
  assert.throws(() => money(1.2));
  assert.equal(new Set(catalog.map(i => i.code)).size, catalog.length);
  for (const item of catalog) assert.ok(cents(item.rate) > 0);
});

test("verification for later charges expires after the last valid Cebu day", () => {
  const day = new Date("2026-12-13");
  const guest = { pwdVerifiedAt: day, pwdExpiresOn: day };
  assert.equal(guestBenefit(guest, day), "pwd");
  assert.equal(guestBenefit(guest, new Date("2026-12-14")), null);
  assert.equal(guestBenefit({ ...guest, pwdVerifiedAt: null }, day), null);
});
