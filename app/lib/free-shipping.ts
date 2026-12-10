import { FLAT_SHIPPING_CENTS, FREE_SHIPPING_THRESHOLD_CENTS } from "@/app/lib/shipping";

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

/** "$20.00" */
export function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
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
