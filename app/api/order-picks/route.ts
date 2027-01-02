import { NextRequest, NextResponse } from "next/server";
import { getStripeClient } from "@/app/lib/stripe-client";
import { isOrderRef, loadPaidOrderLines } from "@/app/lib/gift-card";
import { giftCardLookupAllowed } from "@/app/lib/gift-card-limit";
import { pickInOwnColor } from "@/app/lib/goes-with-card";
import { errorForLog } from "@/app/lib/log-safe";
import { orderedProducts, pickForOrder } from "@/app/lib/order-picks";

export const dynamic = "force-dynamic";

// The answer is about one order: never kept by a browser or a shared cache.
const NO_STORE = { "Cache-Control": "private, no-store" };
const none = (status = 200) => NextResponse.json({ picks: [] }, { status, headers: NO_STORE });

/**
 * POST /api/order-picks  { "ref": "<Stripe order reference>" }
 * "Goes with" picks for the thank-you pages (app/components/OrderPicks.tsx): two to four products
 * that suit a paid order (app/lib/order-picks.ts). The reference goes in the body, not the address,
 * so it stays out of request logs. The answer holds only the picks: nothing about the order itself,
 * and an unknown, unpaid or refunded order gets the same empty list, so it says nothing of which.
 * Each lookup asks Stripe, so it counts against the gift card's lookup limit (gift-card-limit.ts),
 * and only a well-formed reference is counted.
 */
export async function POST(request: NextRequest) {
  let ref: unknown;
  try {
    ref = ((await request.json()) as { ref?: unknown } | null)?.ref;
  } catch {
    return none(400);
  }
  if (!isOrderRef(ref)) return none(400);

  const stripe = getStripeClient();
  if (!stripe) return none();
  if (!(await giftCardLookupAllowed(request.headers))) return none(429);

  try {
    const order = await loadPaidOrderLines(stripe, ref);
    if (!order) return none();
    // A pick labelled by color names the one that was bought, as in the cart.
    const colors = order.lines.map((line) => line.color);
    const picks = pickForOrder(orderedProducts(order.lines), order.country).map((pick) => pickInOwnColor(pick, colors, order.country));
    return NextResponse.json({ picks }, { headers: NO_STORE });
  } catch (error) {
    // The thank-you page simply shows no picks; the order itself is fine.
    console.error("Order picks unavailable", errorForLog(error));
    return none(502);
  }
}
