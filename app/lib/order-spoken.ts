/*
 * What the shop's thank-you page (app/checkout/success/page.tsx) says to somebody who listens to it with a
 * screen reader. One line stays on the page while its words change, because that is what gets spoken: the
 * heading was drawn but never read out, so a buyer heard nothing after paying (25 December 2026).
 *
 * It says "confirmed" only once the order lookup (app/lib/order-ships-to.ts) has found a paid order, and
 * nothing about the order itself, since it may be spoken out loud.
 */

/** The order lookup's answer: none yet, a paid order, or none to be had (unknown, unpaid, or it went wrong). */
export type OrderLookup = "waiting" | "found" | "failed";

export const ORDER_LOADING_SPOKEN = "Loading your order.";

/** The line for the page as it stands. `loading` is true while it shows the spinner. */
export function orderSpoken(hasOrderRef: boolean, loading: boolean, lookup: OrderLookup): string {
  if (!hasOrderRef) return "No order information found. Please contact support if you completed a purchase.";
  if (loading) return ORDER_LOADING_SPOKEN;
  if (lookup === "found") return "Order confirmed. Thank you for your purchase.";
  if (lookup === "waiting") return "Your order is taking longer than usual to load.";
  return "We couldn't load your order just now. If you've just paid, reload this page in a minute. If it still doesn't show, email us at the address on this page.";
}
