import type Stripe from "stripe";
import { EUROPE, isEuropeCountry } from "@/app/lib/europe";

/*
 * Where the shop ships. Kept apart from store-checkout.ts so the browser can read it
 * without loading the catalog. Some product colors ship to the US only: see us-only.ts.
 */

/** We ship to these countries. Some European ones can be opened too, each by its own setting: see europe.ts. */
export const SHIPPING_COUNTRIES = ["US", "CA"] as const;

export type ShippingCountry = (typeof SHIPPING_COUNTRIES)[number];

/**
 * Orders from this subtotal ship free (US dollars, in cents), to the US and Canada alike: one Stripe
 * checkout takes both, at one rate. $30 is the price of the cheapest garment, so every garment on sale
 * shows free shipping, in the shop and in Google's listings. Each full-price order still keeps a profit
 * after Printful's item and shipping (to 19 December 2026: US tee $4.95, hoodie or sweatshirt $8.79, cap
 * $4.69 a parcel; Canada tee $8.59, hoodie $10.59), the sales tax Printful charges on them (up to 11.5%
 * in the US, or 10.75% of the retail price in California; 5-15% GST/HST in Canada) and Stripe's fee: at
 * the highest rates a lone 2XL $30 tee keeps about $6 in the US and $2 to Canada. The game's 25% code
 * comes off after shipping is set, so a lone $30 tee with it loses up to $5 to Canada and $0.25 as a US
 * 2XL. Until 19 December 2026 the line was $50.
 */
export const FREE_SHIPPING_THRESHOLD_CENTS = 3000;

/** Flat shipping on smaller orders (US dollars, in cents). */
export const FLAT_SHIPPING_CENTS = 999;

/**
 * A download (tagged "digital" in the catalog, like the machine-payable sticker): nothing is printed or
 * shipped, so the agent purchase charges it no shipping and its page names no shipping, country or
 * delivery date.
 */
export function shipsNothing(product: { tags?: readonly string[] }): boolean {
  return (product.tags ?? []).some((tag) => tag.toLowerCase() === "digital");
}

/**
 * The downloads a person can put in the cart (products tagged "digital" that aren't agent-only), by
 * handle, so the cart can leave them out of shipping and express: a cart line keeps no product tags,
 * and the catalog is too big for the browser. Checkout reads the tag itself (priceStoreCart). A test
 * checks this list against the catalog (tests/cart-downloads.test.ts).
 */
export const DOWNLOAD_HANDLES: ReadonlySet<string> = new Set<string>([]);

/** True for a cart line that is a download: it ships nothing and has no express. */
export function isDownloadHandle(handle: string | null | undefined): boolean {
  return Boolean(handle) && DOWNLOAD_HANDLES.has(handle!);
}

/** True for a cart holding downloads alone: no shipping charge, no address, nothing to wait for. */
export function cartShipsNothing(handles: readonly (string | null | undefined)[]): boolean {
  return handles.length > 0 && handles.every(isDownloadHandle);
}

/** What the cart says in place of shipping for a cart of downloads alone. */
export const DOWNLOAD_CART_NOTE =
  "A download: nothing is printed or shipped. Your download link is on the page right after you pay, and in your email. Sold to buyers in the US and Canada.";

/** The line above Stripe's Pay button for a checkout of downloads alone. */
export const DOWNLOAD_CHECKOUT_NOTE =
  "Your download link appears on the next page as soon as you pay, and comes by email too. Nothing is printed or shipped.";

/** Why a checkout with a download is refused for a visitor outside the US and Canada, or whose country is unknown. */
export const DOWNLOAD_COUNTRY_NOTE =
  "Downloads are sold to buyers in the US and Canada only, and we couldn't confirm you're there. Remove the download from your cart to check out.";

/** Where a buyer writes when a download won't download or open. */
export const DOWNLOAD_HELP_EMAIL = "info@a-ok.ai";

/** Why the AI-agent, ChatGPT and monthly-deal checkouts refuse a download. */
export const DOWNLOAD_SHOP_ONLY_NOTE = "Downloads are sold through the shop's own cart only. Remove the download to check out here.";

/**
 * Express shipping, to US addresses only (US dollars, in cents): EXPRESS_SHIPPING_CENTS for the first
 * piece, plus EXPRESS_EXTRA_TEE_CENTS for each further tee and EXPRESS_EXTRA_HEAVY_CENTS for each
 * further hoodie or sweatshirt (expressShippingCents). Always charged: free shipping from
 * FREE_SHIPPING_THRESHOLD_CENTS is for standard shipping alone. The shopper picks it in the cart, and
 * checkout then opens for US addresses only, with express alone (app/lib/store-checkout.ts).
 *
 * Printful's express quotes for this account (11 December 2026, to New York): one tee $9.99; one
 * hoodie, crewneck or M2480 sweatshirt $12.49; two tees $12.19; a tee and a hoodie $14.69; two hoodies
 * or two sweatshirts $18.99; plus its $0.40 per-order surcharge until 17 January 2027. So a second tee
 * adds $2.20 and a second hoodie or sweatshirt $6.50, and a mixed order counts the hoodie first. These
 * prices cover each quote with the surcharge, and each further piece adds a little more than Printful's
 * step, so bigger, unquoted orders keep a small margin. Printful offers no express on the embroidered
 * cap or the Stanley/Stella Chaser hoodie, and the Fuzzy Spectrum sweatshirt, placed by hand, goes
 * standard only (delivery-time.ts, NO_EXPRESS_HANDLES).
 */
export const EXPRESS_SHIPPING_CENTS = 1299;

/** Express for each tee after the first piece. */
export const EXPRESS_EXTRA_TEE_CENTS = 250;

/** Express for each hoodie or sweatshirt after the first piece. */
export const EXPRESS_EXTRA_HEAVY_CENTS = 699;

/** The catalog's productType for a tee; every other garment is priced as a hoodie or sweatshirt. */
const TEE_TYPE = "T-Shirts";

/**
 * What express costs for an order: its pieces, each with the product's catalog type and how many.
 * A hoodie or sweatshirt counts as the first piece where there is one. Zero for no pieces.
 */
export function expressShippingCents(pieces: readonly { productType?: string; quantity: number }[]): number {
  let tees = 0;
  let heavy = 0;
  for (const piece of pieces) {
    const count = Number.isFinite(piece.quantity) ? Math.max(0, Math.floor(piece.quantity)) : 0;
    if (piece.productType === TEE_TYPE) tees += count;
    else heavy += count;
  }
  if (tees + heavy === 0) return 0;
  const extraHeavy = Math.max(0, heavy - 1);
  const extraTees = heavy > 0 ? tees : tees - 1;
  return EXPRESS_SHIPPING_CENTS + extraHeavy * EXPRESS_EXTRA_HEAVY_CENTS + extraTees * EXPRESS_EXTRA_TEE_CENTS;
}

/**
 * The hoodies and sweatshirts that can go express, so the cart can show what express costs: a cart line
 * keeps no product type, and the catalog is too big for the browser. Every other line that can go express
 * is a tee. Archived products are left out, since checkout refuses them. A test checks this list against
 * the catalog's types (tests/express-cart.test.ts).
 */
export const EXPRESS_HEAVY_HANDLES: ReadonlySet<string> = new Set([
  "same-vibes-but-more",
  "a-ok-recursive-monk-tee",
  "a-ok-for-america",
  "a-ok-blueprint-sweatshirt",
  "a-ok-escape-key-hoodie",
  "a-ok-drift-hoodie",
  "a-ok-deepfake-hoodie",
  "a-ok-bubble-hoodie",
  "1984-ape",
  "ape-ocalypse-drip-dress-for-the-unknown",
]);

/**
 * What express costs for a cart that can go express, from each line's handle: the sum checkout charges
 * (expressShippingCents). A download ships nothing, so it adds nothing.
 */
export function expressCartCents(lines: readonly { handle?: string | null; quantity: number }[]): number {
  return expressShippingCents(
    lines.filter((line) => !isDownloadHandle(line.handle)).map((line) => ({
      productType: line.handle && EXPRESS_HEAVY_HANDLES.has(line.handle) ? "Hoodies" : TEE_TYPE,
      quantity: line.quantity,
    }))
  );
}

/** The one country express goes to. Printful's US express needs the buyer's phone number. */
export const EXPRESS_COUNTRY = "US";

/** The shipping rate's metadata key and value that mark an express order for the webhook. */
export const SHIPPING_SPEED_KEY = "speed";
export const EXPRESS_SPEED = "express";

/*
 * The buyer's phone number, for Printful's express. An express checkout turns on Stripe's own phone
 * field, which Stripe requires, and the webhook reads it from the session's customer details. Before
 * 11 December 2026 checkout asked in an optional field of its own, keyed PHONE_FIELD_KEY; a checkout
 * opened then can still be paid within Stripe's 24 hours, so that field is still read.
 */

/** Stripe's key for the older optional field. */
export const PHONE_FIELD_KEY = "phone";

/** The phone number typed in that older field: 10 digits, or 11 starting with 1; "" when empty or anything else. */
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

/** For a visitor in Canada, where a bare "$" reads as Canadian dollars: checkout charges US dollars. Null elsewhere. */
export function dollarsNote(country: string | null | undefined): string | null {
  return normaliseCountry(country) === "CA" ? "Prices are in US dollars." : null;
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
