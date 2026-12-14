/*
 * The A-OK mailing list: who asked to hear from us, and proof that they asked.
 *
 * Consent rules this code keeps:
 * - Nobody is added without ticking an unticked box (the site's form), or Stripe Checkout's own
 *   "keep me updated" box. Past buyers are not added.
 * - Each sign-up stores the exact words the person agreed to, when, and on which page.
 * - Every marketing email must carry unsubscribeUrl() and listUnsubscribeHeaders() (newsletter-unsubscribe.ts).
 *
 * Storage is in app/lib/newsletter-store.ts and unsubscribe links in app/lib/newsletter-unsubscribe.ts.
 * This file has no imports: the sign-up form uses it in the browser, and tests run it as is.
 */

/** Where a sign-up came from. Stored with the consent and sent to PostHog. */
export const SIGNUP_SOURCES = ["footer", "checkout_success", "stripe_checkout"] as const;
export type SignupSource = (typeof SIGNUP_SOURCES)[number];

/** The words next to the site's box. Change CONSENT_VERSION whenever these change. */
export const CONSENT_TEXT =
  "Email me new A-OK designs and the occasional offer. I can unsubscribe at any time.";
export const CONSENT_VERSION = "site-2026-12-08";

/**
 * Stripe's own label for its box (docs.stripe.com/payments/checkout/compliant-promotional-emails).
 * Stripe decides whether the box starts ticked, so these records can't show the buyer ticked it themself;
 * they are kept apart by source "stripe_checkout" and recorded for US orders only.
 */
export const STRIPE_CONSENT_TEXT = "Keep me updated with news and personalized offers.";
export const STRIPE_CONSENT_VERSION = "stripe-checkout-promotions-auto";

const MAX_EMAIL_LENGTH = 254;
// Deliberately plain: something@something.tld, no spaces. The real check is the mail server.
// A first character of = + or - is refused too, so the owner's CSV export never holds a spreadsheet formula.
const EMAIL_PATTERN = /^[^\s@=+\-][^\s@]*@[^\s@]+\.[^\s@]{2,}$/;

/** Trimmed and lower-cased, or null if it doesn't look like an email address. */
export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const email = raw.trim().toLowerCase();
  if (email.length === 0 || email.length > MAX_EMAIL_LENGTH) return null;
  return EMAIL_PATTERN.test(email) ? email : null;
}

export function isSignupSource(value: unknown): value is SignupSource {
  return typeof value === "string" && (SIGNUP_SOURCES as readonly string[]).includes(value);
}

/** A page path to store with the consent: same-site paths only, no query string. */
export function cleanPagePath(raw: unknown): string {
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.startsWith("//")) return "";
  return raw.split(/[?#]/)[0].slice(0, 200);
}

/**
 * An error, safe to log: its name and message only, with anything shaped like an email address blanked.
 * Never log a mailing-list error object itself: ioredis attaches the failed command and its arguments
 * (err.command.args), and those hold the newsletter:contact:<email> key.
 */
export function describeErrorForLog(error: unknown): string {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : "Unknown error";
  return text.replace(/[^\s@:<>"'`]+@[^\s@:<>"'`]+/g, "[address]");
}
