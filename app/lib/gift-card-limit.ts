import { takeRateLimit } from "@/app/lib/kv";

/*
 * How often gift card lookups may be made (app/gift/[ref]/page.tsx). Each well-formed reference
 * costs one or two Stripe calls, and Stripe limits the whole account's calls, checkout and order
 * webhooks included. So lookups are counted per visitor address, generously for a buyer who opens,
 * prints and reloads their card, and for the whole site, well under Stripe's own limit.
 * Counted in Redis when REDIS_URL is set; otherwise, or if Redis fails, per server in memory
 * (takeRateLimit). If counting itself fails, the lookup goes ahead: a buyer's card matters more
 * than a missed count.
 */

const WINDOW_SECONDS = 10 * 60;
export const LOOKUPS_PER_ADDRESS = 20;
export const LOOKUPS_ALL = 600;

type HeaderReader = { get(name: string): string | null };
type Take = (key: string, limit: number, windowSeconds: number) => Promise<boolean>;

/** The visitor's address. Vercel sets x-real-ip itself, so visitors can't choose it. */
export function visitorAddress(headers: HeaderReader): string {
  return (
    headers.get("x-real-ip")?.trim() ||
    headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

/** Counts one lookup; false once this visitor, or the whole site, has made too many lately. */
export async function giftCardLookupAllowed(headers: HeaderReader, take: Take = takeRateLimit): Promise<boolean> {
  try {
    return (
      (await take(`giftcard:ip:${visitorAddress(headers)}`, LOOKUPS_PER_ADDRESS, WINDOW_SECONDS)) &&
      (await take("giftcard:all", LOOKUPS_ALL, WINDOW_SECONDS))
    );
  } catch (error) {
    console.error("Gift card lookup limit unavailable; allowing the lookup", error);
    return true;
  }
}
