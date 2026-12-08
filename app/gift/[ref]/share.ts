import type { Metadata } from "next";

/*
 * The gift card page's head (app/gift/[ref]/page.tsx), kept out of the page so tests can read it.
 * A buyer may text or message the card's link to the person getting the gift, and the app shows
 * a preview. Without these, the page would use the site's own share card, whose picture is a
 * priced tee ("$30"). So the card sets its own title and description, and no picture at all.
 * Next.js replaces `openGraph` and `twitter` as a whole when a page sets them, so nothing of the
 * site's picture or its description carries over.
 */

const TITLE = "A gift is on its way";
const DESCRIPTION = "Printed to order by A–OK / Apes On Keys.";

export const giftCardMetadata: Metadata = {
  title: `${TITLE} | A-OK`,
  description: DESCRIPTION,
  // The address holds the order's reference: keep it out of search results and other sites' logs.
  robots: { index: false, follow: false },
  referrer: "no-referrer",
  openGraph: { type: "website", title: TITLE, description: DESCRIPTION },
  twitter: { card: "summary", title: TITLE, description: DESCRIPTION },
};

/**
 * The head when there is no card to show (a malformed, unknown, unpaid or refunded order, the
 * same for all): a plain title with nothing of any order in it, and the same no-index, no-referrer
 * and no-picture rules, since the address still holds whatever reference was asked for.
 */
const plainHead = (title: string, description: string): Metadata => ({
  title: `${title} | A-OK`,
  description,
  robots: { index: false, follow: false },
  referrer: "no-referrer",
  openGraph: { type: "website", title, description },
  twitter: { card: "summary", title, description },
});

export const giftCardNotFoundMetadata: Metadata = plainHead(
  "Gift card not found",
  "There is no gift card at this address."
);

/** While a visitor has made too many card lookups (app/lib/gift-card-limit.ts): says nothing of the order either way. */
export const giftCardBusyMetadata: Metadata = plainHead("Please hold", "Too many card lookups from here lately.");
