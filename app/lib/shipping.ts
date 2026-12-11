import type Stripe from "stripe";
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

/**
 * Express shipping, per order, to US addresses only (US dollars, in cents). Always charged: free
 * shipping from FREE_SHIPPING_THRESHOLD_CENTS is for standard shipping alone. Checkout offers it beside
 * standard (app/lib/store-checkout.ts), and Printful gets the order with its Express method.
 *
 * Printful's express quotes for this account (11 December 2026, to New York): $9.99 for one tee,
 * $12.49 for one hoodie or crewneck, $12.19 for two tees, $14.69 for a tee and a hoodie, plus its $0.40
 * holiday surcharge per order (on standard too). $12.99 covers one- and two-item orders; the shop
 * takes the gap on bigger ones. Printful offers no express on the embroidered cap (delivery-time.ts).
 */
export const EXPRESS_SHIPPING_CENTS = 1299;

/** The one country express goes to. Printful's US express needs the buyer's phone number. */
export const EXPRESS_COUNTRY = "US";

/** The shipping rate's metadata key and value that mark an express order for the webhook. */
export const SHIPPING_SPEED_KEY = "speed";
export const EXPRESS_SPEED = "express";

/*
 * The buyer's phone number, for Printful's express. Stripe's own phone field, once on, is required of
 * every buyer, so the checkout asks in an optional field of its own instead, and only when it offers
 * express: standard buyers can leave it empty, as before. Digits only, 10 (or 11 with a leading 1).
 */

/** Stripe's key for the field: letters and digits only. */
export const PHONE_FIELD_KEY = "phone";

/** What the buyer sees above the field. Stripe allows 50 characters and marks it optional itself. */
export const PHONE_FIELD_LABEL = "Phone number, needed for Express";

/** The optional phone field on Stripe's checkout page. */
export function expressPhoneField(): Stripe.Checkout.SessionCreateParams.CustomField {
  return {
    key: PHONE_FIELD_KEY,
    label: { type: "custom", custom: PHONE_FIELD_LABEL },
    type: "numeric",
    optional: true,
    numeric: { minimum_length: 10, maximum_length: 11 },
  };
}

/** The phone number typed in that field: 10 digits, or 11 starting with 1; "" when empty or anything else. */
export function phoneFromSession(session: Pick<Stripe.Checkout.Session, "custom_fields">): string {
  const field = session.custom_fields?.find((entry) => entry.key === PHONE_FIELD_KEY);
  const raw = field?.type === "numeric" ? field.numeric?.value : null;
  const digits = typeof raw === "string" ? raw.replace(/\D/g, "") : "";
  return /^1?\d{10}$/.test(digits) ? digits : "";
}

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
