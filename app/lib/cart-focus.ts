/*
 * Where Tab goes while the cart is open (app/components/cart/CartDrawer.tsx). The order is the one a shopper
 * reads: the header's button, which closes the cart, then everything in the cart from top to bottom, then round
 * again. The cart stands last in the page, far from that button, so the browser's own Tab from the button lands on
 * the page behind the cart. Within the cart the browser's own order is right, and it is left to it.
 */

/** What Tab stops at in the cart, in page order. */
export const CART_TAB_STOPS = "a[href], button:not([disabled]), select, input, summary";

/** What Tab (or, with `back`, Shift+Tab) moves to; null leaves it to the browser. */
export function cartTabTarget<T>({ active, toggle, stops, back }: {
  /** What has the focus: the cart itself when it opens, or the page when the button just pressed has gone (Shift+Tab only: Tab is the browser's then). */
  active: T | null;
  /** The header's cart button. */
  toggle: T | null;
  /** The cart's own stops (CART_TAB_STOPS). */
  stops: readonly T[];
  back: boolean;
}): T | null {
  const first = stops[0] ?? toggle;
  const last = stops[stops.length - 1] ?? toggle;
  if (active !== null && active === toggle) return back ? last : first;
  if (active === null || !stops.includes(active)) return back ? toggle ?? last : first;
  if (back && active === first) return toggle ?? last;
  if (!back && active === last) return toggle ?? first;
  return null;
}
