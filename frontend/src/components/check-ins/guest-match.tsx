"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { matchGuests, confirmedContact } from "@/app/guests/actions";
import { sameName, type Identity, type Candidate, type MatchResult } from "@/lib/guests";
import type { SavedId } from "@/lib/id-documents";
import { Button } from "@/components/ui/button";

export type GuestChoice = {
  id: string;
  version?: string;
  replaceDocument?: boolean;
  awaitingId?: boolean;
  primary?: SavedId;
  grant?: { version: string; until: number; proof: string };
  senior?: SavedId | null;
  filled?: Partial<Record<"nationality" | "phone" | "email", string>>;
};

export function GuestMatch({ guest, prefix, lead, lockedName, suggestedId, onChange }: {
  guest: Identity & { phone: string; email: string; nationality: string; choice?: GuestChoice };
  prefix: string;
  lead: boolean;
  suggestedId?: string;
  lockedName: boolean;
  onChange: (patch: Partial<Identity> & Partial<Record<"nationality" | "email" | "phone", string>> & { choice?: GuestChoice }) => void;
}) {
  const { firstName, lastName, primaryIdType, primaryIdNumber, choice } = guest;
  const [results, setResults] = useState<MatchResult>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const mounted = useRef(false);
  const checkDocument = !!(choice?.awaitingId && primaryIdType && primaryIdNumber.trim());
  const ready = Boolean((firstName.trim() && lastName.trim()) || (primaryIdType && primaryIdNumber.trim()));

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!ready || (choice && !checkDocument)) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const result = await matchGuests({ firstName, lastName, primaryIdType, primaryIdNumber });
        if (!cancelled) setResults(result);
      } catch {
        if (!cancelled) setFailed(true);
      }
    }, 400);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [firstName, lastName, primaryIdType, primaryIdNumber, attempt, ready, choice, checkDocument]);

  function review() {
    setResults(undefined);
    setFailed(false);
    setAttempt(n => n + 1);
    onChange({ choice: undefined, ...choice?.filled });
  }

  async function selectProfile(person: Candidate, replaceDocument: boolean) {
    if (replaceDocument && !window.confirm(
      "This document differs from the one on file. Have you verified this is the same person? Continuing will replace the current ID when check-in is saved."
    )) return;
    setBusy(true);
    try {
      const contact = await confirmedContact(person.id, person.version, lead,
        { firstName, lastName, primaryIdType, primaryIdNumber });
      if (!contact) throw new Error("Profile changed");
      if (!mounted.current) return;
      const patch: Partial<Record<"nationality" | "phone" | "email", string>> = {};
      const filled: GuestChoice["filled"] = { ...choice?.filled };
      const values = { nationality: person.nationality, ...contact };
      if (!guest.nationality && values.nationality) {
        patch.nationality = values.nationality;
        filled.nationality = "";
      }
      if (lead && values.phoneNumber && !guest.phone) {
        patch.phone = values.phoneNumber;
        filled.phone = "";
      }
      if (lead && values.email && !guest.email) {
        patch.email = values.email;
        filled.email = "";
      }
      onChange({
        ...patch,
        ...(!primaryIdType && person.documentType && { primaryIdType: person.documentType }),
        ...(!sameName(guest, person) && { firstName: person.firstName, lastName: person.lastName }),
        choice: {
          id: person.id, version: person.version, replaceDocument, filled, grant: contact.grant,
          primary: !replaceDocument && (!primaryIdNumber.trim() || person.documentMatch) &&
            (!primaryIdType || person.documentType === primaryIdType)
            ? contact.primary : undefined,
          senior: contact.senior,
          awaitingId: !primaryIdType || !primaryIdNumber.trim(),
        },
      });
    } catch {
      if (mounted.current) setFailed(true);
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  if (!ready) return null;
  const verified = results?.matches.some(person => person.id === choice?.id &&
    person.version === choice.version && (person.documentMatch || !person.hasDocument));
  const matchesDocument = results?.matches.some(person => person.documentMatch);
  if (choice && (!checkDocument || (results && (choice.id === "new" ? !matchesDocument : verified)))) return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted p-3 md:col-span-2">
      <input type="hidden" name={prefix + ".profile"} value={choice.id} />
      <input type="hidden" name={prefix + ".version"} value={choice.version ?? ""} />
      {choice.replaceDocument && <input type="hidden" name={prefix + ".replaceDocument"} value="yes" />}
      <p>{choice.id === "new" ? "Different guest. A new profile will be created." :
        "Returning guest selected."}</p>
      <Button type="button" variant="outline" size="sm" onClick={review}>Review match</Button>
    </div>
  );
  if (choice && checkDocument && results && !failed) return (
    <div data-guest-review tabIndex={-1} className="scroll-mt-24 space-y-2 rounded-lg border border-primary p-3 md:col-span-2" role="alert">
      <p>The entered ID does not agree with your selection. Review it before proceeding.</p>
      <Button type="button" variant="outline" onClick={review}>Review ID match</Button>
    </div>
  );
  if (failed) return (
    <div data-guest-review tabIndex={-1} role="alert" className="scroll-mt-24 space-x-3 text-destructive md:col-span-2">
      Could not verify the profile or its stored photos.
      <Button type="button" variant="outline" onClick={review}>Retry</Button>
    </div>
  );
  if (!results) return <p data-guest-review tabIndex={-1} className="scroll-mt-24 text-muted-foreground md:col-span-2">Checking for returning guests...</p>;
  if (!results.matches.length) return null;
  const exact = results.matches.some(person => person.documentMatch);
  return (
    <section data-guest-review tabIndex={-1} aria-live="polite" className="scroll-mt-24 space-y-3 rounded-lg border border-primary/60 bg-accent p-4 md:col-span-2">
      <h3 className="font-semibold text-primary">{exact ? "This ID is already registered." : "Is this a returning guest?"}</h3>
      {results.matches.map(person => {
        const differentName = !sameName(guest, person);
        const replacement = person.hasDocument && !person.documentMatch && !!primaryIdNumber.trim() && !!primaryIdType;
        return (
          <div key={person.id} className="flex flex-wrap items-center justify-between gap-3">
            <div>
              {person.id === suggestedId && <p className="text-xs text-primary">From guest directory</p>}
              <Link className="font-semibold underline underline-offset-4" target="_blank" href={"/guests/" + person.id}>{person.name}</Link>
              <p>{[person.nationality, person.documentType?.replaceAll("_", " "), person.document].filter(Boolean).join(" · ")}</p>
              {person.lastVisit && <p className="text-xs">Last visit {person.lastVisit}</p>}
              {differentName && <p>Verify the name against the ID{lockedName ? " and amend the reservation first" : ""}.</p>}
            </div>
            <Button type="button" disabled={busy || (lockedName && differentName) || (exact && results.matches.length > 1)}
              onClick={() => selectProfile(person, replacement)}>
              {replacement ? "Verify replacement ID" : differentName ? "Use registered name" : "Use this guest"}
            </Button>
          </div>
        );
      })}
      {exact && results.matches.length > 1 && <p>Multiple profiles have this ID. Resolve the duplicate before proceeding.</p>}
      {results.more && !exact && <p>More names match. Enter the ID to narrow the results.</p>}
      {exact ? <p>For a different guest, correct the ID type or number above.</p> :
        <Button type="button" variant="outline" disabled={busy} onClick={() => onChange({ choice: { id: "new", awaitingId: !primaryIdType || !primaryIdNumber.trim() } })}>
          Different guest with this name
        </Button>}
    </section>
  );
}
