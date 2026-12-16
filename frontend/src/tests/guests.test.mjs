import { mockSession } from "./session.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { renderToStaticMarkup } from "react-dom/server";
import { Prisma } from "@prisma/client";
import { countryForNationality, nationalityCountries, nationalityFilterValues } from "../lib/nationalities.ts";
import { masked, resolveGuest } from "../lib/guests.ts";
import { createEmptyGuest, createEmptyUpload, updateGuestDetails, updateUpload } from "../components/check-ins/guest-state.ts";

process.env.NODE_ENV = "development";

const require = createRequire(import.meta.url);
require("next/cache").revalidatePath = () => {};
const db = {
  staffNote: { findMany: () => [] }, user: { findUnique: () => ({ level: "RECEPTIONIST", id: "desk" }) } };
const session = mockSession(db);
globalThis.prisma = db;
assert.equal((await import("../lib/prisma.ts")).prisma, db);
const { matchGuests, confirmedContact } = await import("../app/guests/actions.ts");
const { default: Directory } = await import("../app/guests/page.tsx");
const { default: Profile } = await import("../app/guests/[id]/page.tsx");

const identity = {
  firstName: "Maya", lastName: "Test", primaryIdType: "PASSPORT", primaryIdNumber: "TEST12345",
};
const profile = {
  ...identity, id: "profile", updatedAt: new Date("2025-01-01T00:00:00Z"), nationality: "Filipino",
  phoneNumber: "000000000", email: "example@example.test", checkInGuests: [],
  seniorCitizenIdNumber: "SENIOR1234", isSeniorCitizen: true,
};
const version = profile.updatedAt.toISOString();

function withQrCodes() {
  const guest = createEmptyGuest("guest-1");
  guest.primaryUpload.token = "primary";
  guest.seniorUpload.token = "senior";
  guest.primaryIdExpiresOn = "2031-10-01";
  guest.seniorCitizenIdExpiresOn = "2032-11-02";
  guest.isSeniorCitizen = true;
  return guest;
}

const frontPhoto = { frontVersion: "front" };

for (const photosFirst of [true, false]) {
  test("typing guest details keeps both QR codes and expiry dates with photos " +
    (photosFirst ? "already received" : "still pending"), () => {
    let guest = withQrCodes();
    const original = guest;
    const receivePhotos = () => {
      for (const field of ["primaryUpload", "seniorUpload"]) {
        guest = updateUpload(guest, field, original[field], frontPhoto);
      }
    };
    if (photosFirst) receivePhotos();
    for (const [field, value] of Object.entries({ ...identity, seniorCitizenIdNumber: "SC123" })) {
      for (const character of value) {
        guest = updateGuestDetails(guest, { [field]: guest[field] + character });
        assert.equal(guest.primaryUpload.token, "primary");
        assert.equal(guest.seniorUpload.token, "senior");
      }
    }
    if (!photosFirst) receivePhotos();
    assert.equal(guest.primaryIdExpiresOn, original.primaryIdExpiresOn);
    assert.equal(guest.seniorCitizenIdExpiresOn, original.seniorCitizenIdExpiresOn);
    for (const upload of [guest.primaryUpload, guest.seniorUpload]) {
      assert.equal(upload.frontVersion, "front");
      assert.equal(upload.needsReview, false);
    }
    guest = updateGuestDetails(guest, { primaryIdNumber: "CORRECTED" });
    assert.equal(guest.primaryUpload.needsReview, true);
    assert.equal(guest.seniorUpload.needsReview, false);
    guest = updateUpload(guest, "primaryUpload", guest.primaryUpload, { needsReview: false });
    guest = updateGuestDetails(guest, { phone: "123" });
    assert.equal(guest.primaryUpload.needsReview, false);
    guest = updateGuestDetails(guest, { firstName: "Corrected" });
    assert.equal(guest.primaryUpload.needsReview, true);
    assert.equal(guest.seniorUpload.needsReview, true);
    assert.equal(guest.primaryUpload.frontVersion, "front");
  });
}

test("reviewing a match keeps uploads, switching profiles discards them and ignores late results", () => {
  const selected = updateGuestDetails(withQrCodes(), { choice: { id: "first" } });
  const review = updateGuestDetails(selected, { choice: undefined });
  const same = updateGuestDetails(review, { choice: { id: "first" } });
  assert.equal(same.primaryUpload.token, "primary");
  assert.equal(same.seniorUpload.token, "senior");
  for (const id of ["new", "second"]) {
    const other = updateGuestDetails(review, { choice: { id } });
    assert.equal(other.primaryUpload.token, "");
    assert.equal(other.seniorUpload.token, "");
    assert.equal(other.primaryIdExpiresOn, "");
    assert.equal(other.seniorCitizenIdExpiresOn, "");
    assert.equal(updateUpload(other, "primaryUpload", selected.primaryUpload, frontPhoto), other);
    const replacement = { ...createEmptyUpload(), token: "late" };
    assert.equal(updateUpload(other, "seniorUpload", selected.seniorUpload, replacement), other);
  }
});

function records(guests) {
  const filtered = ({ where }) => guests.filter(g => {
    if (where.id?.not === g.id) return false;
    if (where.primaryIdType) return g.primaryIdType === where.primaryIdType &&
      g.primaryIdNumber.toUpperCase() === where.primaryIdNumber.equals.toUpperCase();
    return g.firstName.toLowerCase() === where.firstName.equals.toLowerCase() &&
      g.lastName.toLowerCase() === where.lastName.equals.toLowerCase();
  });
  db.guest = {
    findFirst: args => filtered(args)[0],
    findMany: filtered,
    findUnique: ({ where }) => guests.find(g => g.id === where.id),
  };
  return db;
}
const choose = (input, choice, stamp = version, replace = false) =>
  resolveGuest(db, input, choice, stamp, replace, "Guest 1");

test("document matches take precedence, mask IDs and omit contact details", async () => {
  records([profile, { ...profile, id: "other", primaryIdNumber: "OTHER" }]);
  const input = { ...identity, primaryIdNumber: " test12345 ", firstName: "", lastName: "" };
  const result = await matchGuests(input);
  assert.equal(result.matches.length, 1);
  assert.equal(result.matches[0].documentMatch, true);
  assert.equal(result.matches[0].document, "•••• 2345");
  assert.equal(masked("1234"), "••••");
  for (const secret of [profile.email, profile.phoneNumber, profile.primaryIdNumber, profile.seniorCitizenIdNumber])
    assert.ok(!JSON.stringify(result).includes(secret));
});

test("same name alone does not merge people, a separate guest is allowed", async () => {
  records([profile, { ...profile, id: "other", primaryIdNumber: "OTHER" }]);
  const input = { ...identity, firstName: "maya", primaryIdNumber: "ANOTHER" };
  assert.equal((await matchGuests(input)).matches.length, 2);
  await assert.rejects(choose(input, null), /matches an existing name/);
  assert.equal(await choose(input, "new"), null);
  await assert.rejects(choose(input, profile.id), /different ID/);
  assert.equal((await choose(input, profile.id, version, true)).id, profile.id);
});

test("unconfirmed ID, conflicting owners, stale and mismatched profiles are blocked", async () => {
  records([profile]);
  await assert.rejects(choose(identity, null), /already on file/);
  await assert.rejects(choose(identity, "new"), /already on file/);
  assert.equal((await choose(identity, profile.id)).id, profile.id);
  await assert.rejects(choose(identity, profile.id, "old"), /changed/);
  await assert.rejects(choose({ ...identity, lastName: "Another" }, profile.id), /changed/);
  records([profile, { ...profile, id: "duplicate" }]);
  await assert.rejects(choose(identity, profile.id), /already on file/);
});

function stay(status, isPrimaryGuest, amount, paymentStatus = "PAID") {
  return { isPrimaryGuest, checkIn: {
    id: status, status, room: { roomNumber: "301" },
    checkInDate: new Date("2026-01-03T00:00:00Z"), guests: [],
    payments: amount ? [{
      id: status, receiptNumber: "REC-" + status, amount: new Prisma.Decimal(amount),
      status: paymentStatus, method: "CASH", paidAt: new Date("2026-01-03T00:00:00Z"),
    }] : [],
  } };
}

test("profiles mask IDs, link receipts, and total only paid lead stays", async () => {
  records([{ ...profile, checkInGuests: [
    stay("CHECKED_IN", true, 1000), stay("CHECKED_OUT", false, 600),
    stay("CANCELLED", true, 900, "REFUNDED"), stay("PENDING_PAYMENT", true, null),
  ] }]);
  const readNotes = db.staffNote.findMany;
  db.staffNote.findMany = args => {
    assert.deepEqual(args.where, { guestId: profile.id });
    return [{ id: "note", body: "Guest requested a quiet room <internal>", createdAt: new Date(),
      author: { firstName: "Front", lastName: "Desk" } }];
  };
  const html = renderToStaticMarkup(await Profile({ params: Promise.resolve({ id: profile.id }), searchParams: Promise.resolve({}) }));
  db.staffNote.findMany = readNotes;
  assert.match(html, /Guest requested a quiet room &lt;internal&gt;/);
  assert.match(html, /Front Desk/);
  assert.ok(html.includes("In-house") && html.includes("Room 301"));
  assert.ok(html.includes("1,000.00") && !html.includes("1,600.00"));
  assert.ok(html.includes("/check-ins/CHECKED_IN/receipt/CHECKED_IN"));
  assert.ok(!html.includes(profile.primaryIdNumber) && !html.includes(profile.seniorCitizenIdNumber));
  assert.ok(html.includes("Resume payment"));
});

test("a valid senior card can be previewed at check-in independently of an expired primary ID", async () => {
  const { r2 } = await import("../lib/r2.ts");
  const original = r2.send;
  const future = new Date(Date.now() + 86400000);
  const card = {
    seniorCitizenIdNumber: profile.seniorCitizenIdNumber, seniorCitizenIdExpiresOn: future,
    seniorCitizenIdFrontFileKey: "private-senior-front", seniorCitizenIdBackFileKey: "private-senior-back",
    seniorIdImagesRetainUntil: future, seniorIdImagesDeletedAt: null,
  };
  const guest = { ...profile, primaryIdExpiresOn: new Date(0), ...card };
  records([guest]);
  try {
    r2.send = async () => ({ ContentLength: 123 });
    const match = await confirmedContact(profile.id, version, true, identity);
    assert.match(match.primary.reason, /expired/);
    assert.equal(match.senior.reason, null);
    assert.ok(match.grant?.proof);
    assert.doesNotMatch(JSON.stringify(match), /private-senior|SENIOR1234/);
  } finally {
    r2.send = original;
  }

  const render = async (status, eligible) => {
    guest.checkInGuests = [{ ...stay(status, true), ...card, seniorDiscountEligible: eligible }];
    return renderToStaticMarkup(await Profile({ params: Promise.resolve({ id: profile.id }), searchParams: Promise.resolve({}) }));
  };
  const html = await render("CHECKED_IN", true);
  assert.match(html, /View senior ID/);
  assert.doesNotMatch(html, /private-senior|SENIOR1234|>View ID</);
  assert.doesNotMatch(await render("CHECKED_IN", false), /View senior ID/);
  assert.doesNotMatch(await render("CHECKED_OUT", true), /View senior ID/);
});

test("directory shows actual visits without contact details or ID numbers", async () => {
  db.guest = {
    count: () => 1,
    findMany: ({ distinct }) => distinct ? [{ nationality: profile.nationality }] : [{
      ...profile, checkInGuests: [stay("PENDING_PAYMENT", true), stay("CHECKED_OUT", true)],
    }],
  };
  const html = renderToStaticMarkup(await Directory({ searchParams: Promise.resolve({}) }));
  assert.ok(html.includes("/guests/profile") && html.includes("Previous guest"));
  assert.ok(html.includes(">1</td>") && !html.includes(">2</td>"));
  assert.ok(!html.includes(profile.phoneNumber) && !html.includes(profile.primaryIdNumber));
  assert.doesNotMatch(html, /View stay details/);
});

test("in-house guest rows link to each current stay and keep the profile link", async () => {
  const second = stay("CHECKED_IN", false, null);
  Object.assign(second.checkIn, { id: "active-dorm", room: { roomNumber: "302" } });
  db.guest = {
    count: () => 1,
    findMany: ({ distinct, select }) => {
      if (distinct) return [{ nationality: profile.nationality }];
      assert.equal(select.checkInGuests.select.checkIn.select.id, true);
      return [{ ...profile, checkInGuests: [stay("CHECKED_IN", true, null), second, stay("CHECKED_OUT", true, null)] }];
    },
  };
  const html = renderToStaticMarkup(await Directory({ searchParams: Promise.resolve({ status: "in-house" }) }));
  assert.match(html, /href="\/check-ins\/CHECKED_IN"[^>]*><svg[^>]*\blucide-eye\b[^>]*>[\s\S]*?<\/svg>\s*View stay details/);
  assert.match(html, /href="\/check-ins\/active-dorm"[^>]*><svg[^>]*\blucide-eye\b[^>]*>[\s\S]*?<\/svg>\s*View stay details/);
  assert.match(html, /href="\/guests\/profile"[^>]*>View profile/);
  assert.doesNotMatch(html, /href="\/check-ins\/CHECKED_OUT"/);
});

test("nationality picker includes official country and territory codes and matches legacy names", () => {
  assert.equal(nationalityCountries.length, 250);
  assert.equal(new Set(nationalityCountries.map(c => c.code)).size, nationalityCountries.length);
  assert.equal(countryForNationality("  filipino  ").code, "PH");
  assert.equal(countryForNationality("Swiss").code, "CH");
  assert.equal(countryForNationality("JP").name, "Japan");
  assert.ok(nationalityFilterValues("Philippines").includes("Filipino"));
  assert.deepEqual(nationalityFilterValues("Legacy nationality"), ["Legacy nationality"]);
});

test("filtering for the Philippines includes older Filipino records and displays the flag", async () => {
  db.guest = {
    count: ({ where }) => {
      const [filter] = where.AND;
      assert.equal(filter.nationality.mode, "insensitive");
      assert.ok(filter.nationality.in.includes("Filipino") && filter.nationality.in.includes("Philippines"));
      return 1;
    },
    findMany: ({ distinct }) => distinct ? [{ nationality: "Filipino" }] : [{ ...profile, checkInGuests: [] }],
  };
  const html = renderToStaticMarkup(await Directory({ searchParams: Promise.resolve({ nationality: "Philippines" }) }));
  assert.match(html, /fi-ph/);
  assert.match(html, /Philippines/);
});

test("anonymous and viewer access fail before reading guests", async () => {
  db.user.findUnique = () => ({ level: "VIEWER" });
  await assert.rejects(matchGuests(identity), /front desk/);
  await assert.rejects(confirmedContact("profile", version), /front desk/);
  session.jar.clear();
  await assert.rejects(Directory({ searchParams: Promise.resolve({}) }), e => e.digest.includes("/login"));
  await assert.rejects(Profile({ params: Promise.resolve({ id: "profile" }) }), e => e.digest.includes("/login"));
});
