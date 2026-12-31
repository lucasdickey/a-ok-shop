import { FLAT_SHIPPING_CENTS, FREE_SHIPPING_THRESHOLD_CENTS, SHIPPING_COUNTRIES, normaliseCountry } from "@/app/lib/shipping";

/*
 * The cart's free-shipping note (app/components/cart/FreeShippingNote.tsx): how far a cart is
 * from shipping free. It reads the same rule checkout charges (app/lib/shipping.ts and
 * priceStoreCart in app/lib/store-checkout.ts): free from the threshold, else a flat rate,
 * decided on the subtotal before any discount code, the same for the US and Canada.
 *
 * Kept free of catalog imports so the browser can load it.
 */

export { FLAT_SHIPPING_CENTS, FREE_SHIPPING_THRESHOLD_CENTS };

/** Dollars (as the cart keeps them) to whole cents, without floating-point drift. */
export function toCents(dollars: number): number {
  return Number.isFinite(dollars) ? Math.round(dollars * 100) : 0;
}

export type FreeShippingProgress = {
  qualifies: boolean;
  /** How much more the cart needs, in cents; 0 once it ships free. */
  remainingCents: number;
  /** 0-100, for the bar. */
  percent: number;
};

export function freeShippingProgress(subtotalCents: number): FreeShippingProgress {
  const subtotal = Number.isFinite(subtotalCents) ? Math.max(0, Math.round(subtotalCents)) : 0;
  const remainingCents = Math.max(0, FREE_SHIPPING_THRESHOLD_CENTS - subtotal);
  return {
    qualifies: remainingCents === 0,
    remainingCents,
    percent: Math.min(100, Math.floor((subtotal * 100) / FREE_SHIPPING_THRESHOLD_CENTS)),
  };
}

/**
 * Whether the cart suggests one item that takes it to free shipping (app/components/cart/FreeShippingPick.tsx,
 * picked by app/lib/free-shipping-pick.ts): a cart with something in it, still under the mark, for a visitor
 * known to be in a country the mark holds for (the US or Canada), on standard shipping. Express is charged on
 * every order, so with it ticked the cart says nothing about free shipping and suggests nothing for it.
 */
export function showsFreeShippingPick(input: {
  express: boolean;
  country: string | null | undefined;
  subtotalCents: number;
  lineCount: number;
}): boolean {
  const country = normaliseCountry(input.country);
  if (input.express || input.lineCount <= 0 || !country) return false;
  if (!(SHIPPING_COUNTRIES as readonly string[]).includes(country)) return false;
  return Number.isFinite(input.subtotalCents) && input.subtotalCents > 0 && !freeShippingProgress(input.subtotalCents).qualifies;
}

/**
 * Standard shipping to the US or Canada for a subtotal, in cents: free from the threshold, else the flat
 * rate, decided on the subtotal before any promotion code. Checkout charges exactly this (priceStoreCart in
 * app/lib/store-checkout.ts), and the cart shows it.
 */
export function standardShippingCents(subtotalCents: number): number {
  return subtotalCents < FREE_SHIPPING_THRESHOLD_CENTS ? FLAT_SHIPPING_CENTS : 0;
}

export type CartTotal = { subtotalCents: number; shippingCents: number; totalCents: number };

/**
 * What an order to the US or Canada costs, as checkout charges it before any promotion code: the subtotal plus
 * standard shipping, or plus express when the shopper ticked it (`expressCents`, from expressCartCents in
 * app/lib/shipping.ts). The cart's total and the agent tool's cart answer both read this.
 */
export function cartTotal(subtotalCents: number, expressCents?: number): CartTotal {
  const subtotal = Number.isFinite(subtotalCents) ? Math.max(0, Math.round(subtotalCents)) : 0;
  const shippingCents = expressCents === undefined ? standardShippingCents(subtotal) : expressCents;
  return { subtotalCents: subtotal, shippingCents, totalCents: subtotal + shippingCents };
}

/**
 * What a second tee adds to a US cart's total, for the suggestion that offers it: "In all, $14.01 more, before
 * any tax." Worked out from the two totals checkout charges, the one now and the one with the tee in at set
 * prices, so it holds the shipping saved. Null when the cart doesn't pay for shipping now or still would, as
 * the sum then says nothing the price doesn't.
 */
export function secondTeeLine(country: string | null | undefined, subtotalCents: number, withTeeCents: number): string | null {
  if (normaliseCountry(country) !== "US") return null;
  const now = cartTotal(subtotalCents);
  const after = cartTotal(withTeeCents);
  if (now.shippingCents === 0 || after.shippingCents > 0) return null;
  return `In all, ${formatCents(after.totalCents - now.totalCents)} more, before any tax.`;
}

/** "$20.00" */
export function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

/**
 * What the cart says in place of the free-shipping note while Express is ticked: express is charged on
 * every order, so nothing about free shipping, bar that it doesn't apply on an order that would ship free.
 * "Express shipping for this cart: $15.49." Each sentence is one template literal (the build's minifier
 * once dropped words between joined ones).
 */
export function expressCartShippingLine(expressCents: number, subtotalCents: number): string {
  const price = formatCents(expressCents);
  return freeShippingProgress(subtotalCents).qualifies
    ? `Express shipping for this cart: ${price}. It is charged even though standard shipping would be free.`
    : `Express shipping for this cart: ${price}.`;
}

/** "$50", or "$9.99" when there are cents. */
function formatDollars(cents: number): string {
  return cents % 100 === 0 ? `$${cents / 100}` : formatCents(cents);
}

/**
 * The product page's one line on shipping, from the rule checkout charges, so a shopper knows before
 * the cart that a lone item under the threshold pays the flat rate. `region` ("the US and Canada")
 * names where the rule holds, for when lines for other countries follow it.
 */
export function productShippingLine(priceCents: number, region?: string): string {
  const threshold = formatDollars(FREE_SHIPPING_THRESHOLD_CENTS);
  const line =
    priceCents >= FREE_SHIPPING_THRESHOLD_CENTS
      ? `Ships free: every order from ${threshold} does.`
      : `Shipping ${formatDollars(FLAT_SHIPPING_CENTS)}, free on orders from ${threshold}.`;
  if (!region) return line;
  return `${region.charAt(0).toUpperCase()}${region.slice(1)}: ${line.charAt(0).toLowerCase()}${line.slice(1)}`;
}
