import { NextRequest, NextResponse } from "next/server";
import { getStripeClient } from "@/app/lib/stripe-client";
import {
  buildCheckoutLabels,
  isDryRun,
  parseAnalyticsId,
  parseBrowserChannel,
  visitorCountry,
} from "@/app/lib/checkout-labels";
import {
  createStoreCheckoutSession,
  parseCartItems,
  quoteStoreCheckout,
} from "@/app/lib/store-checkout";
import { parseSourceTag } from "@/app/lib/source-tag";
import { cartOfferTag } from "@/app/lib/cap-offer";
import { findCatalogVariant } from "@/app/lib/catalog";
import { parseShipTo } from "@/app/lib/europe";
import { cartReturnUrl } from "@/app/lib/cart-open";
import { agentCheckoutAnswer, checkAgentCheckout } from "@/app/lib/agent-checkout";
import { refuseExtraCheckout } from "@/app/lib/checkout-limit";
import { priceChange } from "@/app/lib/cart-prices-server";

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

/*
 * Checkout for the store's cart and for the begin_checkout tool (an AI agent in the
 * visitor's browser). Body: { items, channel?, analytics_id?, source_tag?, cart_offer?, return_path?, dry_run?, ship_to?, delivery_country?, express? }.
 * cart_offer "cap" tags the Stripe record only when the cart really holds the cap (app/lib/cap-offer.ts).
 * return_path is the page the shopper pressed Checkout on: Stripe's Back arrow returns there, cart open.
 * With dry_run, it returns what checkout would charge and creates nothing in Stripe.
 * ship_to names a European country whose setting is on (app/lib/europe.ts); while none is on, it
 * is ignored.
 * express true is the cart's Express choice: a checkout for US addresses only, with express shipping
 * and a phone number (app/lib/store-checkout.ts). Anything else is standard shipping.
 * For the begin_checkout tool (channel agent_browser), a real checkout opens only if the cart ships
 * to the agent's delivery_country, or else the visitor's own, and the answer adds the total and the
 * shopper's next step (app/lib/agent-checkout.ts).
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    const items = parseCartItems(body?.items);

    if (!items) {
      return NextResponse.json(
        { error: "Invalid or empty cart" },
        { status: 400 }
      );
    }

    const country = visitorCountry(request.headers);
    const destination = parseShipTo(body?.ship_to);
    if ("error" in destination) {
      return NextResponse.json({ error: destination.error }, { status: 400 });
    }
    const { shipTo } = destination;

    if (isDryRun(body?.dry_run)) {
      const quote = quoteStoreCheckout(items, { country, shipTo, buyerCountry: country });
      if ("error" in quote) {
        return NextResponse.json({ error: quote.error }, { status: 400 });
      }
      return NextResponse.json(quote);
    }

    // The shopper pays the price their cart showed, or sees the new one first.
    const change = priceChange(body?.items);
    if (change) return NextResponse.json(change, { status: 409 });

    // An AI agent's checkout opens only for a country this cart ships to.
    const channel = parseBrowserChannel(body?.channel);
    const agentCheck =
      channel === "agent_browser"
        ? checkAgentCheckout(items, { visitorCountry: country, deliveryCountry: body?.delivery_country, shipTo })
        : null;
    if (agentCheck && !agentCheck.ok) {
      const { error, shippingCountries, deliveryCountry } = agentCheck;
      return NextResponse.json(
        {
          error,
          checkout_opened: false,
          ...(shippingCountries ? { ships_to: shippingCountries } : {}),
          ...(deliveryCountry ? { delivery_country: deliveryCountry } : {}),
        },
        { status: 400 }
      );
    }

    const stripe = getStripeClient();
    if (!stripe) {
      return NextResponse.json(
        { error: "Stripe not configured" },
        { status: 500 }
      );
    }

    const tooMany = await refuseExtraCheckout(request);
    if (tooMany) return tooMany;

    const analyticsId = parseAnalyticsId(body?.analytics_id);
    const baseUrl = getBaseUrl(request);
    const result = await createStoreCheckoutSession(stripe, items, {
      baseUrl,
      cancelUrl: cartReturnUrl(baseUrl, body?.return_path),
      labels: buildCheckoutLabels({
        channel,
        country,
        analyticsId,
        sourceTag: parseSourceTag(body?.source_tag),
        cartOffer: cartOfferTag(
          body?.cart_offer,
          items.map((item) => findCatalogVariant(item.variantId)?.product.handle)
        ),
      }),
      reuseKey: analyticsId ?? undefined,
      collectPromotionsConsent: true,
      shipTo,
      express: body?.express === true,
      giftMessage: true,
      // A download is sold only to a visitor in the US or Canada (downloadCountryError, app/lib/store-checkout.ts).
      buyerCountry: country,
    });
    if ("error" in result) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }

    return NextResponse.json({
      url: result.session.url,
      reused: result.reused,
      ...(agentCheck?.ok ? agentCheckoutAnswer(agentCheck, result.session) : {}),
    });
  } catch (error) {
    console.error("Error creating checkout session:", error);
    return NextResponse.json(
      { error: "Failed to create checkout session" },
      { status: 500 }
    );
  }
}
