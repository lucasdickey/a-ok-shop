import type { LineNow } from "@/app/lib/cart-prices";
import { findCatalogVariant } from "@/app/lib/catalog";
import { toCents } from "@/app/lib/free-shipping";
import { MONTHLY_DEAL_HANDLE } from "@/app/lib/monthly-deal";
import { priceMonthlyDealLines } from "@/app/lib/monthly-deal-checkout";
import { parseCartItems, priceStoreCart } from "@/app/lib/store-checkout";

/*
 * What a saved cart's lines cost now, on the server, for the cart (app/lib/cart-prices.ts). Each line is priced by
 * the code that prices it at checkout, so the cart can't show another price than checkout asks for.
 */

/** Stripe takes at most 100 lines, so no cart that can be paid for holds more. */
const MAX_LINES = 100;

function lineNow(entry: unknown): LineNow {
  // One of it: a pair of tees is priced as a set (app/lib/sets.ts), which the cart works out from the full price.
  const items = entry && typeof entry === "object" ? parseCartItems([{ ...entry, quantity: 1 }]) : null;
  if (!items) return null;
  const deal = priceMonthlyDealLines(items);
  if ("error" in deal) return null;
  const priced = priceStoreCart(deal.catalogItems, deal.dealLines);
  if ("error" in priced) return null;
  const handle = deal.dealLines.length > 0 ? MONTHLY_DEAL_HANDLE : findCatalogVariant(items[0].variantId)?.product.handle;
  return handle ? { price: priced.subtotalCents / 100, handle } : null;
}

/** Each line's price and product now, in order; null for one that checkout wouldn't sell. */
export function linesNow(raw: unknown): LineNow[] {
  return Array.isArray(raw) ? raw.slice(0, MAX_LINES).map(lineNow) : [];
}

/**
 * Checkout's answer to a cart that shows another price than it would charge, or null when they agree. The browser's
 * prices are only compared, never charged, and a line sent without one is priced as ever. `lines` puts the cart
 * right; a tab whose page is older than this answer has to be loaded again, so the words say that too.
 */
export function priceChange(raw: unknown): { error: string; lines: LineNow[] } | null {
  const lines = linesNow(raw);
  const shown = (index: number) => (raw as Array<{ price?: unknown }>)[index].price;
  const changed = lines.some((now, index) => {
    const price = shown(index);
    return now !== null && typeof price === "number" && toCents(price) !== toCents(now.price);
  });
  if (!changed) return null;
  return {
    error: "A price in your cart has changed. Check the new total (reload the page if it looks the same), then try again.",
    lines,
  };
}
