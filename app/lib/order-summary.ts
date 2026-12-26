import type Stripe from "stripe";
import { findCatalogVariant } from "@/app/lib/catalog";
import { MONTHLY_DEAL, isMonthlyDealVariant } from "@/app/lib/monthly-deal";
import { isRefundedOrCancelled } from "@/app/lib/gift-card";
import { isOrderRef } from "@/app/lib/gift-card-link";
import { listAllLineItems, pickedExpress } from "@/app/lib/paid-orders";
import { checkoutPlacingDays } from "@/app/lib/placing-days";
import { SHIPPING_COUNTRIES } from "@/app/lib/shipping";
import { EUROPE_COUNTRIES } from "@/app/lib/europe";
import type { DeliveryCountry } from "@/app/lib/delivery-time";
import { cartDownloads, cartDownloadsOnly, downloadLink, downloadLinkSecret } from "@/app/lib/downloads";

/*
 * What the monthly-deal thank-you page (app/monthly-deals/success/page.tsx) shows about an order,
 * through POST /api/monthly-deals/checkout-session. Anyone who has, or guesses, an order reference
 * can ask, so the answer holds only what the page shows: each item's name, size, colour, how many
 * and its amount, the order's subtotal, shipping, tax, discount and total, and the countries its checkout let it
 * ship to (so the page names the US time alone for a US-only order). Never the buyer's name, email,
 * phone or address: Stripe's own receipt carries those. It is built field by field, so nothing
 * else from the Stripe order can slip through, and only for a Checkout Session that is paid and not
 * refunded in full or cancelled (the same rule as the gift card, app/lib/gift-card.ts). An order a code
 * brought to $0 counts as paid: Stripe marks it "no payment required".
 *
 * For an order holding a download (app/lib/downloads.ts), the answer adds a fresh download link for each,
 * good for an hour and only for that order's file: the shop's thank-you page shows them as its Download
 * buttons. Whoever has the order reference can download the file, as with any download shop.
 */

export type OrderSummaryLine = {
  name: string;
  size?: string;
  color?: string;
  quantity: number;
  /** In the currency's smallest unit, like cents. */
  amountTotal: number;
};

export type OrderSummary = {
  lines: OrderSummaryLine[];
  currency: string;
  amountSubtotal: number;
  amountShipping: number;
  amountTax: number;
  /** What discount codes took off; the lines' amounts already count it. */
  amountDiscount: number;
  amountTotal: number;
  /**
   * The countries this order's checkout offered (app/lib/us-only.ts): ["US"] for the monthly deal, or
   * the one European country an order was made for (app/lib/europe.ts).
   */
  shipsTo: DeliveryCountry[];
  /** True when the buyer paid for express, which has its own delivery time. */
  express: boolean;
  /** True when some items were priced in pairs, 10% less each (app/lib/sets.ts): the lines' amounts already count it. */
  pairPrices: boolean;
  /** Business days to allow for placing this order with Printful (app/lib/placing-days.ts): 0 when nobody has to. */
  placingDays: number;
  /**
   * The downloads in this order, each with a fresh link (a path on this site), or a null link when the shop
   * can't make one (PRINT_FILES_GITHUB_TOKEN isn't set). Empty for an order with none.
   */
  downloads: OrderSummaryDownload[];
  /** True when the order holds downloads alone: nothing to print, ship or track. */
  downloadsOnly: boolean;
};

export type OrderSummaryDownload = { title: string; url: string | null };

type SessionReader = {
  checkout: {
    sessions: {
      retrieve: (id: string, params?: Stripe.Checkout.SessionRetrieveParams) => Promise<Stripe.Checkout.Session>;
      listLineItems: (
        id: string,
        params: Stripe.Checkout.SessionListLineItemsParams
      ) => Promise<{ data: Stripe.LineItem[]; has_more: boolean }>;
    };
  };
};

const cents = (value: number | null | undefined) => (typeof value === "number" && Number.isFinite(value) ? value : 0);

/** The countries the checkout offered, from the session's own setting; the US and Canada if it has none. */
function offeredCountries(session: Stripe.Checkout.Session): DeliveryCountry[] {
  const allowed: readonly string[] = session.shipping_address_collection?.allowed_countries ?? [];
  const offered: DeliveryCountry[] = [
    ...SHIPPING_COUNTRIES.filter((country) => allowed.includes(country)),
    ...EUROPE_COUNTRIES.filter((country) => allowed.includes(country)),
  ];
  return offered.length > 0 ? offered : [...SHIPPING_COUNTRIES];
}

/** The metadata the shop wrote on a line's product at checkout: size, colour, variant id. */
function lineMetadata(lineItem: Stripe.LineItem): Record<string, string> {
  const product = lineItem.price?.product;
  return product && typeof product !== "string" && !product.deleted ? product.metadata ?? {} : {};
}

/** A line's name, size and colour from the shop's own records: the catalog's title where it knows the variant. */
function toLine(lineItem: Stripe.LineItem): OrderSummaryLine {
  const metadata = lineMetadata(lineItem);
  const variantId = metadata.variantId ?? "";
  const title = isMonthlyDealVariant(variantId)
    ? MONTHLY_DEAL.title
    : findCatalogVariant(variantId)?.product.title;
  const quantity = Number.isInteger(lineItem.quantity) && (lineItem.quantity ?? 0) > 0 ? (lineItem.quantity as number) : 1;
  return {
    // The shop writes each line's description at checkout ("Title - Colour / Size"): no buyer text.
    name: title || lineItem.description || "Item",
    ...(metadata.size ? { size: metadata.size } : {}),
    ...(metadata.color ? { color: metadata.color } : {}),
    quantity,
    amountTotal: cents(lineItem.amount_total),
  };
}

/**
 * Whether a Checkout order is paid for and stands: complete, paid (or brought to $0 by a code, which Stripe
 * marks "no payment required"), and not refunded in full or cancelled. Needs the session's
 * payment_intent.latest_charge expanded.
 */
export function isPaidOrder(session: Stripe.Checkout.Session): boolean {
  if (session.status !== "complete") return false;
  if (session.payment_status !== "paid" && session.payment_status !== "no_payment_required") return false;
  return !isRefundedOrCancelled(session.payment_intent);
}

/** The summary of a paid order from Stripe's record of it: nothing about the buyer. */
export function summarizeOrder(
  session: Stripe.Checkout.Session,
  lineItems: Stripe.LineItem[],
  now: Date = new Date(),
  env: Record<string, string | undefined> = process.env
): OrderSummary {
  const variantIds = lineItems.map((lineItem) => lineMetadata(lineItem).variantId ?? "");
  const express = pickedExpress(session);
  const secret = downloadLinkSecret(env);
  return {
    lines: lineItems.map(toLine),
    currency: typeof session.currency === "string" ? session.currency : "usd",
    amountSubtotal: cents(session.amount_subtotal),
    amountShipping: cents(session.total_details?.amount_shipping),
    amountTax: cents(session.total_details?.amount_tax),
    amountDiscount: cents(session.total_details?.amount_discount),
    amountTotal: cents(session.amount_total),
    shipsTo: offeredCountries(session),
    express,
    // Written at checkout (app/lib/store-checkout.ts), only when there are any.
    pairPrices: Boolean(session.metadata?.set_items),
    placingDays: checkoutPlacingDays(variantIds, express),
    downloads: cartDownloads(variantIds).map((download) => ({
      title: download.title,
      url: secret ? downloadLink(session.id, download.path, secret, now) : null,
    })),
    downloadsOnly: cartDownloadsOnly(variantIds),
  };
}

/**
 * The summary for an order reference, or null for a malformed or unknown reference, an agent
 * order (a PaymentIntent, which has no thank-you page here), an order that isn't paid, or one
 * refunded in full or cancelled. All of these get the same "not found", so the answer never tells
 * which. The payment and its charge come back in the same Stripe call, so the refund check costs
 * nothing.
 */
export async function loadOrderSummary(
  stripe: SessionReader,
  ref: unknown,
  now: Date = new Date(),
  env: Record<string, string | undefined> = process.env
): Promise<OrderSummary | null> {
  if (!isOrderRef(ref) || !ref.startsWith("cs_")) return null;
  try {
    const session = await stripe.checkout.sessions.retrieve(ref, {
      expand: ["payment_intent.latest_charge", "shipping_cost.shipping_rate"],
    });
    if (!isPaidOrder(session)) return null;
    return summarizeOrder(session, await listAllLineItems(stripe, ref), now, env);
  } catch (error) {
    // Stripe answers an unknown id with an error: the order simply isn't found.
    const code = (error as { code?: string })?.code;
    const status = (error as { statusCode?: number })?.statusCode;
    if (code === "resource_missing" || status === 404) return null;
    throw error;
  }
}

export type OrderSummaryAnswer = { status: number; body: { order: OrderSummary } | { error: string } };

type HeaderReader = { get(name: string): string | null };

/**
 * The lookup's whole answer, kept apart from the route so it can be tested without Stripe or
 * Redis. The reference comes in the request body, so it stays out of the address and request
 * logs. A malformed reference is refused before anything is counted or asked; every well-formed
 * one counts against the gift card's lookup limit (app/lib/gift-card-limit.ts), checked before
 * Stripe is asked, so a "slow down" answer says nothing about whether the order exists.
 */
export async function answerOrderSummary(
  body: unknown,
  headers: HeaderReader,
  deps: {
    stripe: SessionReader | null;
    lookupAllowed: (headers: HeaderReader) => Promise<boolean>;
    logError?: (error: unknown) => void;
  }
): Promise<OrderSummaryAnswer> {
  const ref = body && typeof body === "object" ? (body as { ref?: unknown }).ref : undefined;
  if (!isOrderRef(ref) || !ref.startsWith("cs_")) return { status: 400, body: { error: "Order reference is required" } };
  if (!deps.stripe) return { status: 503, body: { error: "Order lookup unavailable" } };
  if (!(await deps.lookupAllowed(headers))) return { status: 429, body: { error: "Too many lookups" } };
  try {
    const order = await loadOrderSummary(deps.stripe, ref);
    if (!order) return { status: 404, body: { error: "Order not found" } };
    return { status: 200, body: { order } };
  } catch (error) {
    deps.logError?.(error);
    return { status: 502, body: { error: "Order lookup unavailable" } };
  }
}
