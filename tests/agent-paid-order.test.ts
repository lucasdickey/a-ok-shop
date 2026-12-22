// An agent order that was paid is answered with that order, however late the agent asks again
// (app/api/mpp/purchase/route.ts), from the order store or from Stripe's own record of payments;
// and the order store has a time limit (app/lib/mpp-order-store.ts).
// Stripe is a stand-in, and the order store's Redis a local server that never answers.
import { after, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Socket } from "node:net";
import type { AddressInfo } from "node:net";
import { NextRequest } from "next/server";
import Redis from "ioredis";
import { findCatalogVariant, getProductByHandle } from "@/app/lib/catalog";

// @types/node 20 doesn't describe mock.module yet (Node 22.3+, --experimental-test-module-mocks).
const mockModule = (mock as unknown as {
  module: (specifier: string, options: { namedExports?: Record<string, unknown>; defaultExport?: unknown }) => void;
}).module.bind(mock);

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * Stripe, as its documentation describes it: a repeat key is remembered for 24 hours, the list of
 * payments is always current, and the search shows a payment a minute after it was made.
 */
type Payment = { id: string; status: string; amount: number; currency: string; created: number; metadata: Record<string, string> };
type Listed = { created?: { gte?: number } };
const payments: Payment[] = [];
const keys = new Map<string, { params: string; at: number; payment: Payment }>();
let recordAnswers = true;
let loseNextAnswer = false;

const typed = (message: string, type: string) => Object.assign(new Error(message), { type });
const stripe = {
  paymentIntents: {
    create: async (
      params: { amount: number; metadata: Record<string, string>; shared_payment_granted_token: string },
      { idempotencyKey }: { idempotencyKey: string }
    ) => {
      const sent = JSON.stringify(params);
      const seen = keys.get(idempotencyKey);
      if (seen && Date.now() - seen.at < DAY) {
        if (seen.params !== sent) throw typed("Other parameters", "StripeIdempotencyError");
        return seen.payment;
      }
      if (params.shared_payment_granted_token.startsWith("spt_declined")) throw typed("Your card was declined", "StripeCardError");
      const payment = {
        id: `pi_${payments.length + 1}`,
        status: "succeeded",
        amount: params.amount,
        currency: "usd",
        created: Math.floor(Date.now() / 1000),
        metadata: params.metadata,
      };
      payments.push(payment);
      keys.set(idempotencyKey, { params: sent, at: Date.now(), payment });
      if (loseNextAnswer) {
        loseNextAnswer = false;
        throw typed("An error occurred with our connection to Stripe.", "StripeConnectionError");
      }
      return payment;
    },
    list: async function* ({ created }: Listed) {
      if (!recordAnswers) throw typed("Request aborted due to timeout being reached", "StripeConnectionError");
      yield* payments.filter((payment) => payment.created >= (created?.gte ?? 0));
    },
    search: async ({ query }: { query: string }) => {
      if (!recordAnswers) throw typed("Request aborted due to timeout being reached", "StripeConnectionError");
      const orderId = /metadata\[["']orderId["']\]:["'](\w+)["']/.exec(query)?.[1];
      const searchable = Date.now() / 1000 - 60;
      return { data: payments.filter((payment) => payment.metadata.orderId === orderId && payment.created <= searchable) };
    },
  },
};
mockModule("@/app/lib/stripe-client", { namedExports: { getStripeClient: () => stripe } });

// The real Redis client, kept so the tests can close it.
const clients: Redis[] = [];
mockModule("ioredis", {
  defaultExport: class extends Redis {
    constructor(...args: ConstructorParameters<typeof Redis>) {
      super(...args);
      this.on("error", () => {});
      clients.push(this);
    }
  },
});
const sockets: Socket[] = [];
const silent = createServer((socket) => void sockets.push(socket.on("error", () => {}))).listen(0, "127.0.0.1");

const route = import("@/app/api/mpp/purchase/route");
const orderStore = import("@/app/lib/mpp-order-store");

const { log, warn, error } = console;
beforeEach(() => {
  console.log = console.warn = console.error = () => {};
  payments.length = 0;
  keys.clear();
  recordAnswers = true;
  loseNextAnswer = false;
  delete process.env.REDIS_URL;
  process.env.STRIPE_SECRET_KEY = "sk_test_paid_order";
  process.env.STRIPE_NETWORK_ID = "profile_test_paid_order";
});
after(() => {
  Object.assign(console, { log, warn, error });
  clients.forEach((client) => client.disconnect());
  sockets.forEach((socket) => socket.destroy());
  silent.close();
});

const teeVariants = getProductByHandle("a-ok-sovereign-tee")!.variants.edges.map((edge) => findCatalogVariant(edge.node.id)!.variant);
const order = {
  items: [{ handle: "a-ok-sovereign-tee", variantId: teeVariants[0].id, quantity: 1, size: "M" }],
  email: "buyer@example.com",
  shipping: { name: "Test Buyer", address: { line1: "1 Test St", city: "Portland", state: "OR", postal_code: "97201", country: "US" } },
};

async function send(credential?: { challenge?: unknown; spt: string }) {
  const authorization =
    credential && `Payment ${Buffer.from(JSON.stringify({ challenge: credential.challenge, payload: { spt: credential.spt } })).toString("base64url")}`;
  return (await route).POST(
    new NextRequest("https://a-ok.ai/api/mpp/purchase", {
      method: "POST",
      headers: { "content-type": "application/json", ...(authorization ? { authorization } : {}) },
      body: JSON.stringify(order),
    })
  );
}

/** The payment request of a 402, whole, as the protocol has the agent echo it. */
async function paymentRequest(): Promise<Record<string, string>> {
  const response = await send();
  assert.equal(response.status, 402);
  return Object.fromEntries(Array.from(response.headers.get("WWW-Authenticate")!.matchAll(/(\w+)="([^"]*)"/g), (m) => [m[1], m[2]]));
}

async function assertSameOrder(response: Response, paymentId = "pi_1") {
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.paymentId, paymentId);
  assert.equal(body.repeat, true);
  assert.match(body.message, /^Already paid/);
  assert.equal(payments.length, 1, "one payment in all");
}

/** Moves the clock the route and the stand-ins read; timers keep running. */
function clockAt(t: { mock: typeof mock }) {
  const start = Date.now();
  let passed = 0;
  t.mock.method(Date, "now", () => start + passed);
  return (ms: number) => void (passed = ms);
}

for (const [when, ms] of [["31 minutes", 31 * MINUTE], ["two days", 2 * DAY], ["40 days", 40 * DAY]] as const) {
  test(`a paid order asked for again after ${when} is answered with the order`, async (t) => {
    const later = clockAt(t);
    const challenge = await paymentRequest();
    assert.equal((await send({ challenge, spt: "spt_a" })).status, 200);
    later(ms);
    await assertSameOrder(await send({ challenge, spt: "spt_a" }));
    await assertSameOrder(await send({ challenge, spt: "spt_b" }));
  });

  test(`the same with only the payment request's id, or none, after ${when}`, async (t) => {
    for (const challenge of ["request_1", undefined]) {
      payments.length = 0;
      const later = clockAt(t);
      assert.equal((await send({ challenge, spt: "spt_a" })).status, 200);
      later(ms);
      await assertSameOrder(await send({ challenge, spt: "spt_b" }));
      t.mock.restoreAll();
    }
  });
}

test("an order paid in the last seconds of its payment request is found right after it expires", async (t) => {
  const later = clockAt(t);
  const challenge = await paymentRequest();
  later(30 * MINUTE - 5000);
  assert.equal((await send({ challenge, spt: "spt_a" })).status, 200);
  later(30 * MINUTE + 5000);
  await assertSameOrder(await send({ challenge, spt: "spt_a" }));
});

test("a paid order is found by the total it was paid at, whatever the price is now", async (t) => {
  const later = clockAt(t);
  const challenge = await paymentRequest();
  assert.equal((await send({ challenge, spt: "spt_a" })).status, 200);
  const prices = teeVariants.map((variant) => variant.price.amount);
  t.after(() => teeVariants.forEach((variant, i) => (variant.price.amount = prices[i])));
  teeVariants.forEach((variant) => (variant.price.amount = String(parseFloat(variant.price.amount) + 3)));
  for (const ms of [5 * MINUTE, 2 * HOUR]) {
    later(ms);
    await assertSameOrder(await send({ challenge, spt: "spt_a" }));
  }
});

test("a paid order asked for again with a new token, still in time, is answered with the order", async () => {
  const challenge = await paymentRequest();
  assert.equal((await send({ challenge, spt: "spt_a" })).status, 200);
  await assertSameOrder(await send({ challenge, spt: "spt_b" }));
});

test("an expired payment request that was never paid, or was declined, still gets a new one", async (t) => {
  const later = clockAt(t);
  const challenge = await paymentRequest();
  assert.equal((await send({ challenge, spt: "spt_declined" })).status, 401);
  later(31 * MINUTE);
  const response = await send({ challenge, spt: "spt_a" });
  assert.equal(response.status, 402);
  assert.match((await response.json()).type, /payment-expired/);
  assert.equal(payments.length, 0);
});

test("while Stripe's record can't be read, the answer is to wait: no charge and no new payment request", async (t) => {
  const later = clockAt(t);
  const challenge = await paymentRequest();
  recordAnswers = false;
  later(31 * MINUTE);
  for (const sent of [challenge, "request_1", undefined]) {
    const response = await send({ challenge: sent, spt: "spt_a" });
    assert.equal(response.status, 503);
    assert.ok(response.headers.get("Retry-After"));
    assert.equal(response.headers.get("WWW-Authenticate"), null);
    assert.match((await response.json()).error, /Don't pay again.*same request/);
  }
  assert.equal(payments.length, 0);
});

test("a payment whose answer from Stripe is lost is not called failed, and the next try gets the order", async () => {
  const challenge = await paymentRequest();
  loseNextAnswer = true;
  const first = await send({ challenge, spt: "spt_a" });
  assert.equal(first.status, 503);
  const body = await first.json();
  assert.match(body.error, /Don't pay again.*same request/);
  assert.doesNotMatch(body.error, /new payment request/);
  const next = await send({ challenge, spt: "spt_a" });
  assert.equal(next.status, 200);
  assert.equal((await next.json()).paymentId, "pi_1");
  assert.equal(payments.length, 1);
});

test("an order store that never answers holds up neither the lookup, the save nor the paid order's answer", { timeout: 20_000 }, async () => {
  process.env.REDIS_URL = `redis://127.0.0.1:${(silent.address() as AddressInfo).port}`;
  const challenge = await paymentRequest();
  const started = performance.now();
  const paid = await send({ challenge, spt: "spt_a" });
  assert.equal(paid.status, 200);
  assert.equal((await paid.json()).paymentId, "pi_1");
  await assertSameOrder(await send({ challenge, spt: "spt_b" }));
  const { getOrder, saveOrder } = await orderStore;
  assert.equal(await getOrder("mpp_1"), null);
  await assert.rejects(saveOrder({ orderId: "mpp_1" } as Parameters<typeof saveOrder>[0]));
  assert.ok(performance.now() - started < 10_000, "each step within its limit");
});
