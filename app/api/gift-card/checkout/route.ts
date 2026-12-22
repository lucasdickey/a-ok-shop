import { NextRequest, NextResponse } from "next/server";
import { getStripeClient } from "@/app/lib/stripe-client";
import { buildCheckoutLabels, parseAnalyticsId, visitorCountry } from "@/app/lib/checkout-labels";
import { parseSourceTag } from "@/app/lib/source-tag";
import { createBrandedCheckoutSession } from "@/app/lib/checkout-branding";
import {
  GIFT_CARD_COUNTRY,
  GIFT_CARD_COUNTRY_NOTE,
  giftCardCheckoutParams,
  giftCardsOn,
  parseGiftCardCents,
} from "@/app/lib/gift-code";
import { visitorAddress } from "@/app/lib/gift-card-limit";
import { takeRateLimit } from "@/app/lib/kv";

/*
 * Opens the Stripe checkout for one gift card (app/lib/gift-code.ts). Body: { cents, analytics_id?,
 * source_tag? }, cents being 2500, 5000 or 10000. Answers { url } to send the shopper to.
 * While the gift card switch is off, it answers "not found", as if it weren't there. A visitor who
 * isn't in the US, or whose country isn't known, is refused.
 */

// Checkouts one visitor may open in ten minutes: plenty for a buyer, while each one is a call on the
// shop's Stripe account, whose limit real orders share. Counted in Redis, or per server in memory.
const CHECKOUTS_PER_ADDRESS = 10;
const WINDOW_SECONDS = 10 * 60;

function checkoutAllowed(request: NextRequest): Promise<boolean> {
  return takeRateLimit(`giftcard-checkout:ip:${visitorAddress(request.headers)}`, CHECKOUTS_PER_ADDRESS, WINDOW_SECONDS);
}

// Where Stripe sends the shopper back to: the same choice the store's checkout makes
// (app/api/catalog/checkout/route.ts), so a preview's checkout returns to that preview.
function getBaseUrl(request: NextRequest): string {
  if (process.env.SITE_URL) return process.env.SITE_URL;
  if (process.env.NEXT_PUBLIC_SITE_URL) return process.env.NEXT_PUBLIC_SITE_URL;
  if (process.env.VERCEL_ENV === "production" && process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  }
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  const host = request.headers.get("host") || "localhost:3000";
  return `${host.includes("localhost") ? "http" : "https"}://${host}`;
}

const notFound = () => NextResponse.json({ error: "Not found" }, { status: 404 });

export async function POST(request: NextRequest) {
  if (!giftCardsOn()) return notFound();
  const country = visitorCountry(request.headers);
  if (country !== GIFT_CARD_COUNTRY) return NextResponse.json({ error: GIFT_CARD_COUNTRY_NOTE }, { status: 403 });
  if (!(await checkoutAllowed(request))) {
    return NextResponse.json({ error: "Too many checkouts opened from here lately. Please wait a few minutes." }, { status: 429 });
  }

  const body = await request.json().catch(() => null);
  const cents = parseGiftCardCents(body?.cents);
  if (!cents) {
    return NextResponse.json({ error: "Choose a $25, $50 or $100 gift card." }, { status: 400 });
  }

  const stripe = getStripeClient();
  if (!stripe) {
    return NextResponse.json({ error: "Payments aren't set up here." }, { status: 503 });
  }

  try {
    const params = giftCardCheckoutParams(cents, {
      baseUrl: getBaseUrl(request),
      labels: buildCheckoutLabels({
        channel: "site",
        country,
        analyticsId: parseAnalyticsId(body?.analytics_id),
        sourceTag: parseSourceTag(body?.source_tag),
      }),
    });
    const session = await createBrandedCheckoutSession(stripe, params);
    return NextResponse.json({ url: session.url });
  } catch (error) {
    console.error("Couldn't open a gift card checkout:", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Couldn't open the checkout. Please try again." }, { status: 502 });
  }
}

/**
 * The route takes POST alone; every other ask gets "not found", whether the switch is on or off.
 * Named one by one, as Next would otherwise answer OPTIONS itself, and PUT and the like with "not
 * allowed", showing the route is there while the switch is off. HEAD follows GET.
 */
export const GET = notFound;
export const PUT = notFound;
export const PATCH = notFound;
export const DELETE = notFound;
export const OPTIONS = notFound;
