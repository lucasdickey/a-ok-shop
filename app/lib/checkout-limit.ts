import { NextResponse } from "next/server";
import { visitorAddress } from "@/app/lib/gift-card-limit";
import { takeRateLimit } from "@/app/lib/kv";

/*
 * How many checkouts one address may ask for in a minute, counted together for the cart, the monthly
 * deal and the agents' routes (the gift card has its own limit). Generous, so buyers on a shared
 * network don't meet it. Dry runs aren't counted.
 */
export const CHECKOUTS_PER_MINUTE = 30;

// How long a shopper waits for the count. After that, or if Redis fails, this server counts alone.
const COUNT_WITHIN_MS = 1000;

/** Read by shoppers (the cart shows it) and by AI agents, so it says what happened and what to do. */
export const TOO_MANY_CHECKOUTS =
  "Too many checkouts were tried from this network in the last minute. This one wasn't opened, and nothing was charged for it. Please wait a minute and try again.";

/**
 * Counts one checkout, before anything is asked of Stripe. Gives the answer to send when the address
 * has had its share, or null when the checkout may go on. `headers` are the route's own, such as CORS;
 * `body` is for a route that needs words of its own.
 */
export async function refuseExtraCheckout(
  request: { headers: Headers },
  { headers = {}, body = { error: TOO_MANY_CHECKOUTS } }: { headers?: Record<string, string>; body?: Record<string, string> } = {}
): Promise<NextResponse | null> {
  const address = visitorAddress(request.headers);
  // Vercel always sends the address; there is none only where the shop runs elsewhere, as in tests.
  if (address === "unknown") return null;

  // Each minute has a key of its own, so no count can outlast its minute.
  const now = Math.floor(Date.now() / 1000);
  const key = `checkout:ip:${address}:${Math.floor(now / 60)}`;
  if (await takeRateLimit(key, CHECKOUTS_PER_MINUTE, 60, COUNT_WITHIN_MS)) return null;
  return NextResponse.json(body, { status: 429, headers: { ...headers, "Retry-After": String(60 - (now % 60)) } });
}
