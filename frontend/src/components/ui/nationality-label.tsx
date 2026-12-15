import { countryForNationality } from "@/lib/nationalities";

export function CountryFlag({ code }: { code: string }) {
  return <span aria-hidden="true" className={"fi fi-" + code.toLowerCase() + " shrink-0 rounded-[2px] ring-1 ring-border"} />;
}

export function NationalityLabel({ value, empty = "—" }: { value?: string | null; empty?: string }) {
  const country = countryForNationality(value);
  if (!country) return <>{value || empty}</>;
  return <span className="inline-flex items-center gap-2">
    <CountryFlag code={country.code} />{country.name}
  </span>;
}
