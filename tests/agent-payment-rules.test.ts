// The agent purchase route against the Machine Payments Protocol's rules (paymentauth.org drafts),
// and its OpenAPI description for discovery registers (MPPScan):
// - the 402: a signed, expiring payment request, Cache-Control: no-store, an RFC 9457 body;
// - a payment request echoed whole is checked: ours, unaltered, unexpired, for this order;
// - the receipt: base64url JSON with method, reference, status and timestamp;
// - an empty POST, as a register's probe sends, gets a 402 (a sample request for one sticker), and
//   so does an unpaid order naming no product of ours, which pays for nothing when sent back;
// - the payment request names its recipient, the shop's Stripe network profile;
// - /openapi.json describes the route, with a highest price no order passes.
// Stripe is a stand-in: no payment is made.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { readFileSync } from "node:fs";
import { getAgentProducts, getProductByHandle } from "@/app/lib/catalog";
import { FLAT_SHIPPING_CENTS, FREE_SHIPPING_THRESHOLD_CENTS, shipsNothing } from "@/app/lib/shipping";
import { buildProductJsonLd, productJsonLdOffers } from "@/app/lib/agent-docs";
import { productQuestions } from "@/app/lib/product-questions";
import { getStripeClient } from "@/app/lib/stripe-client";
import { canonicalJson, issueChallenge, verifyChallenge } from "@/app/lib/mpp-challenge";
import { POST } from "@/app/api/mpp/purchase/route";
import { GET as openapi } from "@/app/openapi.json/route";
import { GET as mppProducts } from "@/app/api/mpp/products/route";

process.env.STRIPE_SECRET_KEY = "sk_test_payment_rules";
process.env.STRIPE_NETWORK_ID = "profile_test_rules";
delete process.env.REDIS_URL;

const charged: Array<{ amount: number; key?: string }> = [];
const stripe = getStripeClient();
assert.ok(stripe);
Object.assign(stripe.paymentIntents, {
  // Stripe's own record of payments: none made before.
  list: async function* () {},
  search: async () => ({ data: [] }),
  create: async (params: { amount: number }, options?: { idempotencyKey?: string }) => {
    charged.push({ ...params, key: options?.idempotencyKey });
    return { id: "pi_test_rules", status: "succeeded", amount: params.amount, currency: "usd", created: 1765000000 };
  },
});

beforeEach(() => {
  charged.length = 0;
});

const sticker = getProductByHandle("a-ok-machine-payable-sticker")!.variants.edges[0].node;
const tee = getProductByHandle("a-ok-sovereign-tee")!;
const teeItem = { handle: "a-ok-sovereign-tee", variantId: tee.variants.edges[0].node.id, quantity: 1, size: "M" };
const address = { name: "Test Buyer", address: { line1: "1 Test St", city: "Portland", state: "OR", postal_code: "97201", country: "US" } };
const stickerOrder = { items: [{ handle: "a-ok-machine-payable-sticker", variantId: sticker.id, quantity: 1 }], email: "buyer@example.com" };
const teeOrder = { items: [teeItem], email: "buyer@example.com", shipping: address };

function post(body: unknown, authorization?: string) {
  return new NextRequest("https://a-ok.ai/api/mpp/purchase", {
    method: "POST",
    headers: { "content-type": "application/json", ...(authorization ? { authorization } : {}) },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
}

/** The auth-params of a WWW-Authenticate: Payment header. */
function challengeOf(response: Response): Record<string, string> {
  const header = response.headers.get("WWW-Authenticate") ?? "";
  assert.match(header, /^Payment /);
  return Object.fromEntries(Array.from(header.matchAll(/(\w+)="([^"]*)"/g), (m) => [m[1], m[2]]));
}

function credential(challenge: unknown, spt = "spt_test_rules") {
  return `Payment ${Buffer.from(JSON.stringify({ challenge, payload: { spt } })).toString("base64url")}`;
}

async function quietly<T>(run: () => Promise<T>): Promise<T> {
  const { log, warn, error } = console;
  console.log = console.warn = console.error = () => {};
  try {
    return await run();
  } finally {
    Object.assign(console, { log, warn, error });
  }
}

test("the 402 carries a signed, expiring payment request, no-store, and a problem body", async () => {
  const response = await quietly(() => POST(post(stickerOrder)));
  assert.equal(response.status, 402);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.match(response.headers.get("Content-Type") ?? "", /^application\/problem\+json/);

  const challenge = challengeOf(response);
  assert.equal(challenge.realm, "a-ok.ai");
  assert.equal(challenge.method, "stripe");
  assert.equal(challenge.intent, "charge");
  assert.match(challenge.expires, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/, "RFC 3339");
  const minutes = (Date.parse(challenge.expires) - Date.now()) / 60000;
  assert.ok(minutes > 29 && minutes <= 30, `expires in about 30 minutes, not ${minutes}`);
  assert.ok(verifyChallenge(challenge).ok, "the id is bound to the other parameters");

  // The request is canonical JSON (JCS), base64url without padding, with the charge fields.
  const raw = Buffer.from(challenge.request, "base64url").toString("utf8");
  assert.doesNotMatch(challenge.request, /[=+/]/);
  const request = JSON.parse(raw);
  assert.equal(raw, canonicalJson(request));
  assert.equal(request.amount, "50");
  assert.equal(request.currency, "usd");
  assert.deepEqual(request.methodDetails, { networkId: "profile_test_rules", paymentMethodTypes: ["card"] });
  assert.equal(request.recipient, "profile_test_rules", "the payee: the Stripe network profile, as link-cli reads it");

  const body = await response.json();
  assert.equal(body.type, "https://paymentauth.org/problems/payment-required");
  assert.equal(body.status, 402);
  assert.equal(body.id, challenge.id, "the body still carries the payment request for older clients");
  assert.equal(body.request, challenge.request);
  assert.equal(body.amount, 50);
});

test("a payment request echoed whole pays, and the receipt is base64url JSON", async () => {
  await quietly(async () => {
    const challenge = challengeOf(await POST(post(teeOrder)));
    const paid = await POST(post(teeOrder, credential(challenge)));
    assert.equal(paid.status, 200);
    assert.equal(charged.length, 1);
    assert.equal(paid.headers.get("Cache-Control"), "private");
    const receipt = JSON.parse(Buffer.from(paid.headers.get("Payment-Receipt") ?? "", "base64url").toString("utf8"));
    assert.deepEqual(Object.keys(receipt).sort(), ["method", "reference", "status", "timestamp"]);
    assert.equal(receipt.method, "stripe");
    assert.equal(receipt.reference, "pi_test_rules");
    assert.equal(receipt.status, "success");
    assert.equal(receipt.timestamp, "2025-12-06T05:46:40Z");

    // The same order again with the same payment request: Stripe's repeat check gives the same
    // payment, so one payment request never pays twice.
    const again = await POST(post(teeOrder, credential(challenge, "spt_test_rules_retry")));
    assert.equal(again.status, 200);
    assert.equal(charged.length, 2);
    assert.ok(charged[0].key && charged[0].key === charged[1].key, "both tries carry the same Stripe repeat key");
  });
});

test("two 402s for the same order differ only in id and expires, so a wallet's check after approval passes", async (t) => {
  await quietly(async () => {
    // A wallet such as link-cli shows the first 402 to its owner, fetches a fresh one once they
    // approve, and pays only if the two match with id and expires left out.
    const now = Date.now();
    const clock = t.mock.method(Date, "now", () => now);
    const firstResponse = await POST(post(teeOrder));
    clock.mock.mockImplementation(() => now + 7_000);
    const secondResponse = await POST(post(teeOrder));
    clock.mock.restore();

    const first = challengeOf(firstResponse);
    const second = challengeOf(secondResponse);
    const comparable = ({ id: _id, expires: _expires, ...rest }: Record<string, unknown>) => rest;
    assert.deepEqual(comparable(second), comparable(first), "header params");
    assert.equal(second.request, first.request, "the payment request itself");
    assert.deepEqual(comparable(await secondResponse.json()), comparable(await firstResponse.json()), "problem body");

    // Each 402 is still its own signed, expiring payment request.
    assert.notEqual(second.id, first.id);
    assert.notEqual(second.expires, first.expires);
    assert.ok(verifyChallenge(first).ok && verifyChallenge(second).ok);
    const request = JSON.parse(Buffer.from(first.request, "base64url").toString("utf8"));
    assert.deepEqual(Object.keys(request).sort(), ["agentId", "amount", "currency", "description", "items", "methodDetails", "recipient"]);

    // The payment request the owner approved still pays, once.
    const paid = await POST(post(teeOrder, credential(first)));
    assert.equal(paid.status, 200);
    assert.equal(charged.length, 1);
  });
});

test("an altered, foreign, expired or misused payment request is refused with a new one, and nothing is charged", async () => {
  await quietly(async () => {
    const challenge = challengeOf(await POST(post(teeOrder)));
    const request = JSON.parse(Buffer.from(challenge.request, "base64url").toString("utf8"));
    const cheaper = { ...challenge, request: Buffer.from(canonicalJson({ ...request, amount: "50" })).toString("base64url") };
    const expired = issueChallenge(request, Date.now() - 31 * 60 * 1000);
    const forSticker = challengeOf(await POST(post(stickerOrder)));

    const cases: Array<[string, unknown, RegExp]> = [
      ["altered amount", cheaper, /invalid-challenge/],
      ["made-up id", { ...challenge, id: "not-ours" }, /invalid-challenge/],
      ["other realm", { ...challenge, realm: "example.com" }, /invalid-challenge/],
      ["expired", expired, /payment-expired/],
      ["issued for another order", forSticker, /invalid-challenge/],
    ];
    for (const [label, echo, type] of cases) {
      const refused = await POST(post(teeOrder, credential(echo)));
      assert.equal(refused.status, 402, label);
      assert.equal(refused.headers.get("Cache-Control"), "no-store", label);
      const body = await refused.json();
      assert.match(body.type, type, label);
      assert.match(body.detail, /Nothing was charged/, label);
      assert.ok(verifyChallenge(challengeOf(refused)).ok, `${label}: a fresh payment request comes with it`);
    }
    assert.equal(charged.length, 0);

    // A dry run checks it the same way.
    const dry = await POST(post({ ...teeOrder, dry_run: true }, credential(cheaper)));
    assert.equal(dry.status, 400);
    assert.match((await dry.json()).error, /not issued by this shop/);
  });
});

test("an agent that echoes only the payment request's id pays as before", async () => {
  await quietly(async () => {
    const { id } = challengeOf(await POST(post(teeOrder)));
    const paid = await POST(post(teeOrder, credential({ id })));
    assert.equal(paid.status, 200);
    assert.equal(charged.length, 1);
  });
});

test("an empty POST, as a register's probe sends, gets a 402 for one sticker", async () => {
  await quietly(async () => {
    for (const [label, body] of [["no body", undefined], ["empty object", {}]] as const) {
      const response = await POST(post(body));
      assert.equal(response.status, 402, label);
      const challenge = challengeOf(response);
      assert.ok(verifyChallenge(challenge).ok);
      const request = JSON.parse(Buffer.from(challenge.request, "base64url").toString("utf8"));
      assert.equal(request.amount, "50");
      assert.deepEqual(request.items, [{ handle: "a-ok-machine-payable-sticker", variantId: sticker.id, quantity: 1 }]);
      assert.match((await response.json()).detail, /sample payment request/);
    }
    // With a payment credential, an empty order is still refused: there is nothing to pay for.
    const paying = await POST(post({}, credential({ id: "x" })));
    assert.equal(paying.status, 400);
    // An order with no lines names no product either: unpaid, it gets the sample, naming what is wrong.
    const malformed = await POST(post({ items: [] }));
    assert.equal(malformed.status, 402);
    assert.match((await malformed.json()).error, /`items` must be a non-empty array/);
  });
  assert.equal(charged.length, 0);
});

// What a register might build from the schema in /openapi.json: every field, filled with its type's
// stand-in. It names no product of ours, and its address fails too.
const madeUpOrder = {
  items: [{ handle: "string", variantId: "string", quantity: 1, size: "XS", color: "string" }],
  email: "user@example.com",
  shipping: { name: "string", address: { line1: "string", line2: "string", city: "string", state: "string", postal_code: "string", country: "string" } },
  agentId: "string",
  currency: "USD",
  dry_run: false,
};

test("an unpaid order naming no product of ours gets the sample 402, which pays for nothing", async () => {
  await quietly(async () => {
    const orders: Array<[string, unknown, RegExp]> = [
      ["made up from the schema", madeUpOrder, /shipping\.address\.country/],
      ["an unknown product", { items: [{ handle: "string", variantId: "string", quantity: 1 }] }, /^Product not found: string/],
      ["a field the shop doesn't read", { items: [{ handle: "string", variantId: "string", quantity: 1 }], probe: true }, /^Unknown field "probe"/],
      ["not an order at all", "[1, 2, 3]", /`items` must be a non-empty array/],
    ];
    for (const [label, order, why] of orders) {
      const response = await POST(post(order));
      assert.equal(response.status, 402, label);
      assert.equal(response.headers.get("Cache-Control"), "no-store", label);
      const challenge = challengeOf(response);
      assert.ok(verifyChallenge(challenge).ok, label);
      const request = JSON.parse(Buffer.from(challenge.request, "base64url").toString("utf8"));
      assert.equal(request.amount, "50", label);
      assert.deepEqual(request.items, [{ handle: "a-ok-machine-payable-sticker", variantId: sticker.id, quantity: 1 }], label);
      const body = await response.json();
      assert.equal(body.type, "https://paymentauth.org/problems/payment-required", label);
      assert.match(body.error, why, label);
      assert.match(body.error, /Nothing was charged\.$/, label);
      assert.doesNotMatch(body.error, /Nothing was charged\.? Nothing was charged/, label);
      assert.ok(body.detail.includes(body.error), `${label}: the detail names the refusal`);

      // The shopper's answer to the same order: a dry run still gets the refusal itself.
      const dryRequest = new NextRequest("https://a-ok.ai/api/mpp/purchase?dry_run=1", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: typeof order === "string" ? order : JSON.stringify({ ...(order as object), dry_run: undefined }),
      });
      const dry = await POST(dryRequest);
      assert.ok(dry.status === 400 || dry.status === 404, `${label}: a dry run is refused plainly, not ${dry.status}`);
      const refusal = (await dry.json()).error;

      // Paid back, whole or by id, with that same order: the same refusal, before any charge.
      for (const echo of [challenge, { id: challenge.id }]) {
        const paying = await POST(post(order, credential(echo)));
        assert.ok(paying.status === 400 || paying.status === 404, `${label}: a credential is refused, not ${paying.status}`);
        assert.equal((await paying.json()).error, refusal, `${label}: the same refusal a shopper sees`);
      }
    }
  });
  assert.equal(charged.length, 0, "nothing was charged");
});

test("an order naming a product of ours keeps its plain refusal, paid or not", async () => {
  await quietly(async () => {
    const noSize = await POST(post({ ...teeOrder, items: [{ ...teeItem, size: undefined }] }));
    assert.equal(noSize.status, 400);
    assert.match((await noSize.json()).error, /^Choose a size for/);
    const wrongVariant = await POST(post({ ...teeOrder, items: [{ ...teeItem, variantId: "string" }] }));
    assert.equal(wrongVariant.status, 404);
    assert.equal((await wrongVariant.json()).error, "Variant not found: string");
  });
  assert.equal(charged.length, 0);
});

test("/openapi.json describes the purchase route for discovery", async () => {
  const response = openapi();
  assert.match(response.headers.get("Content-Type") ?? "", /^application\/json/);
  assert.equal(response.headers.get("Cache-Control"), "public, max-age=300");
  const doc = await response.json();
  assert.equal(doc.openapi, "3.1.0");
  assert.ok(doc.info.title && doc.info.version && doc.info["x-guidance"]);
  const operation = doc.paths["/api/mpp/purchase"].post;
  assert.ok(operation.summary);
  assert.equal(operation["x-payment-info"].price.mode, "dynamic");
  assert.equal(operation["x-payment-info"].price.min, "0.50");
  assert.match(operation["x-payment-info"].price.max, /^\d+\.\d\d$/);
  assert.deepEqual(operation["x-payment-info"].protocols, [{ mpp: { method: "stripe", intent: "charge", currency: "USD" } }]);
  assert.equal(operation["x-payment-info"].offers[0].method, "stripe");
  assert.equal(operation.responses["402"].description, "Payment Required");
  const content = operation.requestBody.content["application/json"];
  assert.equal(content.schema.type, "object");

  // Its example order is one the route answers with a payment request.
  const answer = await quietly(() => POST(post(content.example)));
  assert.equal(answer.status, 402);
  assert.equal((await answer.json()).amount, 50);
});

test("/openapi.json's highest price is no cap: the largest order the route takes stays within it", async () => {
  const doc = await openapi().json();
  const max = Math.round(parseFloat(doc.paths["/api/mpp/purchase"].post["x-payment-info"].price.max) * 100);
  // The dearest variant on sale, at the most of each line, on every line the route takes.
  const dearest = getAgentProducts()
    .flatMap((product) => product.variants.edges.map((edge) => ({ product, variant: edge.node })))
    .filter(({ variant }) => variant.availableForSale)
    .sort((a, b) => parseFloat(b.variant.price.amount) - parseFloat(a.variant.price.amount))[0];
  const size = dearest.variant.selectedOptions?.find((option) => option.name.toLowerCase() === "size")?.value;
  const line = { handle: dearest.product.handle, variantId: dearest.variant.id, quantity: 20, ...(size ? { size } : {}) };
  const order = { items: Array.from({ length: 40 }, () => line), email: "buyer@example.com", shipping: address, dry_run: true };
  const quote = await quietly(() => POST(post(order)));
  assert.equal(quote.status, 200, "the route takes it");
  const { total_cents } = await quote.json();
  assert.ok(total_cents <= max, `${total_cents} cents is within the highest price, ${max}`);
  assert.ok(max - total_cents <= 1599, "and the highest price is no more than a shipping fee above it");
});

test("the product list claims only what the purchase takes: a Stripe shared payment token, no crypto or x402", async () => {
  const response = await mppProducts(new NextRequest("https://a-ok.ai/api/mpp/products"));
  const { products } = (await response.json()) as { products: Array<{ handle: string; capabilities: unknown }> };
  assert.ok(products.length > 0);
  for (const product of products) {
    assert.deepEqual(product.capabilities, { paymentProtocols: ["stripe-mpp"], methods: ["spt"] }, product.handle);
  }

  // A Tempo (crypto) credential is refused, and nothing is charged.
  const tempo = `Payment ${Buffer.from(JSON.stringify({ challenge: "x", payload: { tempo_tx_hash: "0xabc" } })).toString("base64url")}`;
  const refused = await quietly(() => POST(post(stickerOrder, tempo)));
  assert.equal(refused.status, 400);
  assert.equal(charged.length, 0);
});

test("a download ships nothing: the purchase charges no shipping and its page names none", async () => {
  const stickerProduct = getProductByHandle("a-ok-machine-payable-sticker")!;
  assert.ok(shipsNothing(stickerProduct), "the sticker is a download");
  for (const product of getAgentProducts().filter((p) => p.handle !== stickerProduct.handle)) {
    assert.equal(shipsNothing(product), false, `${product.handle} ships, so its page keeps its shipping lines`);
  }

  const quote = async (order: object) =>
    (await (await quietly(() => POST(post({ ...order, dry_run: true })))).json()) as { shipping_cents: number };
  // At $0.50 the sticker is under the free-shipping line, so only being a download keeps shipping off it.
  assert.ok(Math.round(Number(stickerProduct.priceRange.minVariantPrice.amount) * 100) < FREE_SHIPPING_THRESHOLD_CENTS);
  assert.equal((await quote(stickerOrder)).shipping_cents, 0);
  const teeCents = Math.round(Number(tee.priceRange.minVariantPrice.amount) * 100);
  assert.equal((await quote(teeOrder)).shipping_cents, teeCents < FREE_SHIPPING_THRESHOLD_CENTS ? FLAT_SHIPPING_CENTS : 0, "a tee pays the shop's own rule");

  // The page puts the shipping notice, shipping price and Christmas note behind shipsNothing.
  const page = readFileSync("app/products/[handle]/ProductPageClient.tsx", "utf8");
  const gate = page.indexOf("{shipsNothing(product) ? (");
  assert.ok(gate > 0, "the page asks shipsNothing");
  for (const piece of ["<ShippingNotice", "productShippingLine(", "<ChristmasOrderBy"]) {
    const at = page.indexOf(piece);
    assert.ok(at > gate && page.indexOf(piece, at + 1) === -1, `${piece} shows only for what ships`);
  }

  // Its questions and search markup give no delivery date, shipping price or returns rule either.
  assert.match(readFileSync("app/products/[handle]/page.tsx", "utf8"), /download: shipsNothing\(product\)/);
  const base = { handle: stickerProduct.handle, priceCents: 50, colors: [], isClothing: false, garment: null, sizeChart: null };
  const questions = productQuestions({ ...base, now: new Date("2026-12-20T12:00:00Z"), download: true });
  assert.deepEqual(questions.map((q) => q.id), ["arrive", "agent"]);
  assert.doesNotMatch(JSON.stringify(questions), /\$9\.99|Christmas|business days|address in/);
  assert.ok(productJsonLdOffers(buildProductJsonLd(stickerProduct)).every((offer) => offer.shippingDetails.length === 0));
  const teeOffers = productJsonLdOffers(buildProductJsonLd(tee));
  assert.ok(teeOffers.length > 0 && teeOffers.every((offer) => offer.shippingDetails.length > 0), "a tee keeps its shipping details");
});
