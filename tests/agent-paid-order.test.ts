// An agent order that was paid is answered with that order, however late the agent asks again
// (app/api/mpp/purchase/route.ts), from the order store or from Stripe's own record of payments;
// and the order store has a time limit (app/lib/mpp-order-store.ts).
// Stripe is a stand-in, and the order store's Redis a local server that never answers.
import { after, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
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
const keys = new Map<string, { params: string; at: number; payment: Payment; error?: Error }>();
let recordAnswers = true;
let searchAnswers = true;
let loseNextAnswer = false;
let failNextAnswer = false;
let chargeLimits: { timeout?: number; maxNetworkRetries?: number } = {};

const typed = (message: string, type: string) => Object.assign(new Error(message), { type });
const stripe = {
  paymentIntents: {
    create: async (
      params: { amount: number; metadata: Record<string, string>; shared_payment_granted_token: string },
      { idempotencyKey, ...limits }: { idempotencyKey: string; timeout?: number; maxNetworkRetries?: number }
    ) => {
      chargeLimits = limits;
      const sent = JSON.stringify(params);
      const seen = keys.get(idempotencyKey);
      if (seen && Date.now() - seen.at < DAY) {
        if (seen.params !== sent) throw typed("Other parameters", "StripeIdempotencyError");
        if (seen.error) throw seen.error;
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
      if (failNextAnswer) {
        // Stripe gives a repeat its first answer again, an error of its own included.
        failNextAnswer = false;
        throw (keys.get(idempotencyKey)!.error = typed("Something went wrong on Stripe's end", "StripeAPIError"));
      }
      if (loseNextAnswer) {
        loseNextAnswer = false;
        throw typed("An error occurred with our connection to Stripe.", "StripeConnectionError");
      }
      return payment;
    },
    list: async function* ({ created }: Listed) {
      if (!recordAnswers) throw typed("Request aborted due to timeout being reached", "StripeConnectionError");
      yield* payments.filter((payment) => payment.created >= (created?.gte ?? 0)).reverse();
    },
    search: async ({ query }: { query: string }) => {
      if (!recordAnswers) throw typed("Request aborted due to timeout being reached", "StripeConnectionError");
      if (!searchAnswers) throw typed("This key may not search payments", "StripePermissionError");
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
  recordAnswers = searchAnswers = true;
  loseNextAnswer = failNextAnswer = false;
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

const teeVariants = getProductByHandle("a-ok-world-model-tee")!.variants.edges.map((edge) => findCatalogVariant(edge.node.id)!.variant);
const order = {
  items: [{ handle: "a-ok-world-model-tee", variantId: teeVariants[0].id, quantity: 1, size: "M" }],
  email: "buyer@example.com",
  shipping: { name: "Test Buyer", address: { line1: "1 Test St", city: "Portland", state: "OR", postal_code: "97201", country: "US" } },
};

async function send(credential?: { challenge?: unknown; spt: string }, sent: object = order) {
  const authorization =
    credential && `Payment ${Buffer.from(JSON.stringify({ challenge: credential.challenge, payload: { spt: credential.spt } })).toString("base64url")}`;
  return (await route).POST(
    new NextRequest("https://a-ok.ai/api/mpp/purchase", {
      method: "POST",
      headers: { "content-type": "application/json", ...(authorization ? { authorization } : {}) },
      body: JSON.stringify(sent),
    })
  );
}

/** The payment request of a 402, whole, as the protocol has the agent echo it. */
async function paymentRequest(sent?: object): Promise<Record<string, string>> {
  const response = await send(undefined, sent);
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

/** Raises the tee's price for the rest of the test. */
function raisePrice(t: { after: (fn: () => void) => void }) {
  const prices = teeVariants.map((variant) => variant.price.amount);
  t.after(() => teeVariants.forEach((variant, i) => (variant.price.amount = prices[i])));
  teeVariants.forEach((variant) => (variant.price.amount = String(parseFloat(variant.price.amount) + 3)));
}

/**
 * The two ways to send a payment request back, other than whole: its id alone, or nothing. This id
 * doesn't say when it was issued, like the first ones the shop issued.
 */
const ID_ONLY = "request_1";
const NO_ID = undefined;

for (const [when, ms] of [["31 minutes", 31 * MINUTE], ["two days", 2 * DAY], ["40 days", 40 * DAY]] as const) {
  test(`a paid order asked for again after ${when} is answered with the order`, async (t) => {
    const later = clockAt(t);
    const challenge = await paymentRequest();
    assert.equal((await send({ challenge, spt: "spt_a" })).status, 200);
    later(ms);
    await assertSameOrder(await send({ challenge, spt: "spt_a" }));
    await assertSameOrder(await send({ challenge, spt: "spt_b" }));
  });

  test(`the same with only the payment request's id${ms > 30 * DAY ? "" : ", or none,"} after ${when}`, async (t) => {
    for (const challenge of ms > 30 * DAY ? [ID_ONLY] : [ID_ONLY, NO_ID]) {
      payments.length = 0;
      const later = clockAt(t);
      assert.equal((await send({ challenge, spt: "spt_a" })).status, 200);
      later(ms);
      await assertSameOrder(await send({ challenge, spt: "spt_b" }));
      t.mock.restoreAll();
    }
  });
}

test("without a payment request id, the same order is a repeat for 30 days and a new order after that", async (t) => {
  const later = clockAt(t);
  assert.equal((await send({ challenge: NO_ID, spt: "spt_a" })).status, 200);
  for (const search of [true, false]) {
    searchAnswers = search;
    later(30 * DAY - HOUR);
    await assertSameOrder(await send({ challenge: NO_ID, spt: "spt_b" }));
  }
  searchAnswers = true;
  later(30 * DAY + HOUR);
  const reorder = await (await send({ challenge: NO_ID, spt: "spt_c" })).json();
  assert.equal(reorder.paymentId, "pi_2");
  assert.equal(reorder.repeat, undefined);
  // A repeat of the second order gets the second, not the first.
  for (const search of [true, false]) {
    searchAnswers = search;
    later(33 * DAY);
    const repeat = await (await send({ challenge: NO_ID, spt: "spt_d" })).json();
    assert.equal(repeat.paymentId, "pi_2");
    assert.equal(repeat.repeat, true);
  }
  assert.equal(payments.length, 2);
});

test("while Stripe's search gives no answer, a first purchase goes through as usual", async (t) => {
  const later = clockAt(t);
  const challenge = await paymentRequest();
  searchAnswers = false;
  for (const sent of [challenge, ID_ONLY, NO_ID]) {
    const before = payments.length;
    const response = await send({ challenge: sent, spt: `spt_${before}` });
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    assert.equal(body.paymentId, `pi_${before + 1}`);
    assert.equal(body.repeat, undefined);
  }
  payments.length = 0;
  keys.clear();
  later(31 * MINUTE);
  const late = await send({ challenge, spt: "spt_late" });
  assert.equal(late.status, 402, "an expired payment request that was never paid gets a new one");
  assert.ok(late.headers.get("WWW-Authenticate"));
  assert.equal(payments.length, 0);
});

test("while Stripe's search gives no answer, a repeat still gets the paid order", async (t) => {
  for (const [way, ages] of [["whole", [5 * MINUTE, 31 * MINUTE, 3 * DAY, 40 * DAY]], ["id", [5 * MINUTE, 3 * DAY, 29 * DAY]], ["none", [5 * MINUTE, 3 * DAY, 29 * DAY]]] as const) {
    for (const age of ages) {
      payments.length = 0;
      keys.clear();
      searchAnswers = true;
      const later = clockAt(t);
      const challenge = way === "whole" ? await paymentRequest() : way === "id" ? ID_ONLY : NO_ID;
      assert.equal((await send({ challenge, spt: "spt_a" })).status, 200);
      later(age);
      searchAnswers = false;
      await assertSameOrder(await send({ challenge, spt: "spt_b" }));
      t.mock.restoreAll();
    }
  }
});

test("an order found in Stripe's list doesn't wait for the search", { timeout: 5000 }, async (t) => {
  assert.equal((await send({ challenge: ID_ONLY, spt: "spt_a" })).status, 200);
  t.mock.method(stripe.paymentIntents, "search", () => new Promise(() => {}));
  await assertSameOrder(await send({ challenge: ID_ONLY, spt: "spt_b" }));
});

test("a list of payments too long to read in time counts as no answer", async (t) => {
  searchAnswers = false;
  let read = 0;
  t.mock.method(stripe.paymentIntents, "list", async function* ({ created }: Listed) {
    // Nothing in the last two hours; then a month of payments, each a second further on.
    if (created!.gte! > Date.now() / 1000 - DAY / 1000) return;
    t.mock.method(performance, "now", () => read * 1000);
    for (; read < 1000; read++) yield { id: "pi_other", status: "succeeded", created: 0, metadata: {} };
  });
  const response = await send({ challenge: ID_ONLY, spt: "spt_a" });
  assert.equal(response.status, 503);
  assert.ok(read < 20, `stopped after ${read} payments`);
  assert.equal(payments.length, 0);
});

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
  raisePrice(t);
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
  for (const sent of [challenge, ID_ONLY, NO_ID]) {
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

test("two buyers of the same thing in the same second each get their own payment request and order", async (t) => {
  clockAt(t);
  const variant = getProductByHandle("a-ok-machine-payable-sticker")!.variants.edges[0].node;
  const sticker = { items: [{ handle: "a-ok-machine-payable-sticker", variantId: variant.id, quantity: 1 }] };
  for (const echo of [(whole: Record<string, string>): unknown => whole, ({ id }: Record<string, string>): unknown => ({ id })]) {
    payments.length = 0;
    const [first, second] = [await paymentRequest(sticker), await paymentRequest(sticker)];
    assert.notEqual(first.id, second.id);
    assert.deepEqual({ ...first, id: "" }, { ...second, id: "" }, "nothing but the id differs, as wallets expect");
    for (const [i, challenge] of Array.from([first, second].entries())) {
      const body = await (await send({ challenge: echo(challenge), spt: `spt_${i}` }, sticker)).json();
      assert.equal(body.paymentId, `pi_${i + 1}`);
      assert.equal(body.repeat, undefined);
    }
  }
});

test("a payment request in the first form, its id only a signature, still pays, once", async (t) => {
  const later = clockAt(t);
  const { realm, method, intent, request, expires } = await paymentRequest();
  const key = createHmac("sha256", process.env.STRIPE_SECRET_KEY!).update("mpp-challenge-signing").digest();
  const id = createHmac("sha256", key).update([realm, method, intent, request, expires, "", ""].join("|")).digest("base64url");
  const challenge = { id, realm, method, intent, request, expires };
  assert.equal((await send({ challenge, spt: "spt_a" })).status, 200);
  raisePrice(t);
  for (const ms of [5 * MINUTE, 31 * MINUTE, 2 * DAY]) {
    later(ms);
    await assertSameOrder(await send({ challenge, spt: "spt_b" }));
  }
});

test("while Stripe's record can't be read, an id issued within the day still pays, once", async (t) => {
  for (const hours of [0, 1, 22]) {
    payments.length = 0;
    keys.clear();
    recordAnswers = true;
    const later = clockAt(t);
    const { id } = await paymentRequest();
    recordAnswers = false;
    later(hours * HOUR);
    const paid = await send({ challenge: { id }, spt: "spt_a" });
    assert.equal(paid.status, 200);
    // The same try again gets the same payment. One with a new token waits until the record can be read.
    assert.equal((await (await send({ challenge: { id }, spt: "spt_a" })).json()).paymentId, "pi_1");
    assert.equal((await send({ challenge: { id }, spt: "spt_b" })).status, 503);
    // Once Stripe may have forgotten the first try, its record decides again.
    later(hours * HOUR + 25 * HOUR);
    assert.equal((await send({ challenge: { id }, spt: "spt_a" })).status, 503);
    recordAnswers = true;
    await assertSameOrder(await send({ challenge: { id }, spt: "spt_a" }));
    t.mock.restoreAll();
  }
});

test("a paid order asked for with only its payment request's id is found after a price change", async (t) => {
  const later = clockAt(t);
  const { id } = await paymentRequest();
  assert.equal((await send({ challenge: { id }, spt: "spt_a" })).status, 200);
  const paidCents = payments[0].amount;
  raisePrice(t);
  for (const ms of [0, 5 * MINUTE, 2 * HOUR, 2 * DAY, 40 * DAY]) {
    later(ms);
    for (const search of [true, false]) {
      searchAnswers = search;
      for (const spt of ["spt_a", "spt_b"]) {
        const response = await send({ challenge: { id }, spt });
        assert.equal((await response.clone().json()).amount, paidCents / 100, "the total that was paid");
        await assertSameOrder(response);
      }
    }
  }
  // While the record can't be read, the answer is to wait.
  recordAnswers = false;
  for (const ms of [5 * MINUTE, 2 * DAY]) {
    later(ms);
    assert.equal((await send({ challenge: { id }, spt: "spt_a" })).status, 503);
  }
  assert.equal(payments.length, 1);
  // A payment request that was never paid is paid at today's total.
  recordAnswers = searchAnswers = true;
  const unpaid = await paymentRequest();
  raisePrice(t);
  assert.equal((await send({ challenge: { id: unpaid.id }, spt: "spt_c" })).status, 200);
  assert.equal(payments[1].amount, paidCents + 600);
});

test("a payment that Stripe made but answered with an error is found by its payment request's id", async (t) => {
  const later = clockAt(t);
  const { id } = await paymentRequest();
  failNextAnswer = true;
  assert.equal((await send({ challenge: { id }, spt: "spt_a" })).status, 503);
  for (const ms of [MINUTE, 5 * HOUR]) {
    later(ms);
    await assertSameOrder(await send({ challenge: { id }, spt: "spt_a" }));
  }
});

test("without the search, a repeat with an id that claims a later or a much earlier time is still found", async (t) => {
  for (const days of [10, -400]) {
    payments.length = 0;
    keys.clear();
    const later = clockAt(t);
    const id = `${Math.floor((Date.now() + days * DAY) / 1000)}.${"a".repeat(12)}.${"b".repeat(43)}`;
    searchAnswers = false;
    assert.equal((await send({ challenge: { id }, spt: "spt_a" })).status, 200);
    later(2 * DAY);
    await assertSameOrder(await send({ challenge: { id }, spt: "spt_a" }));
    t.mock.restoreAll();
  }
});

test("the charge's time limits leave room within the route's own", async () => {
  assert.equal((await send({ challenge: ID_ONLY, spt: "spt_a" })).status, 200);
  const { maxDuration } = await route;
  // Three tries, up to 5 seconds apart, or 80 seconds and a last try; the record takes about 30 at most, twice.
  const charge = Math.max((chargeLimits.timeout! / 1000 + 5) * (chargeLimits.maxNetworkRetries! + 1), 80 + 1 + chargeLimits.timeout! / 1000);
  assert.ok(charge + 2 * 30 + 3 < maxDuration, `${charge} s for the charge, ${maxDuration} s in all`);
});

test("a charge that Stripe is still working on is waited for, up to 80 seconds; another request's is not", async (t) => {
  const inUse = () => Object.assign(typed("Key in use", "StripeInvalidRequestError"), { statusCode: 409, code: "idempotency_key_in_use" });
  const real = stripe.paymentIntents.create;
  // performance.now() is what the wait is measured with; each try here takes `took` seconds.
  const run = async (took: number[], answersAt: number) => {
    let passed = 0;
    let tries = 0;
    t.mock.method(performance, "now", () => passed * 1000);
    t.mock.method(globalThis, "setTimeout", (fn: () => void) => void queueMicrotask(fn));
    t.mock.method(stripe.paymentIntents, "create", async (...args: Parameters<typeof real>) => {
      passed += took[Math.min(tries++, took.length - 1)];
      if (passed < answersAt) throw inUse();
      return real(...args);
    });
    const response = await send({ challenge: await paymentRequest(), spt: "spt_a" });
    t.mock.restoreAll();
    return { status: response.status, tries, passed };
  };
  assert.equal((await run([32, 2], 45)).status, 200, "answered after 45 seconds");
  assert.equal(payments.length, 1);
  const never = await run([32, 2], Infinity);
  assert.equal(never.status, 409);
  assert.ok(never.passed > 80 && never.passed < 85, `gave up after ${never.passed} s`);
  assert.deepEqual(await run([1], Infinity), { status: 409, tries: 1, passed: 1 }, "another request is charging: answered at once");
  assert.equal(payments.length, 1);
});

test("Stripe's reason for refusing a charge is logged with the shared masking", async (t) => {
  const shipping = { name: "Ada Buyer", address: { ...order.shipping.address, line1: "742 Evergreen Terrace" } };
  const said = `Invalid string: ${shipping.name}, ${shipping.address.line1}, ${shipping.address.city}, ${order.email}`;
  const sent = { ...order, shipping };
  for (const [type, status] of [["StripeInvalidRequestError", 401], ["StripeAPIError", 503]] as const) {
    const logs: string[] = [];
    console.log = console.warn = console.error = (...args: unknown[]) => void logs.push(args.join(" "));
    t.mock.method(stripe.paymentIntents, "create", async () => {
      throw typed(said, type);
    });
    assert.equal((await send({ challenge: await paymentRequest(sent), spt: "spt_a" }, sent)).status, status);
    t.mock.restoreAll();
    assert.equal(logs.filter((line) => line.includes("Invalid string: [name], [address], [address], [email]")).length, 2, logs.join("\n"));
    // The order's id and the payment request's are random, and either can hold "742" by chance.
    const randomIds = /\bmpp_[0-9a-f]{32}\b|(?<=challenge created: )\d+\.[\w-]{12}\.[\w-]{43}(?= )/g;
    for (const line of logs) assert.doesNotMatch(line.replace(randomIds, "[id]"), /Ada|Buyer|742|Evergreen|Portland|buyer@/);
  }
});
