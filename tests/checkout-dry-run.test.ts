import { test } from "node:test";
import assert from "node:assert/strict";
import type Stripe from "stripe";
import { NextRequest } from "next/server";
import { getProductByHandle } from "@/app/lib/catalog";
import {
  createStoreCheckoutSession,
  quoteStoreCheckout,
  type CartItemInput,
} from "@/app/lib/store-checkout";
import { POST as catalogCheckout } from "@/app/api/catalog/checkout/route";
import { POST as agentCheckout } from "@/app/api/acp/checkout/route";
import { setUnitCents } from "@/app/lib/sets";
import { FLAT_SHIPPING_CENTS, FREE_SHIPPING_THRESHOLD_CENTS } from "@/app/lib/shipping";

// A real tee from the catalog, so the tests price it the way checkout does.
const tee = getProductByHandle("a-ok-sovereign-tee");
assert.ok(tee, "the Sovereign Tee is in the catalog");
const variant = tee.variants.edges.map((edge) => edge.node).find((node) => node.availableForSale);
assert.ok(variant, "the Sovereign Tee has a variant for sale");
const color = variant.selectedOptions?.find((option) => option.name.toLowerCase() === "color")?.value;
const unitCents = Math.round(parseFloat(variant.price.amount) * 100);
const oneTee = (quantity = 1): CartItemInput[] => [{ variantId: variant.id, quantity, size: "M", color }];

function post(url: string, body: unknown, country?: string) {
  return new NextRequest(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...(country ? { "x-vercel-ip-country": country } : {}) },
    body: JSON.stringify(body),
  });
}

test("a dry run prices the cart as checkout would, with shipping", () => {
  const quote = quoteStoreCheckout(oneTee(), { country: "NO" });
  assert.ok(!("error" in quote));
  assert.equal(quote.dry_run, true);
  assert.equal(quote.subtotal_cents, unitCents);
  // Shipping is whatever the checkout charges today: a flat rate under the free-shipping line.
  assert.equal(quote.shipping_cents, unitCents < FREE_SHIPPING_THRESHOLD_CENTS ? FLAT_SHIPPING_CENTS : 0);
  assert.equal(quote.total_before_tax_cents, quote.subtotal_cents + quote.shipping_cents);
  assert.deepEqual(quote.shipping_countries, ["US", "CA"]);
  assert.equal(quote.visitor_country, "NO");
  assert.equal(quote.ships_to_visitor_country, false);
  // Checkout picks the variant for the chosen color (and size, where the catalog has one).
  assert.equal(quote.line_items[0].size, "M");
  assert.equal(quote.line_items[0].color, color);
  assert.ok(quote.line_items[0].variant_id);
});

test("a dry run shows free shipping over the threshold", () => {
  const quote = quoteStoreCheckout(oneTee(2), { country: "US" });
  assert.ok(!("error" in quote));
  // Two tees are a set (app/lib/sets.ts): each 10% off, and still past the free-shipping line.
  assert.equal(quote.subtotal_cents, setUnitCents(unitCents) * 2);
  assert.equal(quote.shipping_cents, setUnitCents(unitCents) * 2 < FREE_SHIPPING_THRESHOLD_CENTS ? FLAT_SHIPPING_CENTS : 0);
  assert.equal(quote.ships_to_visitor_country, true);
});

test("a dry run gives the same errors as checkout", () => {
  const quote = quoteStoreCheckout([{ variantId: variant.id, quantity: 1, color }], { country: null });
  assert.ok("error" in quote);
  assert.match(quote.error, /Choose a size/);
});

test("the cart's checkout route answers a dry run without Stripe", async () => {
  const saved = process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_SECRET_KEY;
  try {
    const response = await catalogCheckout(
      post("https://a-ok.ai/api/catalog/checkout", { items: oneTee(), dry_run: true, channel: "agent_browser" }, "IL")
    );
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.dry_run, true);
    assert.equal(body.visitor_country, "IL");
    assert.equal(body.ships_to_visitor_country, false);
    assert.equal(body.url, undefined);
  } finally {
    if (saved !== undefined) process.env.STRIPE_SECRET_KEY = saved;
  }
});

test("the agent checkout API answers a dry run without Stripe", async () => {
  const saved = process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_SECRET_KEY;
  try {
    const response = await agentCheckout(
      post("https://a-ok.ai/api/acp/checkout", { cart: { items: oneTee() }, dry_run: true }, "US")
    );
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.protocol, "acp-draft-2024-12");
    assert.equal(body.dry_run, true);
    assert.equal(body.checkout_session, undefined);
    // The caller is the agent's server, so its country is left out of the quote.
    assert.equal(body.visitor_country, null);
    assert.equal(body.ships_to_visitor_country, null);
  } finally {
    if (saved !== undefined) process.env.STRIPE_SECRET_KEY = saved;
  }
});

/** Stands in for Stripe: keeps created sessions and lists the open ones. */
function fakeStripe() {
  const created: Stripe.Checkout.SessionCreateParams[] = [];
  const sessions: Stripe.Checkout.Session[] = [];
  let lists = 0;
  const stripe = {
    checkout: {
      sessions: {
        create: async (params: Stripe.Checkout.SessionCreateParams) => {
          created.push(params);
          const now = Math.floor(Date.now() / 1000);
          const session = {
            id: `cs_test_${created.length}`,
            url: `https://checkout.stripe.com/c/pay/cs_test_${created.length}`,
            status: "open",
            created: now,
            expires_at: now + 24 * 60 * 60,
            metadata: params.metadata,
            client_reference_id: params.client_reference_id ?? null,
          } as unknown as Stripe.Checkout.Session;
          sessions.push(session);
          return session;
        },
        list: async (params: Stripe.Checkout.SessionListParams) => {
          lists += 1;
          const since = (params.created as Stripe.RangeQueryParam | undefined)?.gte ?? 0;
          return {
            data: sessions.filter(
              (session) => (!params.status || session.status === params.status) && session.created >= since
            ),
          };
        },
      },
    },
  } as unknown as Stripe;
  return { stripe, created, sessions, lists: () => lists };
}

const labels = {
  channel: "site" as const,
  visitor_country: "IL",
  ships_to_visitor_country: "no" as const,
  posthog_distinct_id: "0193b7a2-1c2d-7e3f-8a9b-0c1d2e3f4a5b",
};

test("every checkout carries its labels, and a caller's notes can't overwrite them", async () => {
  const fake = fakeStripe();
  const result = await createStoreCheckoutSession(fake.stripe, oneTee(), {
    baseUrl: "https://a-ok.ai",
    metadata: { source: "acp-api", channel: "site", note: "kept" },
    labels: { ...labels, channel: "agent_api" },
  });
  assert.ok(!("error" in result));
  const metadata = fake.created[0].metadata ?? {};
  assert.equal(metadata.source, "acp-api");
  assert.equal(metadata.note, "kept");
  assert.equal(metadata.channel, "agent_api");
  assert.equal(metadata.visitor_country, "IL");
  assert.equal(metadata.ships_to_visitor_country, "no");
  assert.equal(metadata.posthog_distinct_id, labels.posthog_distinct_id);
  assert.equal(fake.created[0].client_reference_id, labels.posthog_distinct_id);
  // Shipping stays as it was: US and Canada only.
  assert.deepEqual(fake.created[0].shipping_address_collection?.allowed_countries, ["US", "CA"]);
});

test("the same visitor checking out the same cart gets their open session back", async () => {
  const fake = fakeStripe();
  const options = { baseUrl: "https://a-ok.ai", labels, reuseKey: labels.posthog_distinct_id };

  const first = await createStoreCheckoutSession(fake.stripe, oneTee(), options);
  const second = await createStoreCheckoutSession(fake.stripe, oneTee(), options);
  assert.ok(!("error" in first) && !("error" in second));
  assert.equal(first.reused, false);
  assert.equal(second.reused, true);
  assert.equal(second.session.id, first.session.id);
  assert.equal(fake.created.length, 1);

  // A different cart, or a different visitor, gets a new session.
  const bigger = await createStoreCheckoutSession(fake.stripe, oneTee(2), options);
  const someoneElse = await createStoreCheckoutSession(fake.stripe, oneTee(), { ...options, reuseKey: "another-visitor-id" });
  assert.ok(!("error" in bigger) && !("error" in someoneElse));
  assert.equal(bigger.reused, false);
  assert.equal(someoneElse.reused, false);
  assert.equal(fake.created.length, 3);
});

const reuseOptions = { baseUrl: "https://a-ok.ai", labels, reuseKey: labels.posthog_distinct_id };

/** Opens a session, changes it, and checks the same cart then gets a new one. */
async function expectNewSessionAfter(change: (session: { status: string; created: number; expires_at: number }) => void) {
  const fake = fakeStripe();
  const first = await createStoreCheckoutSession(fake.stripe, oneTee(), reuseOptions);
  assert.ok(!("error" in first));
  change(fake.sessions[0] as unknown as { status: string; created: number; expires_at: number });
  const again = await createStoreCheckoutSession(fake.stripe, oneTee(), reuseOptions);
  assert.ok(!("error" in again));
  assert.equal(again.reused, false);
  assert.notEqual(again.session.id, first.session.id);
}

test("a paid session is never handed out again", () =>
  expectNewSessionAfter((session) => {
    session.status = "complete";
  }));

test("a session about to expire is not handed out again", () =>
  expectNewSessionAfter((session) => {
    session.expires_at = Math.floor(Date.now() / 1000) + 10 * 60;
  }));

test("a session older than 30 minutes is not handed out again", () =>
  expectNewSessionAfter((session) => {
    session.created -= 31 * 60;
  }));

test("without a visitor id, every checkout is new and Stripe isn't searched", async () => {
  const fake = fakeStripe();
  await createStoreCheckoutSession(fake.stripe, oneTee(), { baseUrl: "https://a-ok.ai", labels });
  await createStoreCheckoutSession(fake.stripe, oneTee(), { baseUrl: "https://a-ok.ai", labels });
  assert.equal(fake.created.length, 2);
  assert.equal(fake.lists(), 0);
});

test("if the search fails, checkout still opens", async () => {
  const fake = fakeStripe();
  (fake.stripe.checkout.sessions as unknown as { list: () => Promise<never> }).list = async () => {
    throw new Error("Stripe is down");
  };
  const result = await createStoreCheckoutSession(fake.stripe, oneTee(), {
    baseUrl: "https://a-ok.ai",
    labels,
    reuseKey: labels.posthog_distinct_id,
  });
  assert.ok(!("error" in result));
  assert.equal(result.reused, false);
  assert.equal(fake.created.length, 1);
});

/** Sends the body to the ACP checkout with no Stripe configured. */
async function agentCheckoutWithoutStripe(body: unknown) {
  const saved = process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_SECRET_KEY;
  try {
    const response = await agentCheckout(post("https://a-ok.ai/api/acp/checkout", body));
    return { status: response.status, body: await response.json() };
  } finally {
    if (saved !== undefined) process.env.STRIPE_SECRET_KEY = saved;
  }
}

test("the agent checkout API refuses a field it doesn't read, naming it, and opens nothing", async () => {
  const cart = { items: oneTee() };
  const cases: Array<{ body: Record<string, unknown>; field: string }> = [
    { body: { cart, test_run: true }, field: "test_run" },
    { body: { cart, mode: "test" }, field: "mode" },
    { body: { cart, live: false }, field: "live" },
    { body: { cart, dryRun: true }, field: "dryRun" },
    { body: { cart, preview: true, dry_run: true }, field: "preview" },
    { body: { cart: { ...cart, test: true } }, field: "cart.test" },
    { body: { cart: { items: [{ ...oneTee()[0], handle: "a-ok-sovereign-tee" }] } }, field: "cart.items[0].handle" },
    { body: { cart, customer: { email: "buyer@example.com", sandbox: true } }, field: "customer.sandbox" },
    // The real ACP spec's top-level items: refused by name, not with a vaguer error.
    { body: { items: oneTee() }, field: "items" },
  ];
  for (const { body, field } of cases) {
    const answer = await agentCheckoutWithoutStripe(body);
    assert.equal(answer.status, 400, field);
    assert.match(answer.body.error, new RegExp(`^Unknown field ${JSON.stringify(field).replace(/[[\]]/g, "\\$&")}\\.`), field);
    assert.match(answer.body.error, /To test without opening a checkout, send "dry_run": true\. No checkout was opened\.$/, field);
    assert.equal(answer.body.checkout_session, undefined, field);
  }
});

test("the agent checkout API still reads every field it documents", async () => {
  const full = {
    cart: { items: oneTee() },
    customer: { email: "buyer@example.com" },
    success_url: "https://agent.example/done",
    cancel_url: "https://agent.example/cancel",
    metadata: { order_ref: "42", test: "free-form keys are the agent's own" },
    locale: "en",
    dry_run: true,
  };
  const dry = await agentCheckoutWithoutStripe(full);
  assert.equal(dry.status, 200, JSON.stringify(dry.body));
  assert.equal(dry.body.dry_run, true);

  // The camel-case return addresses, and a real request: it gets past the check to Stripe,
  // which isn't configured here.
  const { success_url: _s, cancel_url: _c, ...rest } = full;
  const real = await agentCheckoutWithoutStripe({ ...rest, successUrl: full.success_url, cancelUrl: full.cancel_url, dry_run: false });
  assert.equal(real.status, 500);
  assert.equal(real.body.error, "Stripe is not configured");
});
