"use client";

import { useId, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import { Popover } from "radix-ui";
import { countryForNationality, nationalityCountries, normalizeNationality } from "@/lib/nationalities";
import { CountryFlag } from "./nationality-label";
import { Button } from "./button";
import { Input } from "./input";
import { Label } from "./label";

const batch = 36;

export function NationalityPicker({ name, value, defaultValue, onChange, required, filter = false, legacyChoices = [] }: {
  name: string;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  required?: boolean;
  filter?: boolean;
  legacyChoices?: string[];
}) {
  const id = useId();
  const listId = id + "-countries";
  const input = useRef<HTMLInputElement>(null);
  const [local, setLocal] = useState(defaultValue ?? "");
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(batch);
  const [active, setActive] = useState(-1);
  const current = value ?? local;
  const selected = countryForNationality(current);
  const keyword = normalizeNationality(query);

  const options = useMemo(() => {
    const countries = nationalityCountries.filter(country => country.search.some(label => label.includes(keyword)));
    const known = countries.map(country => ({ code: country.code, name: country.name, value: country.name }));
    const older = legacyChoices.filter(entry => !countryForNationality(entry) &&
      normalizeNationality(entry).includes(keyword)).map(entry => ({ code: "", name: entry, value: entry }));
    // Put the property country first when browsing the full list.
    if (!keyword) {
      const local = known.findIndex(country => country.code === "PH");
      if (local > 0) known.unshift(known.splice(local, 1)[0]);
    }
    const empty = { code: "", name: filter ? "All nationalities" : "Clear nationality", value: "" };
    return [...(!required && !keyword && (filter || current) ? [empty] : []), ...known, ...older];
  }, [keyword, required, filter, current, legacyChoices]);

  const shown = options.slice(0, limit);
  const placeholder = filter ? "All nationalities" : "Select country";
  const currentCode = selected?.code;
  function choose(next: string) {
    if (value === undefined) setLocal(next);
    onChange?.(next);
    setOpen(false);
  }

  return <div className="min-w-0 space-y-2">
    <Label htmlFor={id}>Nationality{required ? " *" : ""}</Label>
    <input type="hidden" name={name} value={current} />
    <Popover.Root open={open} onOpenChange={next => {
      if (next) {
        setQuery("");
        setLimit(batch);
        setActive(-1);
      }
      setOpen(next);
    }}>
      <Popover.Trigger asChild>
        <Button id={id} type="button" variant="ghost"
          data-required-nationality-missing={required && !current ? "" : undefined}
          aria-label={"Nationality, " + (selected?.name || current || placeholder) + (required ? ", required" : "")}
          className="h-10 w-full justify-start gap-2 border-input bg-popover px-3 text-base font-normal text-popover-foreground hover:border-primary hover:bg-popover aria-expanded:bg-popover md:text-sm dark:hover:bg-popover">
          {currentCode && <CountryFlag code={currentCode} />}
          <span className={"truncate " + (!current ? "text-muted-foreground" : "")}>{selected?.name || current || placeholder}</span>
          <ChevronDown className="ml-auto size-4 shrink-0 text-muted-foreground" aria-hidden />
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={6} collisionPadding={10}
          onOpenAutoFocus={event => { event.preventDefault(); input.current?.focus(); }}
          className="z-[60] flex max-h-[var(--radix-popover-content-available-height)] w-[min(21rem,calc(100vw-20px))] flex-col overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-xl">
          <div className="relative border-b p-2.5">
            <Search className="pointer-events-none absolute left-5 top-5 size-4 text-muted-foreground" aria-hidden />
            <Input ref={input} type="search" role="combobox" aria-label="Search countries" aria-autocomplete="list"
              aria-controls={listId} aria-expanded={open} aria-activedescendant={active >= 0 ? listId + "-" + active : undefined}
              autoComplete="off" placeholder="Search by country or code" className="pl-9"
              value={query} onChange={event => { setQuery(event.target.value); setActive(-1); setLimit(batch); }}
              onKeyDown={event => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  const match = shown[active] ?? (keyword && shown.length === 1 ? shown[0] : undefined);
                  if (match) choose(match.value);
                }
                if ((event.key === "ArrowDown" || event.key === "ArrowUp") && shown.length) {
                  event.preventDefault();
                  const next = event.key === "ArrowDown" ? (active + 1) % shown.length :
                    active <= 0 ? shown.length - 1 : active - 1;
                  setActive(next);
                  document.getElementById(listId + "-" + next)?.scrollIntoView({ block: "nearest" });
                }
              }} />
          </div>
          <div className="min-h-0 overflow-y-auto p-1.5">
            <div id={listId} role="listbox" aria-label="Countries">
              {shown.map((option, index) => {
                const chosen = option.code ? option.code === currentCode : option.value === current;
                return (
                  <button key={option.code || option.value} id={listId + "-" + index} type="button"
                    role="option" aria-selected={chosen} tabIndex={-1}
                    className={"flex min-h-9 w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-muted " +
                      (active === index ? "bg-muted" : "")}
                    onClick={() => choose(option.value)}>
                    {option.code && <CountryFlag code={option.code} />}
                    <span className="flex-1">{option.name}</span>
                    {chosen && <Check className="size-4 shrink-0 text-primary" aria-hidden />}
                  </button>
                );
              })}
            </div>
            {!shown.length && <p role="status" className="px-3 py-4 text-sm text-muted-foreground">No countries match.</p>}
            {shown.length < options.length && <Button type="button" variant="ghost" className="mt-1 w-full text-primary"
              onClick={() => setLimit(count => count + batch)}>Show more countries</Button>}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  </div>;
}
