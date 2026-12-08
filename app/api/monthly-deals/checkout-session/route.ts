import { NextRequest, NextResponse } from "next/server";
import { getStripeClient } from "@/app/lib/stripe-client";
import { giftCardLookupAllowed } from "@/app/lib/gift-card-limit";
import { errorForLog } from "@/app/lib/log-safe";
import { answerOrderSummary } from "@/app/lib/order-summary";

// Mark as dynamic to prevent static rendering during build
export const dynamic = "force-dynamic";

// The answer is about one order: never kept by a browser or a shared cache.
const NO_STORE = { "Cache-Control": "private, no-store" };

/**
 * POST /api/monthly-deals/checkout-session  { "ref": "<Checkout Session id>" }
 * The monthly-deal thank-you page's order summary: items, sizes, colours and amounts of a paid
 * order, and nothing about the buyer. What it holds, and when it answers, is in
 * app/lib/order-summary.ts. The reference goes in the body, so it stays out of request logs.
 */
export async function POST(request: NextRequest) {
  let body: unknown = null;
  try {
    body = await request.json();
  } catch {
    // Read as a missing reference below.
  }
  const answer = await answerOrderSummary(body, request.headers, {
    stripe: getStripeClient(),
    lookupAllowed: giftCardLookupAllowed,
    logError: (error) => console.error("Monthly deal order lookup failed", errorForLog(error)),
  });
  return NextResponse.json(answer.body, { status: answer.status, headers: NO_STORE });
}
