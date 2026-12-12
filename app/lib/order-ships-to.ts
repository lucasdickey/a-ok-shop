import { isOrderRef } from "@/app/lib/gift-card-link";
import { SHIPPING_COUNTRIES } from "@/app/lib/shipping";
import { EUROPE_COUNTRIES } from "@/app/lib/europe";
import type { DeliveryCountry } from "@/app/lib/delivery-time";

/*
 * Where a paid shop order could ship, for the shop's thank-you page (app/checkout/success/page.tsx),
 * so a US-only order (app/lib/us-only.ts) reads the US delivery time alone, and the business days its
 * delivery time allows for placing it with Printful. It asks the same order
 * lookup as the monthly-deal thank-you page (app/lib/order-summary.ts), whose shipsTo is the list of
 * countries the order's own Stripe checkout offered: nothing about the buyer. The reference goes in
 * the request body, so it stays out of request logs.
 *
 * Any failure (an unknown or agent order, too many lookups, no network, an odd answer) gives null,
 * and the page then names every country we ship to and allows the days to place the order by hand,
 * as it always did.
 *
 * Kept free of catalog imports so the browser can read it.
 */

/** The order lookup (app/api/monthly-deals/checkout-session/route.ts): it answers for any paid Checkout order. */
export const ORDER_LOOKUP_PATH = "/api/monthly-deals/checkout-session";

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** What the thank-you page needs to word an order's delivery time; null for each part it couldn't learn. */
export type OrderDelivery = {
  shipsTo: DeliveryCountry[] | null;
  /** Business days to allow for placing the order with Printful (app/lib/placing-days.ts): 0 when nobody has to. */
  placingDays: number | null;
};

/** Where a paid Checkout order could ship and how long placing it may take, or null when unknown. */
export async function fetchOrderDelivery(
  ref: string | null | undefined,
  fetcher: Fetch = (input, init) => fetch(input, init)
): Promise<OrderDelivery | null> {
  // Only a Checkout Session has a lookup; anything else would only use up the visitor's lookups.
  if (!isOrderRef(ref) || !ref.startsWith("cs_")) return null;
  try {
    const response = await fetcher(ORDER_LOOKUP_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ref }),
      cache: "no-store",
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { order?: { shipsTo?: unknown; placingDays?: unknown } } | null;
    const order = body?.order;
    const shipsTo: unknown[] = Array.isArray(order?.shipsTo) ? order.shipsTo : [];
    const known: DeliveryCountry[] = [
      ...SHIPPING_COUNTRIES.filter((country) => shipsTo.includes(country)),
      ...EUROPE_COUNTRIES.filter((country) => shipsTo.includes(country)),
    ];
    const placingDays = order?.placingDays;
    return {
      shipsTo: known.length > 0 ? known : null,
      // A whole number of days, as the lookup sends it; anything else is ignored.
      placingDays: typeof placingDays === "number" && Number.isInteger(placingDays) && placingDays >= 0 && placingDays <= 10 ? placingDays : null,
    };
  } catch {
    return null;
  }
}

/** The countries a paid Checkout order could ship to, in the shop's usual order, or null when unknown. */
export async function fetchOrderShipsTo(
  ref: string | null | undefined,
  fetcher: Fetch = (input, init) => fetch(input, init)
): Promise<DeliveryCountry[] | null> {
  return (await fetchOrderDelivery(ref, fetcher))?.shipsTo ?? null;
}
