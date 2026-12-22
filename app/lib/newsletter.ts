/*
 * The A-OK mailing list: who asked to hear from us, and proof that they asked.
 *
 * Consent rules this code keeps:
 * - Nobody is added without ticking an unticked box (the site's form), or Stripe Checkout's own
 *   "keep me updated" box. Past buyers are not added.
 * - Someone who unsubscribed stays off, whatever is typed into the form or ticked at checkout. Only the button
 *   beside the same words on their own unsubscribe link's page puts them back (app/api/newsletter/resubscribe).
 * - Each sign-up stores the exact words the person agreed to, when, and on which page.
 * - Every marketing email must carry unsubscribeUrl() and listUnsubscribeHeaders() (newsletter-unsubscribe.ts).
 *
 * Storage is in app/lib/newsletter-store.ts and unsubscribe links in app/lib/newsletter-unsubscribe.ts.
 * This file has no imports: the sign-up form uses it in the browser, and tests run it as is.
 */

/** Where a sign-up came from. Stored with the consent and sent to PostHog. */
export const SIGNUP_SOURCES = ["footer", "checkout_success", "wallpapers", "press", "stripe_checkout", "unsubscribe_page"] as const;
export type SignupSource = (typeof SIGNUP_SOURCES)[number];
/** The sources the site's own form sends. The Stripe webhook and the unsubscribe page record the other two. */
export type SiteSignupSource = Exclude<SignupSource, "stripe_checkout" | "unsubscribe_page">;

/**
 * The pages with free downloads (the wallpapers, and the press page's photos) show the form beside them,
 * stored under their own source. Path to source. The footer's form steps aside on these pages, so a page
 * shows one form.
 */
export const DOWNLOAD_PAGE_SIGNUPS: Readonly<Record<string, SiteSignupSource>> = {
  "/wallpapers": "wallpapers",
  "/press": "press",
};

/**
 * The form's one line on those pages: what people get and how often. It says what CONSENT_TEXT says
 * (designs and offers), so the box needs no new wording. The cap is a promise: keep the list to it.
 */
export const DOWNLOAD_PAGE_SIGNUP_LINE =
  "New A-OK designs and the occasional discount code, by email. At most one email a month.";

/** False on a page that shows the form beside its downloads. */
export function footerSignupShown(pathname: string | null): boolean {
  if (!pathname) return true;
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return !Object.prototype.hasOwnProperty.call(DOWNLOAD_PAGE_SIGNUPS, path);
}

/** The words next to the site's box. Change CONSENT_VERSION whenever these change. */
export const CONSENT_TEXT =
  "Email me new A-OK designs and the occasional offer. I can unsubscribe at any time.";
export const CONSENT_VERSION = "site-2026-12-08";

/** The button on the unsubscribe page that puts someone back on the list. */
export const RETURN_BUTTON = "Put me back on the list";

/**
 * What the form says after every sign-up. The same words for every address, and true for each: the form must
 * not tell a stranger that an address has unsubscribed, nor tell someone who has that they're back.
 */
export const SIGNUP_DONE_TITLE = "Sign-up received.";
export const SIGNUP_DONE_TEXT =
  "You're on the list, unless this address unsubscribed before. A form anyone can fill in can't undo that. " +
  `To come back, open the unsubscribe link in any mailing-list email from us and press “${RETURN_BUTTON}”.`;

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

/** True only for a source the site's own form may send. */
export function isSiteSignupSource(value: unknown): value is SiteSignupSource {
  return isSignupSource(value) && value !== "stripe_checkout" && value !== "unsubscribe_page";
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
