/*
 * Where the shop ships. Kept apart from store-checkout.ts so the browser can read it
 * without loading the catalog.
 */

/** We only ship to these countries. */
export const SHIPPING_COUNTRIES = ["US", "CA"] as const;

/** The same list in words, for shoppers. */
export const SHIPPING_REGION = "the US and Canada";

/** A two-letter country code (ISO 3166-1 alpha-2), upper case, or null. */
export function normaliseCountry(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : null;
}

/** Whether we ship to a country. Null when the country is unknown. */
export function shipsTo(country: string | null | undefined): boolean | null {
  const code = normaliseCountry(country);
  if (!code) return null;
  return (SHIPPING_COUNTRIES as readonly string[]).includes(code);
}
