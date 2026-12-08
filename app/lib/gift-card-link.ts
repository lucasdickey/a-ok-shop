/*
 * The gift card's address (app/gift/[ref]/page.tsx), kept apart from app/lib/gift-card.ts so the
 * thank-you pages, which run in the browser, can link to it without loading the catalog.
 */

/** Stripe ids are letters and digits after the prefix; anything else is refused before Stripe is asked. */
const ORDER_REF = /^(?:cs_(?:live|test)_[A-Za-z0-9]{20,200}|pi_[A-Za-z0-9]{20,100})$/;

/** True for a string shaped like a Checkout Session or PaymentIntent id. */
export function isOrderRef(ref: unknown): ref is string {
  return typeof ref === "string" && ORDER_REF.test(ref);
}

/** The card's path on the site. */
export function giftCardPath(ref: string): string {
  return `/gift/${encodeURIComponent(ref)}`;
}
