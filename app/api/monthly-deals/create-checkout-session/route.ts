import { NextRequest, NextResponse } from "next/server";
import { getStripeClient } from "@/app/lib/stripe-client";
import { cartOfferTag } from "@/app/lib/cap-offer";
import { cartReturnUrl } from "@/app/lib/cart-open";
import { findCatalogVariant } from "@/app/lib/catalog";
import { buildCheckoutLabels, parseAnalyticsId, visitorCountry } from "@/app/lib/checkout-labels";
import { createStoreCheckoutSession, parseCartItems } from "@/app/lib/store-checkout";
import { MONTHLY_DEAL } from "@/app/lib/monthly-deal";
import { priceMonthlyDealLines } from "@/app/lib/monthly-deal-checkout";
import { parseSourceTag } from "@/app/lib/source-tag";
import { refuseExtraCheckout } from "@/app/lib/checkout-limit";
import { priceChange } from "@/app/lib/cart-prices-server";

/*
 * Checkout for a cart that holds the monthly deal, from any page (app/components/cart/CartDrawer.tsx).
 * Prices come from the server, never from the browser: the deal hoodie is priced from
 * app/lib/monthly-deal.ts, and anything else in the cart is priced from the catalog, the same way
 * the main store checkout does it. return_path is the page the shopper pressed Checkout on: Stripe's
 * Back arrow returns there, cart open.
 */

function getBaseUrl(request: NextRequest): string {
  if (process.env.SITE_URL) return process.env.SITE_URL;
  if (process.env.NEXT_PUBLIC_SITE_URL) return process.env.NEXT_PUBLIC_SITE_URL;
  if (
    process.env.VERCEL_ENV === "production" &&
    process.env.VERCEL_PROJECT_PRODUCTION_URL
  ) {
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  }
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;

  const host = request.headers.get("host") || "localhost:3000";
  const protocol = host.includes("localhost") ? "http" : "https";
  return `${protocol}://${host}`;
}

export async function POST(request: NextRequest) {
  try {
    const stripe = getStripeClient();
    if (!stripe) {
      return NextResponse.json(
        { error: "Stripe not configured" },
        { status: 500 }
      );
    }

    // Only ids, sizes, colors and quantities are read from the browser. Any title or subtotal
    // it sends is ignored, and its prices are only compared with today's (priceChange).
    const body = await request.json().catch(() => null);
    const items = parseCartItems(body?.items);
    if (!items) {
      return NextResponse.json(
        { error: "Your cart is empty or has an invalid item" },
        { status: 400 }
      );
    }

    // The deal is priced, and its shipping countries set, on the server (monthly-deal-checkout.ts).
    const deal = priceMonthlyDealLines(items);
    if ("error" in deal) {
      return NextResponse.json({ error: deal.error }, { status: 400 });
    }
    const { catalogItems, dealLines } = deal;

    // The shopper pays the price their cart showed, or sees the new one first.
    const change = priceChange(body?.items);
    if (change) return NextResponse.json(change, { status: 409 });

    const tooMany = await refuseExtraCheckout(request);
    if (tooMany) return tooMany;

    const baseUrl = getBaseUrl(request);
    const analyticsId = parseAnalyticsId(body?.analytics_id);
    const result = await createStoreCheckoutSession(stripe, catalogItems, {
      baseUrl,
      successUrl: `${baseUrl}/monthly-deals/success?session_id={CHECKOUT_SESSION_ID}`,
      cancelUrl: cartReturnUrl(baseUrl, body?.return_path) ?? `${baseUrl}/monthly-deals`,
      metadata: { source: "monthly-deals", month: MONTHLY_DEAL.month },
      labels: buildCheckoutLabels({
        channel: "monthly_deal",
        country: visitorCountry(request.headers),
        analyticsId,
        sourceTag: parseSourceTag(body?.source_tag),
        // A cap added from the cart's offer, tagged only if the cart really holds it.
        cartOffer: cartOfferTag(
          body?.cart_offer,
          items.map((item) => findCatalogVariant(item.variantId)?.product.handle)
        ),
      }),
      reuseKey: analyticsId ?? undefined,
      serverPricedLines: dealLines,
      collectPromotionsConsent: true,
      giftMessage: true,
    });
    if ("error" in result) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }

    return NextResponse.json({ url: result.session.url });
  } catch (error) {
    console.error("Error creating checkout session:", error);
    return NextResponse.json(
      { error: "Failed to create checkout session" },
      { status: 500 }
    );
  }
}
