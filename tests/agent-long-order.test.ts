// An agent order of many lines, and the cheapest agent item, can both be paid.
// - Stripe caps one metadata value at 500 characters, and an order of 4 or 5 lines and up no longer
//   fits the one `items` value: it goes one line per key (app/lib/mpp-items-metadata.ts), and the
//   webhook reads every line back, so all of them reach the owner's alert and Printful.
// - Stripe takes no card payment under $0.50, so nothing the agent route sells costs less.
// Stripe, Redis and Resend are stand-ins.
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { getAgentProducts } from "@/app/lib/catalog";
import {
  MAX_AGENT_ORDER_LINES,
  METADATA_VALUE_MAX,
  agentItemsFromMetadata,
  agentItemsMetadata,
} from "@/app/lib/mpp-items-metadata";
import { isClothing } from "@/app/lib/sizes";
import type { MPPItem } from "@/app/types/mpp";

// @types/node 20 doesn't describe mock.module yet (Node 22.3+, --experimental-test-module-mocks).
const mockModule = (mock as unknown as {
  module: (specifier: string, options: { namedExports?: Record<string, unknown>; defaultExport?: unknown }) => void;
}).module.bind(mock);

// In-memory Redis with the commands kv.ts and mpp-order-store.ts use.
const redisData = new Map<string, string>();
class FakeRedis {
  async set(key: string, value: string, ...args: Array<string | number>) {
    if (args.includes("NX") && redisData.has(key)) return null;
    redisData.set(key, value);
    return "OK";
  }
  async setex(key: string, _seconds: number, value: string) {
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

// Stripe stand-in: the payment the purchase creates is kept, and the webhook's event is its body.
type Charged = { amount: number; metadata: Record<string, string>; shipping?: unknown; receipt_email?: string };
const charged: Charged[] = [];
mockModule("@/app/lib/stripe-client", {
  namedExports: {
    getStripeClient: () => ({
      webhooks: { constructEvent: (body: string) => JSON.parse(body) },
      paymentIntents: {
        // Stripe's own record of payments: none made before.
        list: async function* () {},
        search: async () => ({ data: [] }),
        create: async (params: Charged) => {
          charged.push(params);
          return { id: "pi_test_long", status: "succeeded", amount: params.amount, currency: "usd", created: 1765000000 };
        },
        retrieve: async () => paidIntent(),
      },
    }),
  },
});

// Resend stand-in: keeps each email's body by its Idempotency-Key.
const emails = new Map<string, string>();
globalThis.fetch = (async (_url: string, init: { headers: Record<string, string>; body: string }) => {
  emails.set(init.headers["Idempotency-Key"] ?? "", init.body);
  return new Response(JSON.stringify({ id: "email_test" }), { status: 200 });
}) as typeof fetch;

// Loaded after the stand-ins above are in place.
const purchase = import("@/app/api/mpp/purchase/route");
const webhook = import("@/app/api/stripe/webhook/route");

const usAddress = {
  name: "Test Buyer",
  address: { line1: "1 Test St", city: "Portland", state: "OR", postal_code: "97201", country: "US" },
};

function post(body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest("https://a-ok.ai/api/mpp/purchase", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

function credential(spt: string, challenge?: string): string {
  return `Payment ${Buffer.from(JSON.stringify({ challenge, payload: { spt } })).toString("base64url")}`;
}

/** The PaymentIntent Stripe would send the webhook for the last payment made. */
function paidIntent() {
  const last = charged[charged.length - 1];
  return {
    id: "pi_test_long",
    object: "payment_intent",
    status: "succeeded",
    amount: last.amount,
    amount_received: last.amount,
    currency: "usd",
    created: 1765000000,
    livemode: false,
    receipt_email: last.receipt_email ?? null,
    shipping: last.shipping ?? null,
    metadata: last.metadata,
  };
}

async function quietly<T>(run: () => Promise<T>): Promise<T> {
  const { log, warn, error } = console;
  console.log = () => {};
  console.warn = () => {};
  console.error = () => {};
  try {
    return await run();
  } finally {
    Object.assign(console, { log, warn, error });
  }
}

/** Order lines an agent could buy today, one per product, with the longest handles first. */
async function sellableLines(count: number): Promise<Array<MPPItem & { title: string }>> {
  const { POST } = await purchase;
  const lines: Array<MPPItem & { title: string }> = [];
  const products = getAgentProducts()
    .filter((product) => isClothing(product.productType, product.tags))
    .sort((a, b) => b.handle.length - a.handle.length);
  for (const product of products) {
    const variant = product.variants.edges.find((edge) => edge.node.availableForSale)?.node;
    if (!variant) continue;
    for (const size of ["L", "M", "XL"]) {
      const item = { handle: product.handle, variantId: variant.id, quantity: 1, size };
      const quote = await POST(post({ items: [item], shipping: usAddress, dry_run: true }));
      if (quote.status === 200) {
        // The purchase may swap in the variant of the size chosen: keep the one it charges for.
        const line = (await quote.json()).line_items[0];
        lines.push({ ...item, variantId: line.variant_id, title: product.title });
        break;
      }
    }
    if (lines.length === count) return lines;
  }
  throw new Error(`only ${lines.length} sellable lines found`);
}

function setEnv() {
  process.env.STRIPE_SECRET_KEY = "sk_test_long";
  process.env.STRIPE_NETWORK_ID = "profile_test_long";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_test";
  process.env.RESEND_API_KEY = "re_test";
  process.env.ORDER_NOTIFICATION_EMAIL = "owner@example.com";
  process.env.REDIS_URL = "redis://test";
}

test("a 5-line agent order is paid, and every line reaches the webhook's order", async () => {
  setEnv();
  const { POST } = await purchase;
  await quietly(async () => {
    const lines = await sellableLines(5);
    const items: MPPItem[] = lines.map(({ handle, variantId, quantity, size }) => ({ handle, variantId, quantity, size }));
    assert.ok(JSON.stringify(items).length > METADATA_VALUE_MAX, "this order is too long for one Stripe value");

    const challenge = await POST(post({ items, email: "buyer@example.com", shipping: usAddress }));
    assert.equal(challenge.status, 402);
    const { id } = await challenge.json();

    const paid = await POST(post({ items, email: "buyer@example.com", shipping: usAddress }, { Authorization: credential("spt_test_long", id) }));
    assert.equal(paid.status, 200, JSON.stringify(await paid.clone().json()));
    assert.equal(charged.length, 1);

    // Every value within Stripe's caps, and the lines read back whole and in order.
    const { metadata } = charged[0];
    assert.ok(Object.keys(metadata).length <= 50, "Stripe keeps at most 50 keys");
    for (const [key, value] of Object.entries(metadata)) {
      assert.ok(key.length <= 40, `key ${key} within Stripe's 40 characters`);
      assert.ok(value.length <= METADATA_VALUE_MAX, `${key} is ${value.length} characters`);
    }
    assert.equal(metadata.itemCount, "5");
    assert.deepEqual(agentItemsFromMetadata(metadata), items);

    // The paid event: the owner's alert names all five, as for a card checkout.
    const { POST: deliver } = await webhook;
    const answer = await deliver(
      new NextRequest("https://a-ok.ai/api/stripe/webhook", {
        method: "POST",
        headers: { "stripe-signature": "t=1,v1=test" },
        body: JSON.stringify({ id: "evt_test_long", type: "payment_intent.succeeded", data: { object: paidIntent() } }),
      })
    );
    assert.equal(answer.status, 200);
    const alert = emails.get("order-alert-pi_test_long");
    assert.ok(alert, "the owner is told of the order");
    for (const line of lines) {
      assert.ok(alert.includes(line.title), `the alert names ${line.title}`);
    }
    const confirmation = emails.get("mpp-confirmation-pi_test_long");
    assert.ok(confirmation, "the buyer is emailed");
  });
});

test("a short list keeps its one `items` value, as before; a long one goes a line per key", () => {
  const short = [{ handle: "a-ok-sovereign-tee", variantId: "gid://a-ok/ProductVariant/1", quantity: 1, size: "M" }];
  assert.deepEqual(agentItemsMetadata(short), { items: JSON.stringify(short) });
  assert.deepEqual(agentItemsFromMetadata({ items: JSON.stringify(short) }), short);

  const long = Array.from({ length: MAX_AGENT_ORDER_LINES }, (_, i) => ({
    handle: "h".repeat(100),
    variantId: `gid://a-ok/ProductVariant/${"9".repeat(70)}${i}`.slice(0, 100),
    quantity: 20,
    size: "2XL",
  }));
  const metadata = agentItemsMetadata(long);
  assert.equal(metadata.items, "");
  assert.ok(Object.keys(metadata).length + 5 <= 50, "with the order's 5 other keys, within Stripe's 50");
  assert.ok(Object.values(metadata).every((value) => value.length <= METADATA_VALUE_MAX));
  assert.deepEqual(agentItemsFromMetadata(metadata), long);

  // Nothing saved, or a payment that isn't an agent order's: no items.
  assert.deepEqual(agentItemsFromMetadata(undefined), []);
  assert.deepEqual(agentItemsFromMetadata({ items: "" }), []);
  assert.deepEqual(agentItemsFromMetadata({ items: "{not json" }), []);
});

test("too many lines, or an id longer than any of ours, is refused before a payment request", async () => {
  setEnv();
  const { POST } = await purchase;
  const before = charged.length;
  await quietly(async () => {
    const [line] = await sellableLines(1);
    const item = { handle: line.handle, variantId: line.variantId, quantity: 1, size: line.size };

    const many = await POST(post({ items: Array(MAX_AGENT_ORDER_LINES + 1).fill(item), shipping: usAddress }));
    assert.equal(many.status, 400);
    assert.match((await many.json()).error, /at most 40 lines\. Nothing was charged\./);

    const padded = await POST(
      post({ items: [{ ...item, variantId: `gid://${"x".repeat(100)}/${line.variantId}` }], shipping: usAddress }, { Authorization: credential("spt_test_pad") })
    );
    assert.equal(padded.status, 400);
    assert.match((await padded.json()).error, /at most 100 characters/);
  });
  assert.equal(charged.length, before, "nothing was charged");
});

test("nothing the agent route sells costs less than Stripe's $0.50 card minimum", () => {
  const tooCheap = getAgentProducts().flatMap((product) =>
    product.variants.edges
      .filter((edge) => edge.node.availableForSale && Math.round(parseFloat(edge.node.price.amount) * 100) < 50)
      .map((edge) => `${product.handle} ${edge.node.title} at $${edge.node.price.amount}`)
  );
  assert.deepEqual(tooCheap, []);
});

test("the machine-payable sticker alone is a payable order of $0.50 with no shipping", async () => {
  setEnv();
  const { POST } = await purchase;
  const sticker = getAgentProducts().find((product) => product.handle === "a-ok-machine-payable-sticker");
  assert.ok(sticker, "the sticker is on sale to agents");
  await quietly(async () => {
    const challenge = await POST(post({ items: [{ handle: sticker.handle, variantId: sticker.variants.edges[0].node.id, quantity: 1 }], email: "buyer@example.com" }));
    assert.equal(challenge.status, 402);
    assert.equal((await challenge.json()).amount, 50);
  });
});
