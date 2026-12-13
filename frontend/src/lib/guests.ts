import type { IdType, Prisma } from "@prisma/client";
import { BookingError } from "./reservations/calendar";

export function displayName(guest: { firstName: string; middleName?: string | null; lastName: string }) {
  return [guest.firstName, guest.middleName, guest.lastName].filter(Boolean).join(" ");
}

export function masked(value: string | null) {
  if (!value) return "Not recorded";
  return value.length <= 4 ? "••••" : "•••• " + value.slice(-4);
}

export type Identity = {
  firstName: string;
  lastName: string;
  primaryIdType: string;
  primaryIdNumber: string;
};

export function sameName(a: Pick<Identity, "firstName" | "lastName">, b: Pick<Identity, "firstName" | "lastName">) {
  return a.firstName.trim().toLowerCase() === b.firstName.trim().toLowerCase() &&
    a.lastName.trim().toLowerCase() === b.lastName.trim().toLowerCase();
}

export function identityKey(value: Identity) {
  return JSON.stringify([value.firstName.trim().toLowerCase(), value.lastName.trim().toLowerCase(),
    value.primaryIdType, value.primaryIdNumber.trim().toUpperCase()]);
}

export function sameDocument(row: { primaryIdType: string | null; primaryIdNumber: string | null }, input: Identity) {
  return !!row.primaryIdNumber && row.primaryIdType === input.primaryIdType &&
    row.primaryIdNumber.trim().toUpperCase() === input.primaryIdNumber.trim().toUpperCase();
}

type GuestDB = Pick<Prisma.TransactionClient, "guest">;

// Prisma insensitive filters use LIKE on PostgreSQL. Escape literal wildcard characters.
export function literal(text: string) {
  return text.trim().replace(/[\\%_]/g, "\\$&");
}

function nameFilter(input: Identity): Prisma.GuestWhereInput {
  return {
    firstName: { equals: literal(input.firstName), mode: "insensitive" },
    lastName: { equals: literal(input.lastName), mode: "insensitive" },
  };
}

function documentFilter(input: Identity): Prisma.GuestWhereInput {
  return {
    primaryIdType: input.primaryIdType as IdType,
    primaryIdNumber: { equals: literal(input.primaryIdNumber), mode: "insensitive" },
  };
}

const candidateFields = {
  id: true, firstName: true, lastName: true, middleName: true, nationality: true,
  primaryIdType: true, primaryIdNumber: true, updatedAt: true,
  checkInGuests: {
    where: { checkIn: { status: { in: ["CHECKED_IN", "CHECKED_OUT"] } } },
    orderBy: { checkIn: { checkInDate: "desc" } }, take: 1,
    select: { checkIn: { select: { checkInDate: true } } },
  },
} satisfies Prisma.GuestSelect;

export async function findCandidates(db: GuestDB, input: Identity) {
  const byDocument = input.primaryIdType && input.primaryIdNumber.trim()
    ? await db.guest.findMany({ where: documentFilter(input), select: candidateFields, take: 7 })
    : [];
  const byName = !byDocument.length && input.firstName.trim() && input.lastName.trim()
    ? await db.guest.findMany({
        where: nameFilter(input), select: candidateFields, orderBy: { updatedAt: "desc" }, take: 7,
      })
    : [];
  const rows = [...byDocument, ...byName];
  return {
    more: rows.length > 6,
    matches: rows.slice(0, 6).map(g => ({
      id: g.id, version: g.updatedAt.toISOString(), firstName: g.firstName, lastName: g.lastName,
      name: displayName(g), nationality: g.nationality, documentMatch: sameDocument(g, input),
      documentType: g.primaryIdType, document: masked(g.primaryIdNumber),
      hasDocument: !!g.primaryIdNumber, lastVisit: g.checkInGuests[0]?.checkIn.checkInDate.toISOString().slice(0, 10),
    })),
  };
}

export type MatchResult = Awaited<ReturnType<typeof findCandidates>>;
export type Candidate = MatchResult["matches"][number];

export async function resolveGuest(db: GuestDB, input: Identity, choice: string | null,
  version: string | null, replaceDocument: boolean, label: string) {
  const owner = await db.guest.findFirst({
    where: { ...documentFilter(input), ...(choice && choice !== "new" ? { id: { not: choice } } : {}) },
    select: { id: true },
  });
  if (owner) throw new BookingError(label + " has an ID already on file. Review the matching profile or correct the ID.");
  if (!choice || choice === "new") {
    if (!choice && await db.guest.findFirst({ where: nameFilter(input), select: { id: true } }))
      throw new BookingError(label + " matches an existing name. Choose a profile or confirm a different guest.");
    return null;
  }
  const profile = await db.guest.findUnique({
    where: { id: choice },
    select: { id: true, updatedAt: true, firstName: true, lastName: true, primaryIdType: true,
      primaryIdNumber: true, idImagesRetainUntil: true },
  });
  if (!profile || !sameName(input, profile) || profile.updatedAt.toISOString() !== version)
    throw new BookingError(label + " profile changed. Check for matches again.");
  if (profile.primaryIdNumber && !sameDocument(profile, input) && !replaceDocument)
    throw new BookingError(label + " has a different ID on file. Verify the change before continuing.");
  return profile;
}
