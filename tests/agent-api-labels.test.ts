// The ACP agent checkout (app/api/acp/checkout/route.ts) labels its Stripe sessions without
// a country: the request comes from the agent's server, so its country isn't the shopper's.
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { getProductByHandle } from "@/app/lib/catalog";

// @types/node 20 doesn't describe mock.module yet (Node 22.3+, --experimental-test-module-mocks).
const mockModule = (mock as unknown as {
  module: (specifier: string, options: { namedExports?: Record<string, unknown> }) => void;
}).module.bind(mock);

// Stripe stand-in: records the session it is asked to create.
const created: Array<{ metadata?: Record<string, string> }> = [];
mockModule("@/app/lib/stripe-client", {
  namedExports: {
    getStripeClient: () => ({
      checkout: {
        sessions: {
          create: async (params: { metadata?: Record<string, string> }) => {
            created.push(params);
            return { id: "cs_test_labels", status: "open", url: "https://checkout.stripe.com/test", expires_at: 1 };
          },
        },
      },
    }),
  },
});

// Loaded after the stand-in above is in place.
const route = import("@/app/api/acp/checkout/route");

test("an ACP checkout records the country as unknown, whatever the agent's server's country", async () => {
  const tee = getProductByHandle("a-ok-world-model-tee");
  assert.ok(tee);
  const variant = tee.variants.edges.map((edge) => edge.node).find((node) => node.availableForSale);
  assert.ok(variant);

  const { POST } = await route;
  const response = await POST(
    new NextRequest("https://a-ok.ai/api/acp/checkout", {
      method: "POST",
      headers: { "content-type": "application/json", "x-vercel-ip-country": "DE" },
      body: JSON.stringify({ cart: { items: [{ variantId: variant.id, quantity: 1, size: "M" }] } }),
    })
  );
  assert.equal(response.status, 200);
  assert.equal(created.length, 1);
  const metadata = created[0].metadata ?? {};
  assert.equal(metadata.channel, "agent_api");
  assert.equal(metadata.ships_to_visitor_country, "unknown");
  assert.equal(metadata.visitor_country, "unknown");
});
