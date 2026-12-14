// The shop's checkout route (app/api/catalog/checkout/route.ts) must still open Stripe's page when
// Stripe refuses the "keep me updated" box. On 14 Dec 2026 the live account refused it with a
// message that names no `param`, the route answered 500, and every cart's Checkout failed.
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import Stripe from "stripe";
import { NextRequest } from "next/server";
import { getProductByHandle } from "@/app/lib/catalog";

// @types/node 20 doesn't describe mock.module yet (Node 22.3+, --experimental-test-module-mocks).
const mockModule = (mock as unknown as {
  module: (specifier: string, options: { namedExports?: Record<string, unknown> }) => void;
}).module.bind(mock);

/** Stripe's refusal on the live account, word for word. */
const TERMS_REFUSAL =
  "To set `consent_collection.promotions`, please visit https://dashboard.stripe.com/settings/checkout to agree to the Terms of Service.";

// Stripe stand-in: refuses any session with the box, as the live account does, and records the rest.
const created: Stripe.Checkout.SessionCreateParams[] = [];
let refused = 0;
mockModule("@/app/lib/stripe-client", {
  namedExports: {
    getStripeClient: () => ({
      checkout: {
        sessions: {
          create: async (params: Stripe.Checkout.SessionCreateParams) => {
            if (params.consent_collection) {
              refused += 1;
              throw new Stripe.errors.StripeInvalidRequestError({
                type: "invalid_request_error",
                message: TERMS_REFUSAL,
                statusCode: 400,
              });
            }
            created.push(params);
            return {
              id: `cs_test_${created.length}`,
              status: "open",
              url: `https://checkout.stripe.com/c/pay/cs_test_${created.length}`,
              expires_at: Math.floor(Date.now() / 1000) + 3600,
              metadata: params.metadata,
            };
          },
          list: async () => ({ data: [] }),
        },
      },
    }),
  },
});

// Loaded after the stand-in above is in place.
const route = import("@/app/api/catalog/checkout/route");

test("the cart's Checkout opens Stripe's page when Stripe refuses the opt-in box", async () => {
  const tee = getProductByHandle("a-ok-long-context-tee");
  assert.ok(tee, "the Long Context Tee is in the catalog");
  const variant = tee.variants.edges
    .map((edge) => edge.node)
    .find((node) => node.availableForSale && node.selectedOptions?.some((o) => o.value === "Black"));
  assert.ok(variant, "the Long Context Tee is on sale in Black");

  const { POST } = await route;
  const errors = console.error;
  console.error = () => {};
  let response: Response;
  try {
    // The body the cart drawer sends (app/components/cart/CartDrawer.tsx).
    response = await POST(
      new NextRequest("https://a-ok.ai/api/catalog/checkout", {
        method: "POST",
        headers: { "content-type": "application/json", "x-vercel-ip-country": "US" },
        body: JSON.stringify({
          items: [{ variantId: variant.id, quantity: 1, size: "M", color: "Black" }],
          channel: "site",
          analytics_id: "0193b7a2-1c2d-7e3f-8a9b-0c1d2e3f4a5b",
          source_tag: "team-check",
          return_path: "/products/a-ok-long-context-tee",
        }),
      })
    );
  } finally {
    console.error = errors;
  }

  assert.equal(response.status, 200);
  const body = (await response.json()) as { url?: string };
  assert.match(body.url ?? "", /^https:\/\/checkout\.stripe\.com\//);
  assert.equal(refused, 1, "the box was asked for once");
  assert.equal(created.length, 1, "then the session opened without it");
  assert.equal(created[0].consent_collection, undefined);
  assert.equal(created[0].metadata?.channel, "site");
  assert.equal(created[0].metadata?.source_tag, "team-check");
});
