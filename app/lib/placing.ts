/**
 * Business days an order can wait before it is placed with Printful by hand: the thank-you page
 * promises the order is placed within this many business days (app/checkout/success/page.tsx).
 * Keep it at the hand-placing wait. app/lib/placing-days.ts puts CHECKING_BUSINESS_DAYS in its place
 * once that order goes to Printful by itself, worked out from the shop's own settings, so nobody
 * edits this number when automatic orders are switched on.
 *
 * Every delivery time the shop states counts this wait unless that check says nobody has to place
 * the order, and a European country whose Printful time plus the wait is over two weeks stays closed
 * even with its setting on (app/lib/europe.ts, which reads europePlacingBusinessDays below).
 *
 * In a file of its own, with no imports, so the Europe settings can read it without a loop of
 * imports (christmas-delivery.ts imports us-only.ts, which imports europe.ts).
 */
export const PLACING_BUSINESS_DAYS = 2;

/**
 * The wait while the shop confirms orders itself: it looks at each Printful draft when the order is paid,
 * and, if Printful isn't done with it by then, again on its next daily run (app/lib/draft-check.ts).
 */
export const CHECKING_BUSINESS_DAYS = 1;

/**
 * The wait to allow for placing an order to Europe: 0 if the build says that none is needed, otherwise
 * PLACING_BUSINESS_DAYS. While the shop checks its own drafts the build says CHECKING_BUSINESS_DAYS at best,
 * so Europe keeps the longer wait.
 *
 * The browser can't read the Printful settings, so the site works this out once, when it is built
 * (next.config.js runs scripts/europe-placing-days.ts, which asks europePlacingDays in
 * app/lib/placing-days.ts), and the figure goes into the browser's and the server's code alike, so
 * the two always agree on which countries are open. A change of settings counts from the next
 * deploy, as every Vercel setting does. If the check can't run, the build sets the hand-placing wait;
 * outside a build (tests) nothing sets it, and orders count as placed by hand.
 *
 * AOK_EUROPE_PLACING_DAYS is read by its literal name so Next.js can put the build's figure in its
 * place; it is not a setting for anyone to change in Vercel (next.config.js always sets it, so any
 * such value is overridden).
 */
export function europePlacingBusinessDays(): number {
  return process.env.AOK_EUROPE_PLACING_DAYS === "0" ? 0 : PLACING_BUSINESS_DAYS;
}
