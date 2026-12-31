import { FREE_SHIPPING_THRESHOLD_CENTS, normaliseCountry } from "@/app/lib/shipping";

/*
 * The cart's cap offer (app/components/cart/CapOffer.tsx): one plain line offering the A-OK cap to a
 * US cart that is under the free-shipping mark and would reach it with the cap. A matching tee goes
 * before it (app/lib/cart-suggestion.ts), so it shows where there is none to offer. No timer, no
 * pressure, nothing for Canada (the cap ships to the US only, app/lib/us-only.ts) or for a cart
 * that already ships free. A checkout holding a cap added from that line is tagged on its Stripe
 * record (`cart_offer: "cap"`, app/lib/checkout-labels.ts), so sales from it can be counted.
 *
 * Kept free of catalog imports so the browser can load it. The cap itself (price, colours,
 * pictures) comes from the catalog, through /api/cap-offer.
 */

/** The cap's product handle in product-catalog.json. */
export const CAP_OFFER_HANDLE = "a-ok-cap";

/** What the cart line and the Stripe record carry when the cap came from the offer. */
export const CAP_OFFER_TAG = "cap";
export type CartOfferTag = typeof CAP_OFFER_TAG;

/** The cap as the offer shows it, from the catalog. */
export type CapOfferProduct = {
  handle: string;
  title: string;
  /** One cap, in cents. */
  priceCents: number;
  /** Each colour on sale, with its picture and that picture's alt text (which marks a drawn mockup). */
  variants: Array<{ id: string; color: string; image: string; imageAlt?: string }>;
};

/**
 * Whether the offer fits the cart: a US visitor, a cart with something in it and no cap, under the
 * free-shipping mark, and over it once the cap is added (so the line's promise holds). A visitor
 * whose country is unknown, and a line whose product isn't known yet, get no offer.
 */
export function showsCapOffer(input: {
  country: string | null | undefined;
  subtotalCents: number;
  lines: ReadonlyArray<{ handle?: string | null }>;
  capPriceCents: number;
}): boolean {
  const { subtotalCents, lines, capPriceCents } = input;
  if (normaliseCountry(input.country) !== "US") return false;
  if (lines.length === 0 || lines.some((line) => !line.handle || line.handle === CAP_OFFER_HANDLE)) return false;
  if (!Number.isFinite(subtotalCents) || !Number.isFinite(capPriceCents) || capPriceCents <= 0) return false;
  return subtotalCents < FREE_SHIPPING_THRESHOLD_CENTS && subtotalCents + capPriceCents >= FREE_SHIPPING_THRESHOLD_CENTS;
}

/**
 * What the browser sends as a checkout's `cart_offer`: "cap" when some cart line came from the offer.
 * The drawer, the agent's begin_checkout and the monthly-deal page all send it; the server still
 * checks it against the cart (cartOfferTag).
 */
export function cartOfferField(lines: ReadonlyArray<{ offer?: string | null }>): CartOfferTag | undefined {
  return lines.some((line) => line.offer === CAP_OFFER_TAG) ? CAP_OFFER_TAG : undefined;
}

/**
 * The offer tag for a checkout: "cap" only when the browser says the cap came from the offer and
 * the cart, as the server reads it, really holds the cap. Anything else is no tag.
 */
export function cartOfferTag(value: unknown, cartHandles: ReadonlyArray<string | null | undefined>): CartOfferTag | null {
  return value === CAP_OFFER_TAG && cartHandles.includes(CAP_OFFER_HANDLE) ? CAP_OFFER_TAG : null;
}
