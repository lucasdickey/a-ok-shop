import type { CartOfferTag } from "@/app/lib/cap-offer";
import { SHIPPING_COUNTRIES, normaliseCountry, shipsTo } from "@/app/lib/shipping";
import { openEuropeCountries } from "@/app/lib/europe";

/*
 * Labels put on every Stripe Checkout Session, so Stripe's records show where each
 * checkout came from: the visitor's country, how it started, the analytics visitor id, and
 * the post or ad whose link brought the visitor (app/lib/source-tag.ts), and the cart offer the
 * shopper took, if any (app/lib/cap-offer.ts). With them, the weekly numbers can leave out automated runs and test traffic. No IP
 * address, name or email is stored here.
 */

/** How a checkout started. */
export const CHECKOUT_CHANNELS = [
  "site", // the cart's Checkout button
  "monthly_deal", // the monthly deals page
  "agent_browser", // the begin_checkout tool, for an AI agent in the visitor's browser (WebMCP)
  "agent_api", // the agent checkout API (ACP)
] as const;
export type CheckoutChannel = (typeof CHECKOUT_CHANNELS)[number];

/** The channels a browser may name itself; the others are set by their own routes. */
const BROWSER_CHANNELS: readonly CheckoutChannel[] = ["site", "agent_browser"];

/** Reads the channel a browser sent. Anything unknown counts as the cart's button. */
export function parseBrowserChannel(value: unknown): CheckoutChannel {
  return BROWSER_CHANNELS.find((channel) => channel === value) ?? "site";
}

/** The visitor's country, from the header Vercel adds to every request. Null when absent. */
export function visitorCountry(headers: Pick<Headers, "get">): string | null {
  return normaliseCountry(headers.get("x-vercel-ip-country"));
}

/**
 * The analytics (PostHog) visitor id the browser sent. Kept only if it looks like one of
 * PostHog's generated ids (letters, digits, dashes, underscores), so nothing personal,
 * such as an email, ends up in Stripe.
 */
export function parseAnalyticsId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const id = value.trim();
  return /^[A-Za-z0-9_-]{8,200}$/.test(id) ? id : null;
}

export type CheckoutLabels = {
  channel: CheckoutChannel;
  visitor_country: string;
  ships_to_visitor_country: "yes" | "no" | "unknown";
  posthog_distinct_id?: string;
  /** The tag of the post or ad whose link brought the visitor, such as "x01". */
  source_tag?: string;
  /** "cap": the cart holds a cap added from the cart's cap offer. */
  cart_offer?: CartOfferTag;
};

/** The labels for one checkout, as Stripe metadata (strings only). */
export function buildCheckoutLabels(input: {
  channel: CheckoutChannel;
  country: string | null;
  analyticsId?: string | null;
  /** Already checked with parseSourceTag. */
  sourceTag?: string | null;
  /** Already checked against the cart with cartOfferTag. */
  cartOffer?: CartOfferTag | null;
}): CheckoutLabels {
  const ships = shipsTo(input.country, [...SHIPPING_COUNTRIES, ...openEuropeCountries()]);
  return {
    channel: input.channel,
    visitor_country: input.country ?? "unknown",
    ships_to_visitor_country: ships === null ? "unknown" : ships ? "yes" : "no",
    ...(input.analyticsId ? { posthog_distinct_id: input.analyticsId } : {}),
    ...(input.sourceTag ? { source_tag: input.sourceTag } : {}),
    ...(input.cartOffer ? { cart_offer: input.cartOffer } : {}),
  };
}

/** Reads the `dry_run` flag: true, or the strings "true" and "1". */
export function isDryRun(value: unknown): boolean {
  return value === true || value === "true" || value === "1";
}
