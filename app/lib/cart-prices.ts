import type { CartItem } from "@/app/components/cart/CartProvider";
import { formatCents, toCents } from "@/app/lib/free-shipping";

/*
 * Today's prices for a cart saved earlier. A cart line keeps the price of the day it was added, while checkout
 * charges the catalog's (app/lib/store-checkout.ts), so the cart asks the server what each line costs now
 * (/api/cart-prices) and shows that. Checkout refuses a cart that still shows another price, with the same answer
 * (priceChange, app/lib/cart-prices-server.ts), for a tab left open while a price changed.
 *
 * Kept free of catalog imports so the browser can load it.
 */

/** What a cart line is and costs now, or null when checkout wouldn't sell it: its saved price then stays. */
export type LineNow = { price: number; handle: string } | null;

/** Asks the server about these lines. The answer has one entry a line, in the same order. */
export async function loadLinesNow(lines: readonly CartItem[]): Promise<LineNow[]> {
  const response = await fetch("/api/cart-prices", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items: lines.map(({ variantId, size, color }) => ({ variantId, size, color })) }),
  });
  if (!response.ok) throw new Error(`cart-prices: ${response.status}`);
  return ((await response.json()) as { lines: LineNow[] }).lines;
}

/**
 * The cart at today's prices, given the server's answer for the lines it was `asked` about. A line whose price
 * changed keeps the one it was added at, for the cart to say so. The same array when nothing changes, so nothing
 * is saved or drawn again.
 */
export function withLinesNow(cart: CartItem[], asked: readonly CartItem[], now: readonly LineNow[]): CartItem[] {
  const byId = new Map(asked.map((line, index) => [line.id, now[index]]));
  let changed = false;
  const next = cart.map((line) => {
    const today = byId.get(line.id);
    if (!today || (toCents(today.price) === toCents(line.price) && today.handle === line.handle)) return line;
    changed = true;
    const { addedPrice = line.price, ...rest } = line;
    const moved = Number.isFinite(addedPrice) && toCents(addedPrice) !== toCents(today.price);
    return { ...rest, ...today, ...(moved && { addedPrice }) };
  });
  return changed ? next : cart;
}

/** The cart's line under an item whose price changed since it was added, up or down; null for any other. */
export function priceChangeLine({ addedPrice }: Pick<CartItem, "addedPrice">): string | null {
  return addedPrice === undefined ? null : `Price was ${formatCents(toCents(addedPrice))} when you added it.`;
}
