import { NextRequest, NextResponse } from "next/server";
import type Stripe from "stripe";

import { buildCheckoutLabels, isDryRun, visitorCountry } from "@/app/lib/checkout-labels";
import { getCorsHeaders } from "@/app/lib/cors";
import { errorForLog } from "@/app/lib/log-safe";
import {
  createStoreCheckoutSession,
  parseCartItems,
  quoteStoreCheckout,
  type CartItemInput,
} from "@/app/lib/store-checkout";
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
    payload = parseRequest(body);
  } catch (error) {
    // A JSON parse error quotes part of the body, which can hold the buyer's email.
    console.error("Invalid ACP checkout payload", errorForLog(error));
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Invalid JSON payload" },
      { status: 400, headers }
    );
  }

  const country = visitorCountry(request.headers);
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
      // A retry with the same idempotency key must send the same request to Stripe, and
      // an agent may retry from another region: then the label leaves the country out.
      labels: buildCheckoutLabels({ channel: "agent_api", country: idempotencyKey ? null : country }),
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
