import { NextRequest, NextResponse } from "next/server";
import type Stripe from "stripe";

import { buildCheckoutLabels, isDryRun } from "@/app/lib/checkout-labels";
import { refuseExtraCheckout } from "@/app/lib/checkout-limit";
import { getCorsHeaders } from "@/app/lib/cors";
import { errorForLog } from "@/app/lib/log-safe";
import {
  createStoreCheckoutSession,
  parseCartItems,
  quoteStoreCheckout,
  type CartItemInput,
} from "@/app/lib/store-checkout";
import { anyValue, fieldsOf, listOf, quoteFields, unknownFields } from "@/app/lib/request-fields";
import { getStripeClient } from "@/app/lib/stripe-client";
import { parseShipTo, type EuropeCountry } from "@/app/lib/europe";

// Agent checkout (ACP): the same Stripe checkout as the store's cart, so agent orders
// are priced from the catalog, carry size and color, and pay the same shipping.
// With `dry_run: true` it returns the price, shipping and countries we ship to, and creates
// no Stripe session: agents testing their flow should use it.
// `ship_to` names a European country whose setting is on (app/lib/europe.ts): the checkout then
// takes addresses there only, at its own shipping. While none is on, it is ignored.

type CheckoutRequest = {
  items: CartItemInput[];
  success_url?: string;
  cancel_url?: string;
  metadata?: Record<string, string>;
  customer_email?: string;
  locale?: Stripe.Checkout.SessionCreateParams.Locale;
  dry_run: boolean;
  ship_to?: EuropeCountry;
};

const MAX_AGENT_METADATA_KEYS = 40;

/**
 * Every field the checkout reads; `metadata` is the agent's own, so its keys are free. Anything
 * else is refused, so a guessed test field (test_run, "mode": "test"...) never opens a real
 * checkout as if it had been read.
 */
const CHECKOUT_FIELDS = fieldsOf({
  cart: fieldsOf({
    items: listOf(fieldsOf({ variantId: anyValue, quantity: anyValue, size: anyValue, color: anyValue })),
  }),
  customer: fieldsOf({ email: anyValue }),
  success_url: anyValue,
  successUrl: anyValue,
  cancel_url: anyValue,
  cancelUrl: anyValue,
  metadata: anyValue,
  locale: anyValue,
  dry_run: anyValue,
  ship_to: anyValue,
});

function refuseUnknownFields(body: unknown): string | null {
  const unknown = unknownFields(body, CHECKOUT_FIELDS);
  if (unknown.length === 0) return null;
  return `${unknown.length === 1 ? "Unknown field" : "Unknown fields"} ${quoteFields(unknown)}. The checkout takes cart ({ items: [{ variantId, quantity, size, color }] }), customer ({ email }), success_url, cancel_url, metadata, locale, ship_to and dry_run. To test without opening a checkout, send "dry_run": true. No checkout was opened.`;
}

function normaliseMetadata(value: unknown) {
  if (!value) {
    return undefined;
  }

  if (typeof value !== "object" || Array.isArray(value)) {
    throw new Error("`metadata` must be an object with string values");
  }

  const metadata: Record<string, string> = {};
  // Stripe takes 50 keys at most; leave room for ours (source, labels and the like).
  for (const [key, raw] of Object.entries(value).slice(0, MAX_AGENT_METADATA_KEYS)) {
    if (typeof raw === "undefined" || raw === null) {
      continue;
    }

    metadata[key] = String(raw);
  }

  return metadata;
}

/** Return addresses must be full web addresses; anything else is ignored. */
function webAddress(value: unknown) {
  return typeof value === "string" && /^https?:\/\//.test(value) ? value : undefined;
}

function resolveBaseUrl(request: NextRequest) {
  const forwardedProto = request.headers.get("x-forwarded-proto");
  const host = request.headers.get("host") || "localhost:3000";
  const protocol =
    forwardedProto || (host.includes("localhost") ? "http" : "https");

  return (
    process.env.SITE_URL ||
    process.env.NEXT_PUBLIC_SITE_URL ||
    (process.env.VERCEL_URL
      ? `https://${process.env.VERCEL_URL}`
      : `${protocol}://${host}`)
  );
}

function parseRequest(payload: unknown): CheckoutRequest {
  if (!payload || typeof payload !== "object") {
    throw new Error("Request body must be a JSON object");
  }

  const data = payload as Record<string, unknown> & {
    cart?: { items?: unknown };
    customer?: { email?: unknown };
  };

  const items = parseCartItems(data.cart?.items);
  if (!items) {
    throw new Error(
      "`cart.items` must be a non-empty array of { variantId, quantity (1-20), size, color }; tees and hoodies need a size"
    );
  }

  const email = data.customer?.email;
  const destination = parseShipTo(data.ship_to);
  if ("error" in destination) throw new Error(destination.error);
  return {
    items,
    success_url: webAddress(data.success_url ?? data.successUrl),
    cancel_url: webAddress(data.cancel_url ?? data.cancelUrl),
    metadata: normaliseMetadata(data.metadata),
    customer_email: typeof email === "string" && email ? email : undefined,
    locale: typeof data.locale === "string" ? (data.locale as CheckoutRequest["locale"]) : undefined,
    dry_run: isDryRun(data.dry_run),
    ...(destination.shipTo ? { ship_to: destination.shipTo } : {}),
  };
}

export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  const headers = getCorsHeaders(origin);

  let payload: CheckoutRequest;

  try {
    const body = await request.json();
    const unknown = refuseUnknownFields(body);
    if (unknown) {
      return NextResponse.json({ error: unknown }, { status: 400, headers });
    }
    payload = parseRequest(body);
  } catch (error) {
    // A JSON parse error quotes part of the body, which can hold the buyer's email.
    console.error("Invalid ACP checkout payload", errorForLog(error));
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Invalid JSON payload" },
      { status: 400, headers }
    );
  }

  const idempotencyKey = request.headers.get("idempotency-key") || undefined;

  if (payload.dry_run) {
    // The caller here is the agent's server, not the shopper, so its country says nothing
    // about where the order ships: leave it out of the quote.
    const quote = quoteStoreCheckout(payload.items, { country: null, shipTo: payload.ship_to });
    if ("error" in quote) {
      return NextResponse.json({ error: quote.error }, { status: 400, headers });
    }
    return NextResponse.json({ protocol: "acp-draft-2024-12", ...quote }, { headers });
  }

  const stripe = getStripeClient();
  if (!stripe) {
    console.error("STRIPE_SECRET_KEY is not configured");
    return NextResponse.json(
      { error: "Stripe is not configured" },
      { status: 500, headers }
    );
  }

  try {
    const tooMany = await refuseExtraCheckout(request, { headers });
    if (tooMany) return tooMany;

    const result = await createStoreCheckoutSession(stripe, payload.items, {
      baseUrl: resolveBaseUrl(request),
      successUrl: payload.success_url,
      cancelUrl: payload.cancel_url,
      customerEmail: payload.customer_email,
      locale: payload.locale,
      metadata: {
        ...payload.metadata,
        protocol: "acp-draft-2024-12",
        source: "acp-api",
        endpoint: "checkout",
        origin: origin || "unknown",
      },
      // The caller is the agent's server, so the request's country is the server's, not the
      // shopper's: the label leaves it out ("unknown"), as the dry run does. That also keeps a
      // retry with the same idempotency key identical when the agent retries from elsewhere.
      labels: buildCheckoutLabels({ channel: "agent_api", country: null }),
      idempotencyKey,
      shipTo: payload.ship_to,
    });

    if ("error" in result) {
      return NextResponse.json({ error: result.error }, { status: 400, headers });
    }

    const { session } = result;
    return NextResponse.json(
      {
        protocol: "acp-draft-2024-12",
        checkout_session: {
          id: session.id,
          status: session.status,
          url: session.url,
          expires_at: session.expires_at,
        },
      },
      { headers }
    );
  } catch (error) {
    // Stripe's error text can quote the buyer's email back; errorForLog masks it.
    console.error("Error creating ACP checkout session:", errorForLog(error));

    return NextResponse.json(
      { error: "Failed to create checkout session" },
      { status: 500, headers }
    );
  }
}

export function OPTIONS(request: NextRequest) {
  const origin = request.headers.get("origin");

  return new NextResponse(null, {
    status: 204,
    headers: getCorsHeaders(origin),
  });
}

export const runtime = "nodejs";
