import { PLACING_BUSINESS_DAYS, SLOWEST_BUSINESS_DAYS } from "@/app/lib/christmas-delivery";
import type { ShippingCountry } from "@/app/lib/shipping";

/*
 * Every delivery time the shop tells a buyer, built from two figures so they can't drift apart:
 *   - PLACING_BUSINESS_DAYS: the wait before an order is placed with Printful (by hand for now).
 *   - Printful's published times, printing included: FASTEST_BUSINESS_DAYS to SLOWEST_BUSINESS_DAYS.
 * Once every paid order reaches Printful on its own, set PLACING_BUSINESS_DAYS to 0 and the wait
 * drops out of the checkout note, the order email, both thank-you pages, the agents and team
 * pages and the Terms at once. Each function takes the wait as an argument only so the tests can try 0.
 * A change to these figures changes the Terms' wording, so move their last-updated line with it.
 *
 * Kept free of catalog imports so the browser can read it.
 */

/** Printful's fastest published time, in business days with printing included (read 8 December 2026). */
export const FASTEST_BUSINESS_DAYS: Readonly<Record<ShippingCountry, number>> = { US: 7, CA: 6 };

/** "within 1-2 business days", or null when orders reach Printful the moment they are paid. */
export function placingWait(placingDays: number = PLACING_BUSINESS_DAYS): string | null {
  if (placingDays <= 0) return null;
  return placingDays === 1 ? "within 1 business day" : `within 1-${placingDays} business days`;
}

/** "about 7-10 business days in the US and 6-9 in Canada" */
export function printfulTime(): string {
  const range = (country: ShippingCountry) => `${FASTEST_BUSINESS_DAYS[country]}-${SLOWEST_BUSINESS_DAYS[country]}`;
  return `about ${range("US")} business days in the US and ${range("CA")} in Canada`;
}

/** The longest an order can take from payment, per country: the wait plus Printful's slowest time. */
export function longestBusinessDays(
  country: ShippingCountry,
  placingDays: number = PLACING_BUSINESS_DAYS
): number {
  return Math.max(0, placingDays) + SLOWEST_BUSINESS_DAYS[country];
}

/**
 * The delivery time in plain sentences, with the sum done for the buyer:
 * "We place your order with our print partner within 1-2 business days; from then, delivery takes
 * about 7-10 business days in the US and 6-9 in Canada. In all, allow up to 12 business days in
 * the US and 11 in Canada."
 */
export function deliveryTime(placingDays: number = PLACING_BUSINESS_DAYS): string {
  const wait = placingWait(placingDays);
  if (!wait) return `Delivery takes ${printfulTime()}.`;
  return (
    `We place your order with our print partner ${wait}; from then, delivery takes ${printfulTime()}. ` +
    `In all, allow up to ${longestBusinessDays("US", placingDays)} business days in the US and ` +
    `${longestBusinessDays("CA", placingDays)} in Canada.`
  );
}

/** Stripe Checkout's note above the Pay button (Stripe allows up to 1200 characters). */
export function checkoutDeliveryNote(placingDays: number = PLACING_BUSINESS_DAYS): string {
  return `Printed to order. ${deliveryTime(placingDays)}`;
}

/** The delivery line in the order confirmation email. */
export function orderEmailDeliveryLine(placingDays: number = PLACING_BUSINESS_DAYS): string {
  return `Your items are printed to order. ${deliveryTime(placingDays)}`;
}

/** The thank-you page's steps on delivery, one per line. */
export function thankYouDeliverySteps(placingDays: number = PLACING_BUSINESS_DAYS): string[] {
  const wait = placingWait(placingDays);
  if (!wait) return [`Delivery takes ${printfulTime()}, printing included`];
  return [
    `We place your order with our print partner ${wait}`,
    `From then, delivery takes ${printfulTime()}, printing included`,
  ];
}

/** What the agents and team-orders pages tell a buyer about delivery. */
export function agentDeliveryLines(placingDays: number = PLACING_BUSINESS_DAYS): string[] {
  const wait = placingWait(placingDays);
  if (!wait) return ["Each piece is printed for your order.", `Delivery takes ${printfulTime()}, printing included.`];
  return [
    `Each piece is printed for your order. We place it with our print partner ${wait}.`,
    `From then, delivery takes ${printfulTime()}, printing included.`,
  ];
}
