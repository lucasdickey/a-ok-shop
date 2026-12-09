import { EUROPE, isEuropeCountry } from "@/app/lib/europe";

/*
 * Where the shop ships. Kept apart from store-checkout.ts so the browser can read it
 * without loading the catalog. Some product colors ship to the US only: see us-only.ts.
 */

/** We ship to these countries. Some European ones can be opened too, each by its own setting: see europe.ts. */
export const SHIPPING_COUNTRIES = ["US", "CA"] as const;

export type ShippingCountry = (typeof SHIPPING_COUNTRIES)[number];

/** Orders from this subtotal ship free (US dollars, in cents). */
export const FREE_SHIPPING_THRESHOLD_CENTS = 5000;

/** Flat shipping on smaller orders (US dollars, in cents). */
export const FLAT_SHIPPING_CENTS = 999;

/** The same list in words, for shoppers. */
export const SHIPPING_REGION = "the US and Canada";

/** A list of countries we ship to, in words: "the US", "the US and Canada". */
export function regionName(countries: readonly string[] = SHIPPING_COUNTRIES): string {
  const names = countries.map((code) =>
    code === "US" ? "the US" : code === "CA" ? "Canada" : isEuropeCountry(code) ? EUROPE[code].name : code
  );
  if (names.length === 0) return "nowhere";
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** A two-letter country code (ISO 3166-1 alpha-2), upper case, or null. */
export function normaliseCountry(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : null;
}

/**
 * Whether we ship to a country: anywhere we ship, or, given a cart's own list, there.
 * Null when the country is unknown.
 */
export function shipsTo(
  country: string | null | undefined,
  countries: readonly string[] = SHIPPING_COUNTRIES
): boolean | null {
  const code = normaliseCountry(country);
  if (!code) return null;
  return countries.includes(code);
}
