// One address may ask for 30 checkouts a minute (app/lib/checkout-limit.ts), counted together for the
// cart, the monthly deal and the agents' routes. Stripe and Redis are stand-ins here.
import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { getProductByHandle } from "@/app/lib/catalog";
import { checkoutProblem } from "@/app/lib/checkout-message";
import { MONTHLY_DEAL, MONTHLY_DEAL_HANDLE, monthlyDealVariantId } from "@/app/lib/monthly-deal";

// @types/node 20 doesn't describe mock.module yet (Node 22.3+, --experimental-test-module-mocks).
const mockModule = (mock as unknown as {
  module: (specifier: string, options: { namedExports?: Record<string, unknown>; defaultExport?: unknown }) => void;
}).module.bind(mock);

/** Every checkout or payment the shop asked Stripe for. */
let opened = 0;
const open = async () => {
  opened += 1;
  return { id: `cs_test_${opened}`, status: "open", url: `https://checkout.stripe.com/c/pay/cs_test_${opened}`, expires_at: 1 };
};
mockModule("@/app/lib/stripe-client", {
  namedExports: {
    getStripeClient: () => ({
      checkout: { sessions: { create: open, list: async () => ({ data: [] }) } },
      paymentIntents: {
        // Stripe's own record of payments: none made before.
        list: async function* () {},
        search: async () => ({ data: [] }),
        create: async (params: { amount: number }) => {
          opened += 1;
          return { id: `pi_test_${opened}`, status: "succeeded", amount: params.amount, currency: "usd", created: 1700000000 };
        },
      },
    }),
  },
});

/** Redis as it may be found: working, refusing every command, or never answering. */
let redisIs: "working" | "failing" | "silent" = "working";
const counts = new Map<string, number>();
const answer = async <T>(value: () => T): Promise<T> => {
  if (redisIs === "failing") throw new Error("Connection is closed.");
  if (redisIs === "silent") return new Promise<never>(() => {});
  return value();
};
mockModule("ioredis", {
  defaultExport: class {
    incr = (key: string) =>
      answer(() => {
        counts.set(key, (counts.get(key) ?? 0) + 1);
        return counts.get(key)!;
      });
    expire = () => answer(() => 1);
    get = async () => null;
    set = async () => "OK";
  },
});

// Loaded after the stand-ins above are in place.
const routes = Promise.all([
  import("@/app/api/catalog/checkout/route"),
  import("@/app/api/monthly-deals/create-checkout-session/route"),
  import("@/app/api/acp/checkout/route"),
  import("@/app/api/mpp/purchase/route"),
]);
const limit = import("@/app/lib/checkout-limit");

const tee = getProductByHandle("a-ok-world-model-tee");
const variant = tee?.variants.edges.map((edge) => edge.node).find((node) => node.availableForSale);
assert.ok(tee && variant, "the World Model Tee is on sale");
const line = { variantId: variant.id, quantity: 1, size: "M" };
const dealSize = "M";
const dealLine = {
  variantId: monthlyDealVariantId(dealSize, MONTHLY_DEAL.colors[0]),
  handle: MONTHLY_DEAL_HANDLE,
  quantity: 1,
  size: dealSize,
  color: MONTHLY_DEAL.colors[0],
};
const agentOrder = {
  items: [{ handle: "a-ok-world-model-tee", ...line }],
  email: "buyer@example.com",
  agentId: "test-agent",
  shipping: {
    name: "Test Buyer",
    address: { line1: "1 Test St", city: "Portland", state: "OR", postal_code: "97201", country: "US" },
  },
};

type Way = "cart" | "deal" | "agent" | "payment";
let sent = 0;
/** Sends one checkout by the given way in, from the given address ("" sends none). */
async function checkout(way: Way, address: string, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
  const [cart, deal, agent, payment] = await routes;
  sent += 1;
  const { POST, path, body } = {
    cart: { POST: cart.POST, path: "catalog/checkout", body: { items: [line], channel: "site" } },
    deal: { POST: deal.POST, path: "monthly-deals/create-checkout-session", body: { items: [dealLine] } },
    agent: { POST: agent.POST, path: "acp/checkout", body: { cart: { items: [line] } } },
    // A payment names its payment request, so each of these is an order of its own.
    payment: { POST: payment.POST, path: "mpp/purchase", body: agentOrder },
  }[way];
  const credential = Buffer.from(JSON.stringify({ challenge: { id: `request-${sent}` }, payload: { spt: `spt_${sent}` } }));
  return POST(
    new NextRequest(`https://a-ok.ai/api/${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-vercel-ip-country": "US",
        ...(address ? { "x-real-ip": address } : {}),
        ...(way === "payment" ? { authorization: `Payment ${credential.toString("base64url")}` } : {}),
        ...headers,
      },
      body: JSON.stringify({ ...body, ...extra }),
    })
  );
}

const savedEnv = { ...process.env };
const quiet = { log: console.log, warn: console.warn, error: console.error };
beforeEach(() => {
  process.env.REDIS_URL = "redis://stand-in";
  process.env.STRIPE_NETWORK_ID = "net_test";
  process.env.STRIPE_SECRET_KEY = "sk_test_checkout_limit";
  redisIs = "working";
  counts.clear();
  opened = 0;
  Object.assign(console, { log: () => {}, warn: () => {}, error: () => {} });
  // 20 seconds into a minute; only the clock stands still, timers still run.
  mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-27T15:00:20Z") });
});
afterEach(() => {
  mock.timers.reset();
  Object.assign(console, quiet);
  process.env = { ...savedEnv };
});

for (const way of ["cart", "deal", "agent", "payment"] as const) {
  test(`${way}: 30 checkouts a minute open for one address, the next is asked to wait, and another address isn't`, async () => {
    const { CHECKOUTS_PER_MINUTE } = await limit;
    assert.equal(CHECKOUTS_PER_MINUTE, 30);
    for (let i = 1; i <= 30; i += 1) assert.equal((await checkout(way, "203.0.113.7")).status, 200, `checkout ${i}`);
    assert.equal(opened, 30);

    const refused = await checkout(way, "203.0.113.7");
    assert.equal(refused.status, 429);
    assert.equal(refused.headers.get("retry-after"), "40", "the seconds left in this minute");
    const { error, orderId } = (await refused.json()) as { error: string; orderId?: string };
    if (way === "payment") {
      // An earlier try may have been paid, so it never says "nothing was charged" of the order.
      assert.match(error, /This request charged nothing\. If an earlier try of this order was paid, that payment stands\./);
      assert.ok(orderId);
    } else {
      assert.match(error, /nothing was charged for it\. Please wait a minute and try again\.$/);
    }
    assert.equal(opened, 30, "Stripe wasn't asked");

    assert.equal((await checkout(way, "203.0.113.8")).status, 200, "another address");
    mock.timers.tick(40_000);
    assert.equal((await checkout(way, "203.0.113.7")).status, 200, "the same address, after the wait");
  });
}

test("the ways to check out share one count", async () => {
  const ways = ["cart", "deal", "agent", "payment"] as const;
  for (let i = 0; i < 30; i += 1) assert.equal((await checkout(ways[i % 4], "203.0.113.7")).status, 200);
  for (const way of ways) assert.equal((await checkout(way, "203.0.113.7")).status, 429, way);
});

test("a browser on an allowed site can read the agents' route's refusal, as it can its other answers", async () => {
  const origin = { origin: "https://a-ok.ai" };
  const allowed = (await checkout("agent", "203.0.113.7", {}, origin)).headers.get("access-control-allow-origin");
  for (let i = 1; i < 30; i += 1) await checkout("agent", "203.0.113.7");
  const refused = await checkout("agent", "203.0.113.7", {}, origin);
  assert.equal(refused.status, 429);
  assert.ok(allowed);
  assert.equal(refused.headers.get("access-control-allow-origin"), allowed);
});

test("dry runs and empty carts aren't counted", async () => {
  for (let i = 0; i < 40; i += 1) {
    assert.equal((await checkout("cart", "203.0.113.7", { dry_run: true })).status, 200);
    assert.equal((await checkout("agent", "203.0.113.7", { dry_run: true })).status, 200);
    assert.equal((await checkout("cart", "203.0.113.7", { items: [] })).status, 400);
  }
  assert.equal(counts.size, 0);
  assert.equal((await checkout("cart", "203.0.113.7")).status, 200);
});

test("the address counted is the one Vercel gives", async () => {
  for (let i = 0; i < 30; i += 1) await checkout("cart", "203.0.113.7", {}, { "x-forwarded-for": `198.51.100.${i}` });
  assert.equal((await checkout("cart", "203.0.113.7", {}, { "x-forwarded-for": "198.51.100.200" })).status, 429);
});

test("where the shop runs without Vercel's address header, checkout opens", async () => {
  for (let i = 0; i < 35; i += 1) assert.equal((await checkout("cart", "")).status, 200);
});

test("a count left without an expiry doesn't reach the next minute", async () => {
  for (let i = 0; i < 31; i += 1) await checkout("cart", "203.0.113.7");
  mock.timers.tick(40_000);
  // The stand-in never drops a key, as if every expiry had been lost.
  assert.equal(counts.size, 1);
  assert.equal((await checkout("cart", "203.0.113.7")).status, 200);
});

test("if Redis fails, checkout still opens, and this server counts alone", async () => {
  redisIs = "failing";
  for (let i = 0; i < 30; i += 1) assert.equal((await checkout("cart", "203.0.113.20")).status, 200);
  assert.equal((await checkout("cart", "203.0.113.20")).status, 429);
  assert.equal((await checkout("cart", "203.0.113.21")).status, 200);
});

test("if Redis never answers, checkout opens after about a second, and this server counts alone", async () => {
  redisIs = "silent";
  const started = performance.now();
  const answers = await Promise.all(Array.from({ length: 31 }, () => checkout("cart", "203.0.113.30")));
  const waited = performance.now() - started;
  assert.ok(waited > 900 && waited < 5000, `waited ${Math.round(waited)} ms`);
  assert.deepEqual(answers.map((a) => a.status).sort(), [...Array(30).fill(200), 429]);
});

test("the shopper reads the wait as it is, and is told to change the cart only when that helps", async () => {
  const { TOO_MANY_CHECKOUTS } = await limit;
  assert.equal(checkoutProblem(new Error(TOO_MANY_CHECKOUTS)), TOO_MANY_CHECKOUTS);
  assert.equal(
    checkoutProblem(new Error("Choose a size for the World Model Tee.")),
    "Choose a size for the World Model Tee. Please update your cart and try again."
  );
  // An item taken off sale (priceStoreCart, app/lib/store-checkout.ts): what to do is said once.
  const retired = "Multithreaded Tee is no longer available. Remove it from your cart.";
  assert.equal(checkoutProblem(new Error(retired)), retired);
  const general = "There was an error processing your order. Please try again.";
  const browsers = [
    new TypeError("Failed to fetch"),
    new SyntaxError("Unexpected token"),
    // Safari, for an answer it can't read.
    new DOMException("The string did not match the expected pattern.", "SyntaxError"),
  ];
  for (const error of [new Error("Failed to create checkout session"), new Error(""), ...browsers, "?"]) {
    assert.equal(checkoutProblem(error), general);
  }
});
