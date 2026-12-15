import flagCountries from "flag-icons/country.json";

const regions = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
const aliases: Record<string, string[]> = {
  AU: ["Australian"], BR: ["Brazilian"], CA: ["Canadian"], CH: ["Swiss"],
  CN: ["Chinese"], DE: ["German"], ES: ["Spanish"], FR: ["French"],
  GB: ["British", "UK", "Britain", "Great Britain", "United Kingdom"],
  HK: ["Hong Konger"], ID: ["Indonesian"], IN: ["Indian"], IT: ["Italian"],
  JP: ["Japanese"], KR: ["Korean", "South Korean", "Republic of Korea"],
  MY: ["Malaysian"], NL: ["Dutch", "Holland"], NZ: ["New Zealander"],
  PH: ["Filipino", "Filipina", "Philippine", "Filipino citizen", "Philippine citizen", "The Philippines"],
  RU: ["Russian", "Russian Federation"], SA: ["Saudi", "Saudi Arabian"],
  SG: ["Singaporean"], TH: ["Thai"], TW: ["Taiwanese"], UA: ["Ukrainian"],
  US: ["American", "USA", "U.S.A.", "U.S.", "United States of America"],
  VN: ["Vietnamese", "Viet Nam"],
};

export function normalizeNationality(value: string) {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export const nationalityCountries = flagCountries.filter(country => country.iso || country.code === "xk")
  .map(country => {
    const code = country.code.toUpperCase();
    const name = regions.of(code) ?? country.name;
    const names = [...new Set([name, country.name, code, ...(aliases[code] ?? [])])];
    return { code, name, names, search: names.map(normalizeNationality) };
  })
  .sort((a, b) => a.name.localeCompare(b.name, "en"));

export type NationalityCountry = typeof nationalityCountries[number];

const nationalityByValue = new Map(nationalityCountries.flatMap(country =>
  country.search.map(key => [key, country] as const),
));

export function countryForNationality(value: string | null | undefined) {
  return value ? nationalityByValue.get(normalizeNationality(value)) : undefined;
}

export function nationalityFilterValues(value: string) {
  return [...new Set([value, ...(countryForNationality(value)?.names ?? [])])];
}
