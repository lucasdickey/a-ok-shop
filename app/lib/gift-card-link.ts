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

// An order reference anywhere in a longer text, like a page address or a clicked link's target. A
// checkout's ("cs_live_...") is taken wherever it stands. A payment's ("pi_...") is short enough to be
// the end of another word, so the character before it must not be a letter or digit ("api_..." isn't
// one), unless it is a coded character of an address, like "%3D" for "=". That character is kept. No
// look-behind: older Safari can't parse it, and this runs in every visitor's browser.
const ORDER_REF_IN_TEXT =
  /cs_(?:live|test)_[A-Za-z0-9]{20,}|(^|[^A-Za-z0-9]|%(?:25)*[0-9A-Fa-f]{2})pi_[A-Za-z0-9]{20,}/g;

/** Text with every order reference in it replaced by "[order]", e.g. "/gift/[order]". */
export function hideOrderRefs(text: string): string {
  return text.replace(ORDER_REF_IN_TEXT, (_ref, before?: string) => `${before ?? ""}[order]`);
}

/** True when the text holds an order reference. */
export function hasOrderRef(text: string): boolean {
  return hideOrderRefs(text) !== text;
}
