"use server";

import { IdType } from "@prisma/client";
import { z } from "zod";
import { photoActor, checkInGrant } from "@/lib/id-view";
import { bookingActor } from "@/lib/reservations/access";
import { prisma } from "@/lib/prisma";
import { documentFields, documentFor, documentSummary } from "@/lib/id-documents";
import { findCandidates, type Identity } from "@/lib/guests";

const identity = z.object({
  firstName: z.string().trim().max(200),
  lastName: z.string().trim().max(200),
  primaryIdType: z.union([z.enum(IdType), z.literal("")]),
  primaryIdNumber: z.string().trim().max(200),
});

export async function matchGuests(input: Identity) {
  await bookingActor();
  return findCandidates(prisma, identity.parse(input));
}

export async function confirmedContact(id: string, version: string, lead = true, selection?: Identity) {
  await bookingActor();
  const profile = await prisma.guest.findUnique({
    where: { id, updatedAt: new Date(version) },
    select: { phoneNumber: lead, email: lead, ...documentFields },
  });
  if (!profile) return null;
  const [primary, senior] = await Promise.all([
    documentSummary(documentFor(profile, "primary")),
    profile.seniorCitizenIdNumber ? documentSummary(documentFor(profile, "senior")) : null,
  ]);
  let grant;
  if (selection && (!primary.reason || (senior && !senior.reason))) {
    const matches = await findCandidates(prisma, identity.parse(selection));
    const actor = await photoActor();
    if (actor && matches.matches.some(m => m.id === id && m.version === version))
      grant = await checkInGrant(actor, id, version);
  }
  return { phoneNumber: profile.phoneNumber, email: profile.email, primary, senior, grant };
}
