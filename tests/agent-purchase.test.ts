// The machine-payment (MPP) agent purchase, app/api/mpp/purchase/route.ts: charging at most
// once on retries (finding B2b), sizes a garment lacks (B4), and the dry run.
// Stripe and the order store are stand-ins: nothing here reaches Stripe or Redis.
import { mock, test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { getProductByHandle } from "@/app/lib/catalog";
import { FLAT_SHIPPING_CENTS, FREE_SHIPPING_THRESHOLD_CENTS } from "@/app/lib/shipping";

// @types/node 20 doesn't describe mock.module yet (Node 22.3+, --experimental-test-module-mocks).
const mockModule = (mock as unknown as {
  module: (specifier: string, options: { namedExports?: Record<string, unknown> }) => void;
}).module.bind(mock);

// Stripe stand-in with Stripe's repeat check: a key remembers its first request and result,
// a decline included. The same key with the same parameters replays that result; with any
// other parameters (a new token) it is refused; a new key is a new request. Tokens starting
// "spt_declined" are declined. Its record of payments (list and search) holds what was paid.
type StripeResult = { declined: true } | { declined: false; id: string };
type Paid = { id: string; status: string; amount: number; currency: string; created: number; metadata?: { orderId: string } };
const stripe = {
  charges: 0,
  calls: 0,
  byKey: new Map<string, { params: string; result: StripeResult }>(),
  paid: [] as Paid[],
  paymentIntents: {
    list: async function* () {
      yield* stripe.paid;
    },
    search: async () => ({ data: stripe.paid }),
    create: async (params: { amount: number; shared_payment_granted_token: string; metadata?: { orderId: string } }, options: { idempotencyKey: string }) => {
      stripe.calls++;
      const sent = JSON.stringify(params);
      let seen = stripe.byKey.get(options.idempotencyKey);
      if (seen && seen.params !== sent) {
        throw Object.assign(new Error("Keys for idempotent requests can only be used with the same parameters"), {
          type: "StripeIdempotencyError",
          rawType: "idempotency_error",
        });
      }
      if (!seen) {
        const declined = params.shared_payment_granted_token.startsWith("spt_declined");
        if (!declined) stripe.charges++;
        seen = { params: sent, result: declined ? { declined: true } : { declined: false, id: `pi_test_${stripe.charges}` } };
        stripe.byKey.set(options.idempotencyKey, seen);
      }
      if (seen.result.declined) {
        throw Object.assign(new Error("Your card was declined"), { type: "StripeCardError", code: "card_declined", statusCode: 402 });
      }
      const payment = { id: seen.result.id, status: "succeeded", amount: params.amount, currency: "usd", created: Math.floor(Date.now() / 1000), metadata: params.metadata };
      stripe.paid.push(payment);
      return payment;
    },
  },
};
mockModule("@/app/lib/stripe-client", { namedExports: { getStripeClient: () => stripe } });

// Order store stand-in: Redis on or off.
const store = { redis: true, orders: new Map<string, unknown>(), saves: 0, lastAsked: "" };
mockModule("@/app/lib/mpp-order-store", {
  namedExports: {
    getOrder: async (orderId: string) => {
      store.lastAsked = orderId;
      return store.redis ? store.orders.get(orderId) ?? null : null;
    },
    saveOrder: async (order: { orderId: string }) => {
      store.saves++;
      if (store.redis) store.orders.set(order.orderId, order);
    },
  },
});

// Loaded after the stand-ins above are in place.
const route = import("@/app/api/mpp/purchase/route");
const POST = async (request: NextRequest) => (await route).POST(request);

function forSale(handle: string) {
  const product = getProductByHandle(handle);
  assert.ok(product, `${handle} is in the catalog`);
  const variant = product.variants.edges.map((edge) => edge.node).find((node) => node.availableForSale);
  assert.ok(variant, `${handle} has a variant for sale`);
  return { product, variant, cents: Math.round(parseFloat(variant.price.amount) * 100) };
}

const tee = forSale("a-ok-sovereign-tee");
// The Blueprint sweatshirt's blank starts at S (supportedSizes in product-catalog.json).
const sweatshirt = forSale("a-ok-blueprint-sweatshirt");

const address = {
  name: "Test Buyer",
  address: { line1: "1 Test St", city: "Portland", state: "OR", postal_code: "97201", country: "US" },
};

function order(extra: Record<string, unknown> = {}, item: { handle: string; variantId: string; size?: string; color?: string } = { handle: "a-ok-sovereign-tee", variantId: tee.variant.id, size: "M" }) {
  return { items: [{ ...item, quantity: 1 }], email: "buyer@example.com", shipping: address, agentId: "test-agent", ...extra };
}

/** The Authorization: Payment header an agent sends: base64url JSON with the token and, normally, our request id. */
function credential(spt: string, challengeId?: string) {
  const json = JSON.stringify({ ...(challengeId ? { challenge: { id: challengeId } } : {}), payload: { spt } });
  return `Payment ${Buffer.from(json).toString("base64url")}`;
}

function post(body: unknown, authorization?: string, query = "") {
  return new NextRequest(`https://a-ok.ai/api/mpp/purchase${query}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(authorization ? { authorization } : {}) },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  stripe.charges = 0;
  stripe.calls = 0;
  stripe.byKey.clear();
  stripe.paid.length = 0;
  store.redis = true;
  store.orders.clear();
  store.saves = 0;
  process.env.STRIPE_NETWORK_ID = "net_test";
  // Signs the 402 payment request's id (app/lib/mpp-challenge.ts); Stripe itself is the stand-in above.
  process.env.STRIPE_SECRET_KEY = "sk_test_agent_purchase";
});

// --- B2b: an agent that leaves out the payment request id ---

test("B2b: a retry with a new token and no request id is not charged again (Redis on)", async () => {
  const first = await POST(post(order(), credential("spt_first")));
  assert.equal(first.status, 200);
  const paid = await first.json();
  assert.equal(stripe.charges, 1);

  // The answer was lost; the agent tries again with a fresh token.
  const retry = await POST(post(order(), credential("spt_second")));
  assert.equal(retry.status, 200);
  const again = await retry.json();
  assert.equal(stripe.charges, 1, "the card is charged once");
  assert.equal(again.orderId, paid.orderId);
  assert.equal(again.paymentId, paid.paymentId);
  assert.equal(again.repeat, true);
  assert.match(again.message, /nothing new was charged/i);
});

test("B2b: without Redis, a new token is answered with the order from Stripe's record and nothing is charged", async () => {
  store.redis = false;
  const first = await POST(post(order(), credential("spt_first")));
  assert.equal(first.status, 200);
  const paid = await first.json();

  const retry = await POST(post(order(), credential("spt_second")));
  assert.equal(retry.status, 200);
  const body = await retry.json();
  assert.equal(body.orderId, paid.orderId);
  assert.equal(body.paymentId, paid.paymentId);
  assert.equal(body.repeat, true);
  assert.match(body.message, /nothing new was charged/i);
  assert.equal(stripe.charges, 1);
});

test("B2b: the same token sent again returns the first payment", async () => {
  store.redis = false;
  const first = await (await POST(post(order(), credential("spt_same")))).json();
  const again = await POST(post(order(), credential("spt_same")));
  assert.equal(again.status, 200);
  assert.equal((await again.json()).paymentId, first.paymentId);
  assert.equal(stripe.charges, 1);
});

test("B2b: the 'already used' answer, given when no payment is on record, still says not to pay again if one went through", async () => {
  store.redis = false;
  await POST(post(order(), credential("spt_declined_first")));
  const retry = await POST(post(order(), credential("spt_second")));
  assert.equal(retry.status, 409);
  assert.match((await retry.json()).error, /this try was not charged.*do not pay again/);
  assert.equal(stripe.charges, 0);
});

test("a declined card: the answer says how to try another card, and that works", async () => {
  const declined = await POST(post(order(), credential("spt_declined_1")));
  assert.equal(declined.status, 401);
  assert.match((await declined.json()).error, /declined.*new payment request.*challenge field/);

  // The same order and key with another card is refused by Stripe, and nothing is charged.
  const sameKey = await POST(post(order(), credential("spt_good")));
  assert.equal(sameKey.status, 409);
  assert.equal(stripe.charges, 0);

  // With the id of a new payment request, the other card goes through, once.
  const fresh = await POST(post(order(), credential("spt_good", "pi_mpp_after_decline")));
  assert.equal(fresh.status, 200);
  assert.equal(stripe.charges, 1);
});

test("an agent that sends the request id is keyed on it, so a new payment request is a new order", async () => {
  const first = await POST(post(order(), credential("spt_a", "pi_mpp_request_1")));
  assert.equal(first.status, 200);
  // Same request id, new token: still one charge.
  await POST(post(order(), credential("spt_b", "pi_mpp_request_1")));
  assert.equal(stripe.charges, 1);
  // A new 402 payment request: the agent means to buy again, and is charged again.
  const second = await POST(post(order(), credential("spt_c", "pi_mpp_request_2")));
  assert.equal(second.status, 200);
  assert.equal(stripe.charges, 2);
});

test("a different order without a request id is a new order", async () => {
  await POST(post(order(), credential("spt_one")));
  const other = await POST(post(order({}, { handle: "a-ok-sovereign-tee", variantId: tee.variant.id, size: "L" }), credential("spt_two")));
  assert.equal(other.status, 200);
  assert.equal(stripe.charges, 2);
});

test("B2b: an anonymous digital order without the request id is refused before any charge", async () => {
  const sticker = forSale("a-ok-machine-payable-sticker");
  const anonymous = { items: [{ handle: "a-ok-machine-payable-sticker", variantId: sticker.variant.id, quantity: 1 }], agentId: "test-agent" };
  const refused = await POST(post(anonymous, credential("spt_anon")));
  assert.equal(refused.status, 400);
  assert.match((await refused.json()).error, /challenge field/);
  const dry = await POST(post({ ...anonymous, dry_run: true }, credential("spt_anon")));
  assert.equal(dry.status, 400);
  assert.equal(stripe.calls, 0);

  // With the request id, or an email, it goes through, with no shipping charged.
  const withId = await POST(post(anonymous, credential("spt_anon", "pi_mpp_sticker")));
  assert.equal(withId.status, 200);
  assert.equal((await withId.json()).amount, sticker.cents / 100);
  const withEmail = await POST(post({ ...anonymous, email: "buyer@example.com" }, credential("spt_anon_2")));
  assert.equal(withEmail.status, 200);
  assert.equal(stripe.charges, 2);
});

// --- B4: sizes the garment's blank doesn't come in ---

test("B4: an XS sweatshirt is refused before any charge", async () => {
  const xs = { handle: "a-ok-blueprint-sweatshirt", variantId: sweatshirt.variant.id, size: "XS" };
  for (const auth of [undefined, credential("spt_xs")]) {
    const response = await POST(post(order({}, xs), auth));
    assert.equal(response.status, 400);
    const body = await response.json();
    assert.match(body.error, /comes in S, M, L, XL, 2XL/);
  }
  assert.equal(stripe.calls, 0);
});

test("B4: a size the sweatshirt comes in is accepted", async () => {
  const m = { handle: "a-ok-blueprint-sweatshirt", variantId: sweatshirt.variant.id, size: "M" };
  const response = await POST(post(order({}, m), credential("spt_m")));
  assert.equal(response.status, 200);
  assert.equal(stripe.charges, 1);
});

test("B4: a tee still takes XS", async () => {
  const xs = { handle: "a-ok-sovereign-tee", variantId: tee.variant.id, size: "XS" };
  const response = await POST(post(order({ dry_run: true }, xs)));
  assert.equal(response.status, 200);
});

// --- Dry run ---

test("dry run: prices the order like the payment request, and calls nothing", async () => {
  delete process.env.STRIPE_NETWORK_ID; // not needed for a dry run
  const response = await POST(post(order({ dry_run: true })));
  assert.equal(response.status, 200);
  const quote = await response.json();
  assert.equal(quote.dry_run, true);
  assert.equal(quote.would_create, "payment_request");
  assert.equal(quote.subtotal_cents, tee.cents);
  // Shipping as the purchase charges it today: the flat rate under the free-shipping line.
  assert.equal(quote.shipping_cents, tee.cents < FREE_SHIPPING_THRESHOLD_CENTS ? FLAT_SHIPPING_CENTS : 0);
  assert.equal(quote.total_cents, quote.subtotal_cents + quote.shipping_cents);
  assert.equal(quote.line_items[0].size, "M");
  // The route uses the variant of the size chosen (#185), here M in the tee's own color.
  const teeColor = tee.variant.selectedOptions?.find((option) => option.name === "Color")?.value ?? "";
  assert.equal(quote.line_items[0].variant_id, inColor("a-ok-sovereign-tee", teeColor).variantId);
  assert.deepEqual(quote.shipping_countries, ["US", "CA"]);
  assert.equal(quote.ships_to, "US");
  assert.match(quote.note, /nothing was charged/);
  assert.equal(stripe.calls, 0);
  assert.equal(store.saves, 0);
});

test("dry run: the total matches what the real payment request asks for", async () => {
  const quote = await (await POST(post(order({ dry_run: true })))).json();
  const challenge = await POST(post(order()));
  assert.equal(challenge.status, 402);
  assert.equal((await challenge.json()).amount, quote.total_cents);
});

test("dry run: ?dry_run=1 works too", async () => {
  const response = await POST(post(order(), undefined, "?dry_run=1"));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).dry_run, true);
});

test("dry run with a credential: checks it, charges nothing, and names the order a payment would make", async () => {
  const dry = await POST(post(order({ dry_run: true }), credential("spt_try")));
  assert.equal(dry.status, 200);
  const body = await dry.json();
  assert.equal(body.would_create, "stripe_payment");
  assert.equal(body.payment.credential_format_ok, true);
  assert.equal(body.payment.payment_request_id_sent, false);
  assert.match(body.payment.warning, /No payment request id/);
  assert.equal(stripe.calls, 0);
  assert.equal(store.saves, 0);

  const real = await (await POST(post(order(), credential("spt_try")))).json();
  assert.equal(body.payment.order_id, real.orderId);
});

test("dry run with a bad credential: refused the same way, nothing charged", async () => {
  const response = await POST(post(order({ dry_run: true }), "Payment not-a-credential"));
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /Invalid payment authorization/);
  assert.equal(stripe.calls, 0);
});

test("dry run gives the same errors as a real order", async () => {
  const noSize = await POST(post(order({ dry_run: true }, { handle: "a-ok-sovereign-tee", variantId: tee.variant.id })));
  assert.equal(noSize.status, 400);
  assert.match((await noSize.json()).error, /Choose a size/);

  const noAddress = await POST(post({ ...order({ dry_run: true }), shipping: undefined }));
  assert.equal(noAddress.status, 400);
  assert.match((await noAddress.json()).error, /needs a shipping address/);
  assert.equal(stripe.calls, 0);
});

test("dry run: common spellings of yes are dry runs, even with a credential", async () => {
  const cases: Array<[Record<string, unknown>, string]> = [
    [{ dry_run: 1 }, ""],
    [{ dry_run: "yes" }, ""],
    [{ dry_run: "True" }, ""],
    [{ dryRun: true }, ""],
    [{}, "?dry_run"],
    [{}, "?dryRun=1"],
    [{}, "?dry_run=TRUE"],
  ];
  for (const [flags, query] of cases) {
    const response = await POST(post(order(flags), credential("spt_flag"), query));
    assert.equal(response.status, 200, JSON.stringify({ flags, query }));
    assert.equal((await response.json()).dry_run, true);
  }
  assert.equal(stripe.calls, 0, "no card was charged");
});

test("dry run: a flag value it can't read is refused, not charged", async () => {
  for (const [flags, query] of [[{ dry_run: "maybe" }, ""], [{ dry_run: 2 }, ""], [{}, "?dry_run=please"]] as Array<[Record<string, unknown>, string]>) {
    const response = await POST(post(order(flags), credential("spt_flag"), query));
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /dry_run must be true or false/);
  }
  assert.equal(stripe.calls, 0);
});

test("dry_run: 0 and \"false\" are real requests", async () => {
  for (const flag of [0, "false"]) {
    const response = await POST(post(order({ dry_run: flag })));
    assert.equal(response.status, 402);
  }
});

test("dry_run: false is a real request", async () => {
  const response = await POST(post(order({ dry_run: false })));
  assert.equal(response.status, 402);
});

// --- Test flags the shop could miss: refused, never charged ---

/** Like post(), but with the body as written (to repeat a key) and extra headers. */
function postRaw(text: string, authorization?: string, query = "", headers: Record<string, string> = {}) {
  return new NextRequest(`https://a-ok.ai/api/mpp/purchase${query}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(authorization ? { authorization } : {}), ...headers },
    body: text,
  });
}

/** Sends each case with a real payment credential and checks it is refused with nothing charged. */
async function assertRefused(cases: Array<{ label: string; request: () => NextRequest; error: RegExp }>) {
  for (const { label, request, error } of cases) {
    const response = await POST(request());
    assert.equal(response.status, 400, label);
    const { error: message } = await response.json();
    assert.match(message, error, label);
    assert.match(message, /Nothing was charged/, label);
  }
  assert.equal(stripe.calls, 0, "Stripe was never called");
  assert.equal(stripe.charges, 0, "no card was charged");
  assert.equal(store.saves, 0, "no order was saved");
}

test("control: the same request with no flag is a real charge", async () => {
  const response = await POST(post(order(), credential("spt_flag")));
  assert.equal(response.status, 200);
  assert.equal(stripe.charges, 1);
});

test("misspelt or other test-flag names in the body are refused, not charged", async () => {
  const names = ["dryrun", "DRY_RUN", "Dry_Run", "dry-run", "DryRun", "is_dry_run", "dry_run_mode", "test", "test_mode", "testMode", "TEST", "sandbox", "simulate", "livemode", "no_charge"];
  await assertRefused(
    names.flatMap((name) => [true, false, 1].map((value) => ({
      label: `${name}: ${value}`,
      request: () => post(order({ [name]: value }), credential("spt_flag")),
      error: /Unknown flag .*the test flag is dry_run/,
    })))
  );
});

test("a test flag inside the body, not at its top, is refused, not charged", async () => {
  await assertRefused([
    { label: "options.dry_run", request: () => post(order({ options: { dry_run: true } }), credential("spt_flag")), error: /at the top of the body/ },
    { label: "items[0].dryRun", request: () => post(order({}, { handle: "a-ok-sovereign-tee", variantId: tee.variant.id, size: "M", dryRun: true } as never), credential("spt_flag")), error: /at the top of the body/ },
    { label: "metadata.test", request: () => post(order({ metadata: { test: true } }), credential("spt_flag")), error: /Unknown flag "metadata.test"/ },
  ]);
});

test("misspelt or other test-flag names in the query string are refused, not charged", async () => {
  const queries = ["?DRY_RUN=1", "?dry-run=1", "?dryrun=1", "?dryrun", "?test=1", "?test_mode=true", "?sandbox=1", "?DryRun=true"];
  await assertRefused(
    queries.map((query) => ({
      label: query,
      request: () => post(order(), credential("spt_flag"), query),
      error: /Unknown query flag/,
    }))
  );
});

test("a test flag sent as a header is refused, not charged", async () => {
  const headers: Array<Record<string, string>> = [{ "X-Dry-Run": "1" }, { "Dry-Run": "true" }, { "X-DryRun": "1" }, { "X-Test-Mode": "1" }, { "X-Sandbox": "true" }];
  await assertRefused(
    headers.map((header) => ({
      label: JSON.stringify(header),
      request: () => postRaw(JSON.stringify(order()), credential("spt_flag"), "", header),
      error: /Unknown header .*send the test flag as dry_run/,
    }))
  );
});

test("dry_run sent more than once, the same or conflicting, is refused, not charged", async () => {
  const body = JSON.stringify(order()).slice(0, -1); // to add keys as written
  const once = /dry_run was sent more than once/;
  await assertRefused([
    { label: "query twice, 0 then 1", request: () => post(order(), credential("spt_flag"), "?dry_run=0&dry_run=1"), error: once },
    { label: "query twice, 1 then 0", request: () => post(order(), credential("spt_flag"), "?dry_run=1&dry_run=0"), error: once },
    { label: "query twice, same value", request: () => post(order(), credential("spt_flag"), "?dry_run=1&dry_run=1"), error: once },
    { label: "query in both spellings", request: () => post(order(), credential("spt_flag"), "?dry_run=1&dryRun=0"), error: once },
    { label: "body false, query true", request: () => post(order({ dry_run: false }), credential("spt_flag"), "?dry_run=1"), error: once },
    { label: "body true, query false", request: () => post(order({ dry_run: true }), credential("spt_flag"), "?dry_run=0"), error: once },
    { label: "body in both spellings", request: () => post(order({ dry_run: true, dryRun: false }), credential("spt_flag")), error: once },
    { label: "body key twice, true then false", request: () => postRaw(`${body},"dry_run":true,"dry_run":false}`, credential("spt_flag")), error: once },
    { label: "body key twice, false then true", request: () => postRaw(`${body},"dry_run":false, "dry_run" : true}`, credential("spt_flag")), error: once },
    { label: "body key twice, one escaped", request: () => postRaw(`${body},"dry_run":true,"dry\\u005frun":false}`, credential("spt_flag")), error: once },
  ]);
});

test("a dry_run value that isn't a plain yes or no is refused, not charged", async () => {
  const values: unknown[] = [null, [], ["true"], [false], {}, { value: true }, -1, 0.5, "on", "y", "null"];
  await assertRefused(
    values.map((value) => ({
      label: JSON.stringify(value),
      request: () => post(order({ dry_run: value }), credential("spt_flag")),
      error: /dry_run must be true or false/,
    }))
  );
});

test("a retry that changes only the email's capitals is the same order, charged once", async () => {
  const first = await POST(post(order({ email: "Buyer@Example.com" }), credential("spt_caps_first")));
  assert.equal(first.status, 200);
  const retry = await POST(post(order({ email: "buyer@example.com " }), credential("spt_caps_second")));
  assert.equal(retry.status, 200);
  const again = await retry.json();
  assert.equal(stripe.charges, 1, "the card is charged once");
  assert.equal(again.orderId, (await first.json()).orderId);
  assert.equal(again.repeat, true);
});

// --- Any field the purchase doesn't read: refused, never ignored and charged ---

test("a guessed test field the purchase doesn't read is refused, not charged", async () => {
  // The names and values from the review's probe that were charged before this check.
  const guesses: Array<Record<string, unknown>> = [
    { test_run: true }, { testrun: true }, { validate_only: true }, { validateOnly: true }, { preview: true },
    { trial: true }, { demo: true }, { fake: true }, { noop: true }, { dry: true }, { check_only: true },
    { test_payment: true }, { is_test_order: true }, { simulation_mode: true }, { practice: true },
    { mode: "test" }, { environment: "sandbox" }, { live: false }, { "ｄｒｙ＿ｒｕｎ": true },
    // Not test flags, but still not read: refused rather than dropped without a word.
    { agent_id: "someone" }, { metadata: { order_ref: "42" } }, { constructor: {} },
  ];
  await assertRefused(
    guesses.map((extra) => ({
      label: JSON.stringify(extra),
      request: () => post(order(extra), credential("spt_unknown")),
      error: new RegExp(`Unknown field ${JSON.stringify(Object.keys(extra)[0])}\\. The purchase takes items`),
    }))
  );
});

test("an unknown field inside an item or the address is refused, naming where it is", async () => {
  const item = { handle: "a-ok-sovereign-tee", variantId: tee.variant.id, size: "M" };
  await assertRefused([
    { label: "items[0].preview", request: () => post(order({}, { ...item, preview: true } as never), credential("spt_unknown")), error: /Unknown field "items\[0\]\.preview"/ },
    { label: "items[0].colour", request: () => post(order({}, { ...item, colour: "Black" } as never), credential("spt_unknown")), error: /Unknown field "items\[0\]\.colour"/ },
    { label: "shipping.phone", request: () => post(order({ shipping: { ...address, phone: "555-0100" } }), credential("spt_unknown")), error: /Unknown field "shipping\.phone"/ },
    {
      label: "shipping.address.test_run",
      request: () => post(order({ shipping: { ...address, address: { ...address.address, test_run: true } } }), credential("spt_unknown")),
      error: /Unknown field "shipping\.address\.test_run"/,
    },
    { label: "__proto__ written in the JSON", request: () => postRaw(`${JSON.stringify(order()).slice(0, -1)},"__proto__":{"dry":true}}`, credential("spt_unknown")), error: /Unknown field "__proto__"/ },
  ]);
});

test("every unknown field is named, and none of their values is repeated", async () => {
  const response = await POST(post(order({ mode: "test", note: "jane.buyer@example.com" }), credential("spt_unknown")));
  assert.equal(response.status, 400);
  const { error } = await response.json();
  assert.match(error, /^Unknown fields "mode", "note"\./);
  assert.ok(!error.includes("jane.buyer@example.com"), error);
  assert.match(error, /To test without paying, send "dry_run": true\. Nothing was charged\.$/);
  assert.equal(stripe.calls, 0);
});

test("an unknown field is refused on a dry run and on the first step too", async () => {
  for (const request of [post(order({ dry_run: true, preview: true })), post(order({ preview: true }))]) {
    const response = await POST(request);
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /Unknown field "preview"/);
  }
  assert.equal(stripe.calls, 0);
});

test("an unknown query parameter is refused, not charged", async () => {
  await assertRefused(
    ["?mode=test", "?validate_only=1", "?preview", "?test_run=true&dry_run=0"].map((query) => ({
      label: query,
      request: () => post(order(), credential("spt_unknown"), query),
      error: /Unknown query parameters? "(mode|validate_only|preview|test_run)": the only one the purchase reads is dry_run/,
    }))
  );
});

test("every field the shop documents is still read: the full order is charged once", async () => {
  const full = {
    items: [{ handle: "a-ok-sovereign-tee", variantId: tee.variant.id, quantity: 2, size: "L" }],
    email: "buyer@example.com",
    shipping: { name: "Test Buyer", address: { line1: "1 Test St", line2: "Apt 2", city: "Portland", state: "OR", postal_code: "97201", country: "US" } },
    agentId: "test-agent",
    dry_run: false,
  };
  const paid = await POST(post(full, credential("spt_full")));
  assert.equal(paid.status, 200, JSON.stringify(await paid.clone().json()));
  assert.equal(stripe.charges, 1);

  // Each spelling of the flag, in the body or the query, is still a dry run.
  const { dry_run: _flag, ...rest } = full;
  for (const [body, query] of [[{ ...full, dry_run: true }, ""], [{ ...rest, dryRun: true }, ""], [rest, "?dry_run=1"], [rest, "?dryRun=true"]] as const) {
    const dry = await POST(post(body, credential("spt_full_dry"), query));
    assert.equal(dry.status, 200, JSON.stringify({ body, query }));
    assert.equal((await dry.json()).dry_run, true);
  }
  // A digital order with only what it needs, and optional fields left empty, still works.
  const sticker = forSale("a-ok-machine-payable-sticker");
  const bare = await POST(post({ items: [{ handle: "a-ok-machine-payable-sticker", variantId: sticker.variant.id, quantity: 1 }], email: "buyer@example.com", shipping: null, agentId: null }, credential("spt_bare")));
  assert.equal(bare.status, 200);
  assert.equal(stripe.charges, 2);
});

// --- Harmless extras: accepted, so agents aren't turned away for nothing ---

test("an item color that matches its variant, a USD currency and Vercel's preview-access query parameters are accepted and charged once each", async () => {
  // tee.variant is the Sovereign Tee in Red.
  const item = { handle: "a-ok-sovereign-tee", variantId: tee.variant.id, size: "M" };
  const cases: Array<{ label: string; body: unknown; query?: string }> = [
    { label: "color Red", body: order({}, { ...item, color: "Red" } as never) },
    { label: "color in other capitals and spaces", body: order({ email: "b@example.com" }, { ...item, color: " rED " } as never) },
    { label: "color null", body: order({ email: "c@example.com" }, { ...item, color: null } as never) },
    { label: "currency USD", body: order({ email: "d@example.com", currency: "USD" }) },
    { label: "currency usd", body: order({ email: "e@example.com", currency: " usd " }) },
    { label: "Vercel preview access", body: order({ email: "f@example.com" }), query: "?x-vercel-protection-bypass=secret&x-vercel-set-bypass-cookie=true" },
    { label: "all at once, with dry_run=0", body: order({ email: "h@example.com", currency: "USD" }, { ...item, color: "Red" } as never), query: "?x-vercel-protection-bypass=secret&dry_run=0" },
  ];
  for (let i = 0; i < cases.length; i++) {
    const { label, body, query } = cases[i];
    const response = await POST(post(body, credential(`spt_extra_${i}`), query));
    assert.equal(response.status, 200, `${label}: ${JSON.stringify(await response.clone().json())}`);
    assert.equal(stripe.charges, i + 1, label);
  }
});

test("the harmless extras work on a dry run too, which still charges nothing", async () => {
  const item = { handle: "a-ok-sovereign-tee", variantId: tee.variant.id, size: "M", color: "red" };
  const response = await POST(post(order({ currency: "USD", dry_run: true }, item as never), credential("spt_extra_dry"), "?x-vercel-protection-bypass=secret"));
  assert.equal(response.status, 200);
  const quote = await response.json();
  assert.equal(quote.dry_run, true);
  assert.equal(quote.line_items[0].color, "Red");
  assert.equal(stripe.calls, 0);
});

test("a retry that adds or drops a matching color is the same order, charged once", async () => {
  const item = { handle: "a-ok-sovereign-tee", variantId: tee.variant.id, size: "M" };
  const first = await POST(post(order(), credential("spt_color_first")));
  assert.equal(first.status, 200);
  const retry = await POST(post(order({}, { ...item, color: "Red" } as never), credential("spt_color_second")));
  assert.equal(retry.status, 200);
  const again = await retry.json();
  assert.equal(stripe.charges, 1, "the card is charged once");
  assert.equal(again.orderId, (await first.json()).orderId);
  assert.equal(again.repeat, true);
});

test("a color that isn't the variant's is refused, naming the variant to send, with nothing charged", async () => {
  const item = { handle: "a-ok-sovereign-tee", variantId: tee.variant.id, size: "M" };
  const product = getProductByHandle("a-ok-sovereign-tee");
  const whiteM = product?.variants.edges
    .map((edge) => edge.node)
    .find((node) => node.selectedOptions?.some((o) => o.name === "Color" && o.value === "White") && node.selectedOptions?.some((o) => o.name === "Size" && o.value === "M"));
  assert.ok(whiteM, "the Sovereign Tee comes in White, M");
  const sticker = forSale("a-ok-machine-payable-sticker");
  await assertRefused([
    {
      label: "White asked, Red variant sent",
      request: () => post(order({}, { ...item, color: "white" } as never), credential("spt_clash")),
      error: new RegExp(`items\\[0\\]: variant .* is A-OK Sovereign Tee in Red, not "white"\\. For White, send variantId ${whiteM.id.replace(/[/]/g, "\\/")}\\.`),
    },
    {
      label: "a color the tee doesn't come in",
      request: () => post(order({}, { ...item, color: "Navy" } as never), credential("spt_clash")),
      error: /comes in Red, Yellow, White, Black; "Navy" isn't one of them/,
    },
    {
      label: "a color on the digital sticker",
      request: () => post({ items: [{ handle: "a-ok-machine-payable-sticker", variantId: sticker.variant.id, quantity: 1, color: "Black" }], email: "buyer@example.com" }, credential("spt_clash")),
      error: /has no color to choose: leave out items\[0\]\.color/,
    },
    { label: "a color that isn't text", request: () => post(order({}, { ...item, color: 7 } as never), credential("spt_clash")), error: /items\[0\]\.color must be a color name/ },
    { label: "a color on a dry run", request: () => post(order({ dry_run: true }, { ...item, color: "Navy" } as never)), error: /"Navy" isn't one of them/ },
  ]);
});

test("a currency other than USD is refused, not charged", async () => {
  await assertRefused(
    ["EUR", "CAD", "", 840, { code: "USD" }].map((currency) => ({
      label: JSON.stringify(currency),
      request: () => post(order({ currency }), credential("spt_currency")),
      error: /The shop charges in US dollars only/,
    }))
  );
});

test("a test guess sent as a header value or a test-like header name is refused, not charged", async () => {
  const headers: Array<Record<string, string>> = [
    { "X-Mode": "test" }, { "Mode": "Test" }, { "X-Payment-Mode": "sandbox" }, { "X-Env": "test" }, { "X-Environment": "testing" },
    { "X-Stripe-Mode": "test_mode" }, { Prefer: "dry-run" }, { Prefer: "return=minimal, dry-run" }, { Prefer: "test" },
    { Prefer: 'handling=strict; mode="test"' }, { "X-Test-Run": "1" }, { "X-Validate-Only": "true" }, { "X-Noop": "1" },
    { "X-Stripe-Livemode": "false" }, { "X-Simulation": "on" },
  ];
  await assertRefused(
    headers.map((header) => ({
      label: JSON.stringify(header),
      request: () => postRaw(JSON.stringify(order()), credential("spt_header"), "", header),
      error: /(Unknown header .*|looks like a test flag, but the shop reads none from headers: )send (the test flag as )?dry_run/,
    }))
  );
});

test("ordinary headers and a live mode still go through, and are charged", async () => {
  const headers: Array<Record<string, string>> = [
    { Prefer: "return=minimal" }, { Prefer: "respond-async, wait=10" }, { "Sec-Fetch-Mode": "cors" }, { "X-Mode": "live" },
    { "X-Env": "production" }, { "X-Vercel-Env": "preview" }, { "User-Agent": "test-harness-agent/1.0" },
    { "Idempotency-Key": "abc-123" }, { "X-Request-Id": "req_test_1" }, { "X-Vercel-Protection-Bypass": "secret" },
  ];
  for (let i = 0; i < headers.length; i++) {
    const header = headers[i];
    const response = await POST(postRaw(JSON.stringify(order({ email: `h${i}@example.com` })), credential(`spt_ordinary_${i}`), "", header));
    assert.equal(response.status, 200, `${JSON.stringify(header)}: ${JSON.stringify(await response.clone().json())}`);
  }
  assert.equal(stripe.charges, headers.length);
});

test("a query parameter outside the let-through list is still refused, even one that looks like a tag", async () => {
  await assertRefused(
    ["?utm_dry_run=1", "?utm=1", "?ref=hn", "?x-vercel-protection-bypass=s&mode=test"].map((query) => ({
      label: query,
      request: () => post(order(), credential("spt_query"), query),
      error: /Unknown query (flag|parameter)/,
    }))
  );
});

test("every utm_ tag is refused as #94 refuses it, whatever its value, with nothing charged", async () => {
  // A tag can't be told apart from a test label (utm_source=smoketest), so tags get #94's rule
  // unchanged: refused before any charge, like any other query parameter the purchase doesn't read.
  const queries = [
    // Guessed test flags.
    "?utm_test=1", "?utm_sandbox=1", "?utm_mock=1", "?UTM_TEST=1", "?utm_testmode=true", "?utm_live=0",
    "?utm_source_platform=x", "?utm_foo=1", "?utm_=1", "?utm_source=hn&utm_test=1",
    // Test-like values.
    "?utm_source=test", "?utm_campaign=dry-run", "?utm_medium=sandbox", "?utm_content=TEST_MODE", "?utm_term=no-charge",
    "?utm_source=test1", "?utm_source=testing123", "?utm_source=demo1", "?utm_source=qa", "?utm_source=staging",
    "?utm_campaign=testpurchase", "?utm_source=smoketest", "?utm_source=unittest", "?utm_source=qatest",
    "?utm_campaign=testcampaign", "?utm_source=dev", "?utm_source=preview", "?utm_source=internal",
    "?utm_source=hn&utm_source=test",
    // Ordinary values: refused the same way, as on #94. The agent sends the order without them.
    "?utm_source=hn&utm_medium=post&utm_campaign=show-hn&utm_term=shirt&utm_content=x01&utm_id=42",
    "?UTM_Source=newsletter", "?utm_source=chatgpt.com", "?utm_campaign=contest-winners", "?utm_source=",
  ];
  await assertRefused(
    queries.map((query) => ({
      label: query,
      request: () => post(order(), credential("spt_utm"), query),
      error: /Unknown query (flag|parameter)/,
    }))
  );
  // A tagged dry run is refused too, rather than read as a real request or a dry run.
  await assertRefused([
    { label: "dry run with utm_test", request: () => post(order({ dry_run: true }), undefined, "?utm_test=1"), error: /Unknown query (flag|parameter)s? "utm_test"/ },
    { label: "dry run with utm_source", request: () => post(order({ dry_run: true }), undefined, "?utm_source=hn"), error: /Unknown query parameters? "utm_source"/ },
  ]);
});

test("a header test flag whose name holds a test word among other words is refused, not charged", async () => {
  const headers: Array<Record<string, string>> = [
    { "X-Stripe-Test-Mode": "true" }, { "X-Testing-Mode": "1" }, { "X-Use-Sandbox": "1" }, { "X-Dry-Run": "1" },
    { "X-Testmode": "1" }, { "X-Sandbox-Mode": "on" }, { "X-Is-Test": "true" }, { "Stripe-Test-Mode": "true" },
    { "X-Live": "false" }, { "X-Live-Mode": "false" }, { "X-No-Charge": "1" }, { "X-Mock-Payment": "1" },
    { "X-Fake-Charge": "yes" }, { "X-Demo-Order": "1" }, { "X-Payment-Simulate": "1" }, { "X-Validate-Only": "1" },
    { "X-Stage": "test" }, { "X-Env": "sandbox" }, { "X-Payment-Env": "test-mode" }, { "X-Mode": "dry_run" },
  ];
  await assertRefused(
    headers.map((header) => ({
      label: JSON.stringify(header),
      request: () => postRaw(JSON.stringify(order()), credential("spt_header_words"), "", header),
      error: /(Unknown header .*|looks like a test flag, but the shop reads none from headers: )send (the test flag as )?dry_run/,
    }))
  );
});

test("headers that only contain a test word inside another word, or are neither a mode nor a flag, are still charged once each", async () => {
  const cases: Array<{ label: string; query?: string; header?: Record<string, string> }> = [
    { label: "a header holding test inside a word", header: { "X-Attestation": "abc" } },
    { label: "a value with test inside a word", header: { "X-Mode": "latest" } },
    { label: "a browser's fetch mode", header: { "Sec-Fetch-Mode": "no-cors" } },
    { label: "a test word in a header that is neither a mode nor a flag", header: { "X-Request-Id": "test-123" } },
  ];
  for (let i = 0; i < cases.length; i++) {
    const { label, query = "", header = {} } = cases[i];
    const response = await POST(postRaw(JSON.stringify(order({ email: `u${i}@example.com` })), credential(`spt_tag_ok_${i}`), query, header));
    assert.equal(response.status, 200, `${label}: ${JSON.stringify(await response.clone().json())}`);
    assert.equal(stripe.charges, i + 1, label);
  }
});

// --- US-only colors (app/lib/us-only.ts): the agent purchase keeps the store checkout's rule ---

/** A variant of this product in this color, for sale in size M. */
function inColor(handle: string, color: string) {
  const product = getProductByHandle(handle);
  assert.ok(product, `${handle} is in the catalog`);
  const variant = product.variants.edges
    .map((edge) => edge.node)
    .find(
      (node) =>
        node.availableForSale &&
        node.selectedOptions?.some((option) => option.name === "Color" && option.value === color) &&
        node.selectedOptions?.some((option) => option.name === "Size" && option.value === "M")
    );
  assert.ok(variant, `${handle} in ${color}, size M, is for sale`);
  return { handle, variantId: variant.id, size: "M" };
}

const canada = {
  name: "Test Buyer",
  address: { line1: "1 Test St", city: "Toronto", state: "ON", postal_code: "M5V 2T6", country: "CA" },
};

// The Drift hoodie's Yellow (Gildan 18500 Gold) is US-only; its Red reaches Canada in time.
const slowColor = inColor("a-ok-drift-hoodie", "Yellow");
const fastColor = inColor("a-ok-drift-hoodie", "Red");

test("US-only: a slow color sent to Canada is refused with the US-only note, nothing charged", async () => {
  for (const authorization of [undefined, credential("spt_canada")]) {
    const refused = await POST(post(order({ shipping: canada }, slowColor), authorization));
    assert.equal(refused.status, 400);
    const { error } = await refused.json();
    assert.match(error, /ships to US addresses only/);
    assert.match(error, /in Yellow/);
  }
  const dryRun = await POST(post(order({ shipping: canada, dry_run: true }, slowColor)));
  assert.equal(dryRun.status, 400);
  assert.match((await dryRun.json()).error, /ships to US addresses only/);
  assert.equal(stripe.calls, 0);
});

test("US-only: the same product in a color that reaches Canada ships there", async () => {
  const paid = await POST(post(order({ shipping: canada }, fastColor), credential("spt_canada_red")));
  assert.equal(paid.status, 200);
  assert.equal(stripe.charges, 1);
});

test("US-only: the slow color still ships to a US address", async () => {
  const paid = await POST(post(order({}, slowColor), credential("spt_us_yellow")));
  assert.equal(paid.status, 200);
  assert.equal(stripe.charges, 1);
});

// --- US-only colors with the optional item color: the color check never opens Canada to a slow color ---

test("US-only: a slow color named in the item, in any capitals, is still refused for Canada", async () => {
  for (const color of ["Yellow", "yellow"]) {
    const refused = await POST(post(order({ shipping: canada }, { ...slowColor, color }), credential(`spt_canada_${color}`)));
    assert.equal(refused.status, 400);
    assert.match((await refused.json()).error, /ships to US addresses only/);
  }
  assert.equal(stripe.calls, 0);
});

test("US-only: a slow color named on a fast color's variant is refused as a clash, nothing charged", async () => {
  const refused = await POST(post(order({ shipping: canada }, { ...fastColor, color: "Yellow" }), credential("spt_clash")));
  assert.equal(refused.status, 400);
  const { error } = await refused.json();
  assert.match(error, new RegExp(`send variantId ${slowColor.variantId}`));
  assert.equal(stripe.calls, 0);
});

test("US-only: a fast color named in the item ships to Canada", async () => {
  const paid = await POST(post(order({ shipping: canada }, { ...fastColor, color: "red" }), credential("spt_canada_red_named")));
  assert.equal(paid.status, 200);
  assert.equal(stripe.charges, 1);
});

// --- the state or province as its code ---

const inState = (state: string, country = "US") => ({ shipping: { ...address, address: { ...address.address, state, country } } });

test("state: a name in place of the two-letter code is refused before any charge, and the answer says what to send", async () => {
  for (const [state, country] of [["Texas", "US"], ["Tex.", "US"], ["US-TX", "US"], ["Ontario", "CA"], ["Québec", "CA"]]) {
    for (const [authorization, extra] of [[undefined, {}], [undefined, { dry_run: true }], [credential("spt_state"), {}]] as const) {
      const refused = await POST(post(order({ ...inState(state, country), ...extra }), authorization));
      assert.equal(refused.status, 400, state);
      assert.match((await refused.json()).error, /`shipping\.address\.state` must be the two-letter code .* not its name: "TX" for Texas, "ON" for Ontario/);
    }
  }
  assert.equal(stripe.calls, 0);
});

test("state: every state, DC, territory, military address and province is taken, in small letters too", async () => {
  const us =
    "AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC PR GU VI AS MP AA AE AP tx";
  const canada = "AB BC MB NB NL NS NT NU ON PE QC SK YT on";
  for (const [country, states] of [["US", us], ["CA", canada]]) {
    for (const state of states.split(" ")) {
      assert.equal((await POST(post(order({ ...inState(` ${state} `, country), dry_run: true })))).status, 200, `${country} ${state}`);
    }
  }
});

test("state: a download needs no address, so a state's name on one doesn't stop it", async () => {
  const sticker = forSale("a-ok-machine-payable-sticker");
  const item = { handle: "a-ok-machine-payable-sticker", variantId: sticker.variant.id };
  assert.equal((await POST(post(order({ ...inState("Texas"), dry_run: true }, item)))).status, 200);
});

test("state: small letters stay as sent in the order's id, so an order paid before is still found and not charged again", async () => {
  const idFor = async (state: string) =>
    (await (await POST(post(order({ ...inState(state), dry_run: true }), credential("spt_state")))).json()).payment.order_id;
  assert.notEqual(await idFor("tx"), await idFor("TX"));
  assert.equal(await idFor(" tx "), await idFor("tx"));
});

test("state: an order paid while a state's name was still taken is given back to a repeat, never refused into a second payment", async () => {
  const texas = order(inState("Texas"));
  for (const challengeId of [undefined, "pi_mpp_paid_before"]) {
    const pay = () => POST(post(texas, credential("spt_again", challengeId)));
    // Not paid before: refused, and the refusal comes only after a look for the order.
    store.lastAsked = "";
    assert.equal((await pay()).status, 400);
    const orderId = store.lastAsked;
    assert.match(orderId, /^mpp_/);

    // Paid before, on Stripe's record only, then in the order store only.
    const payment = { id: "pi_before", status: "succeeded", amount: 4000, currency: "usd", created: Math.floor(Date.now() / 1000) - 60, metadata: { orderId } };
    const kept = { orderId, paymentIntentId: "pi_before", amount: 4000, status: "completed", createdAt: new Date().toISOString() };
    for (const record of [() => stripe.paid.push(payment), () => store.orders.set(orderId, kept)]) {
      record();
      const again = await pay();
      assert.equal(again.status, 200);
      const body = await again.json();
      assert.deepEqual([body.orderId, body.paymentId, body.repeat], [orderId, "pi_before", true]);
      stripe.paid.length = 0;
      store.orders.clear();
    }
  }
  assert.equal(stripe.calls, 0);
});

test("state: while Stripe can't say whether the order was paid, a state's name isn't refused: the agent is told not to pay again", async (t) => {
  const down = async () => { throw new Error("no answer"); };
  t.mock.method(stripe.paymentIntents, "search", down);
  t.mock.method(stripe.paymentIntents, "list", async function* () { await down(); });
  const unclear = await POST(post(order(inState("Texas")), credential("spt_unread")));
  assert.equal(unclear.status, 503);
  assert.match((await unclear.json()).error, /Don't pay again/);
  assert.equal(stripe.calls, 0);
});
