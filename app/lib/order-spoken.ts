/*
 * What both thank-you pages (app/checkout/success/page.tsx, app/monthly-deals/success/page.tsx) say to somebody
 * who listens to them with a screen reader. One line stays on the page while its words change, because that is
 * what gets spoken: the heading was drawn but never read out, so a buyer heard nothing after paying (25 December
 * 2026).
 *
 * Like the pages themselves, it says "confirmed" only once the order lookup (app/lib/order-summary.ts) has found
 * a paid order. Until then, and when there is no telling, it says "received": true for somebody who has just
 * paid, and for a bank payment that settles later. It says nothing about the order itself, since it may be
 * spoken out loud.
 */

/** The order lookup's answer: none yet, a paid order, or none to be had (unknown, unpaid, or it went wrong). */
export type OrderLookup = "waiting" | "found" | "failed";

/** How long a page waits for the lookup before it says that it takes longer than usual. */
export const ORDER_WAIT_MS = 4000;

export const ORDER_LOADING_SPOKEN = "Loading your order.";
export const ORDER_SLOW = "Order received. We're still loading its details.";

/** The line for the page as it stands. `loading` is true while it shows the spinner, up to the usual wait. */
export function orderSpoken(hasOrderRef: boolean, loading: boolean, lookup: OrderLookup): string {
  if (!hasOrderRef) return "No order information found. Please contact support if you completed a purchase.";
  if (loading) return ORDER_LOADING_SPOKEN;
  if (lookup === "found") return "Order confirmed. Thank you for your purchase.";
  if (lookup === "waiting") return ORDER_SLOW;
  return "Order received. We couldn't load its details just now. If you've just paid, reload this page in a minute. If they still don't show, email us at the address on this page.";
}
