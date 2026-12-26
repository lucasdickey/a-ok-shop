// The agent (MPP) buyer's confirmation email in the Stripe webhook,
// app/api/stripe/webhook/route.ts: one email per payment however often Stripe delivers the
// paid event (finding B5). Stripe, Redis and Resend are stand-ins; the real runOnce
// (app/lib/kv.ts) runs against an in-memory Redis.
import { mock, test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { getProductByHandle } from "@/app/lib/catalog";

// @types/node 20 doesn't describe mock.module yet (Node 22.3+, --experimental-test-module-mocks).
const mockModule = (mock as unknown as {
  module: (specifier: string, options: { namedExports?: Record<string, unknown>; defaultExport?: unknown }) => void;
}).module.bind(mock);

// In-memory Redis with the commands kv.ts uses.
const redisData = new Map<string, string>();
class FakeRedis {
  async set(key: string, value: string, ...args: Array<string | number>) {
    if (args.includes("NX") && redisData.has(key)) return null;
    redisData.set(key, value);
    return "OK";
  }
  async get(key: string) {
    return redisData.get(key) ?? null;
  }
  async del(key: string) {
    return redisData.delete(key) ? 1 : 0;
  }
  async incr(key: string) {
    const next = Number(redisData.get(key) ?? 0) + 1;
    redisData.set(key, String(next));
    return next;
  }
  async expire() {
    return 1;
  }
}
mockModule("ioredis", { defaultExport: FakeRedis });

// Stripe stand-in: the signature check passes and the event is the body itself.
mockModule("@/app/lib/stripe-client", {
  namedExports: {
    getStripeClient: () => ({
      webhooks: { constructEvent: (body: string) => JSON.parse(body) },
      paymentIntents: { retrieve: async () => ({ ...paymentIntent, status: "succeeded", amount_received: paymentIntent.amount }) },
    }),
  },
});

// Loaded after the stand-ins above are in place.
const route = import("@/app/api/stripe/webhook/route");
const POST = async (request: NextRequest) => (await route).POST(request);

const tee = getProductByHandle("a-ok-world-model-tee");
assert.ok(tee);
const variantId = tee.variants.edges[0].node.id;

const paymentIntent = {
  id: "pi_test_b5",
  object: "payment_intent",
  amount: 3999,
  currency: "usd",
  created: 1700000000,
  livemode: false,
  receipt_email: "buyer@example.com",
  shipping: {
    name: "Test Buyer",
    address: { line1: "1 Test St", city: "Portland", state: "OR", postal_code: "97201", country: "US" },
  },
  metadata: {
    source: "mpp-agent",
    agentId: "test-agent",
    orderId: "mpp_test",
    customerEmail: "buyer@example.com",
    itemCount: "1",
    items: JSON.stringify([{ handle: "a-ok-world-model-tee", variantId, quantity: 1, size: "M" }]),
  },
};

// Resend stand-in: records each request, can fail a kind of email, and, like Resend, sends
// a repeat of an Idempotency-Key it has already accepted only once.
type Kind = "confirmation" | "alert";
const resend = {
  requests: [] as Array<{ kind: Kind; key: string }>,
  accepted: new Set<string>(),
  failNext: { confirmation: 0, alert: 0 },
  sent(kind: Kind) {
    return Array.from(resend.accepted).filter((key) => key.startsWith(kind === "alert" ? "order-alert-" : "mpp-confirmation-")).length;
  },
};
globalThis.fetch = (async (_url: string, init: { headers: Record<string, string> }) => {
  const key = init.headers["Idempotency-Key"] ?? "";
  const kind: Kind = key.startsWith("order-alert-") ? "alert" : "confirmation";
  resend.requests.push({ kind, key });
  if (resend.failNext[kind] > 0) {
    resend.failNext[kind]--;
    return new Response("unavailable", { status: 503 });
  }
  if (key) resend.accepted.add(key);
  return new Response(JSON.stringify({ id: "email_test" }), { status: 200 });
}) as typeof fetch;

function deliver() {
  return POST(
    new NextRequest("https://a-ok.ai/api/stripe/webhook", {
      method: "POST",
      headers: { "stripe-signature": "t=1,v1=test" },
      body: JSON.stringify({ id: "evt_test", type: "payment_intent.succeeded", data: { object: paymentIntent } }),
    })
  );
}

const confirmations = () => resend.requests.filter((r) => r.kind === "confirmation");

beforeEach(() => {
  redisData.clear();
  resend.requests = [];
  resend.accepted.clear();
  resend.failNext = { confirmation: 0, alert: 0 };
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_test";
  process.env.RESEND_API_KEY = "re_test";
  process.env.ORDER_NOTIFICATION_EMAIL = "owner@example.com";
  process.env.REDIS_URL = "redis://test";
});

test("B5: a duplicate delivery doesn't email the buyer again (Redis on)", async () => {
  assert.equal((await deliver()).status, 200);
  assert.equal((await deliver()).status, 200);
  assert.equal(confirmations().length, 1);
  assert.equal(resend.sent("confirmation"), 1);
  assert.equal(resend.sent("alert"), 1);
});

test("B5: without Redis, every try carries the same Resend key, so the buyer gets one email", async () => {
  delete process.env.REDIS_URL;
  await deliver();
  await deliver();
  const keys = confirmations().map((r) => r.key);
  assert.equal(keys.length, 2);
  assert.equal(keys[0], "mpp-confirmation-pi_test_b5");
  assert.equal(keys[1], keys[0]);
  assert.equal(resend.sent("confirmation"), 1);
});

test("B5: while the owner alert fails and Stripe retries, the buyer is emailed once", async () => {
  resend.failNext.alert = 2;
  assert.equal((await deliver()).status, 500);
  assert.equal((await deliver()).status, 500);
  assert.equal((await deliver()).status, 200);
  assert.equal(confirmations().length, 1);
  assert.equal(resend.sent("confirmation"), 1);
  assert.equal(resend.sent("alert"), 1);
});

test("a confirmation that fails is sent on Stripe's next retry", async () => {
  resend.failNext.confirmation = 1;
  resend.failNext.alert = 1;
  assert.equal((await deliver()).status, 500);
  assert.equal(resend.sent("confirmation"), 0);
  assert.equal((await deliver()).status, 200);
  assert.equal(resend.sent("confirmation"), 1);
  assert.equal(confirmations().length, 2);
});

test("a failed confirmation alone doesn't fail the webhook (as before)", async () => {
  resend.failNext.confirmation = 1;
  assert.equal((await deliver()).status, 200);
  assert.equal(resend.sent("alert"), 1);
});
