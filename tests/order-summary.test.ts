import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type Stripe from "stripe";
import { MONTHLY_DEAL, monthlyDealVariantId } from "@/app/lib/monthly-deal";
import { LOOKUPS_PER_ADDRESS, giftCardLookupAllowed } from "@/app/lib/gift-card-limit";
import { answerOrderSummary, loadOrderSummary } from "@/app/lib/order-summary";

/*
 * The monthly-deal thank-you page asks POST /api/monthly-deals/checkout-session for its order.
 * Anyone who has, or guesses, an order reference can ask, so these checks hold the lookup to:
 * it answers only for a paid Checkout Session that isn't refunded in full or cancelled; its answer
 * holds the items, sizes, colours and amounts and nothing about the buyer; an unknown, unpaid or
 * refunded order all get the same "not found"; it counts against the gift card's lookup limit
 * before Stripe is asked; and neither the route nor the page reads or shows the buyer's details,
 * or puts the reference in an address.
 */

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

const SESSION_ID = "cs_live_a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0";
const OTHER_ID = "cs_live_z9Y8x7W6v5U4t3S2r1Q0p9O8n7M6l5K4j3I2h1G0";
const PI_ID = "pi_3QabcDEFghiJKLmnoPQRstu1";

// What the buyer typed in at checkout. None of it may reach the answer.
const PRIVATE = {
  name: "Jordan Privatename",
  email: "jordan.private@example.com",
  phone: "+15550001234",
  line1: "742 Secret Lane",
  city: "Hiddenville",
  postal: "90210",
};

const LINE_ITEMS = [
  {
    id: "li_1",
    object: "item",
    description: `${MONTHLY_DEAL.title} - Navy / M`,
    quantity: 2,
    amount_total: 10000,
    amount_subtotal: 10000,
    price: { product: { id: "prod_x", metadata: { size: "M", color: "Navy", variantId: monthlyDealVariantId("M", "Navy"), sku: "" } } },
  },
] as unknown as Stripe.LineItem[];

function charge(overrides: Record<string, unknown> = {}) {
  return { id: "ch_1", amount: 10999, amount_refunded: 0, refunded: false, ...overrides };
}

function paidSession(overrides: Record<string, unknown> = {}): Stripe.Checkout.Session {
  return {
    id: SESSION_ID,
    object: "checkout.session",
    status: "complete",
    payment_status: "paid",
    currency: "usd",
    amount_subtotal: 10000,
    amount_total: 10999,
    total_details: { amount_shipping: 999, amount_tax: 0, amount_discount: 0 },
    payment_intent: { id: PI_ID, status: "succeeded", latest_charge: charge() },
    // The deal hoodie's checkout offers the US only (app/lib/us-only.ts).
    shipping_address_collection: { allowed_countries: ["US"] },
    customer_email: PRIVATE.email,
    customer_details: { name: PRIVATE.name, email: PRIVATE.email, phone: PRIVATE.phone },
    collected_information: {
      shipping_details: {
        name: PRIVATE.name,
        address: { line1: PRIVATE.line1, city: PRIVATE.city, postal_code: PRIVATE.postal, country: "US" },
      },
    },
    ...overrides,
  } as unknown as Stripe.Checkout.Session;
}

/** A stand-in for the Stripe client that knows one order, or none, or is down. */
function fakeStripe(session?: Stripe.Checkout.Session, options: { down?: boolean } = {}) {
  const calls: string[] = [];
  const expands: string[][] = [];
  return {
    calls,
    expands,
    checkout: {
      sessions: {
        retrieve: async (id: string, params?: { expand?: string[] }) => {
          calls.push(`session:${id}`);
          expands.push(params?.expand ?? []);
          if (options.down) throw new Error(`Stripe is down while reading ${id}`);
          if (session && id === session.id) return session;
          throw Object.assign(new Error("No such checkout.session"), { code: "resource_missing", statusCode: 404 });
        },
        listLineItems: async (id: string) => {
          calls.push(`lines:${id}`);
          return { data: LINE_ITEMS, has_more: false };
        },
      },
    },
  };
}

const allow = async () => true;
const headers = new Headers({ "x-real-ip": "1.2.3.4" });

function assertNothingPrivate(value: unknown) {
  const json = JSON.stringify(value);
  for (const secret of [...Object.values(PRIVATE), PI_ID, "ch_1"]) {
    assert.ok(!json.includes(secret), `the answer carries ${secret}: ${json}`);
  }
  assert.doesNotMatch(json, /email|address|phone|customer|shipping_details|payment_intent|"name":"Jordan/i);
}

test("a paid order answers with its items, sizes, colours and amounts, and nothing about the buyer", async () => {
  const stripe = fakeStripe(paidSession());
  const answer = await answerOrderSummary({ ref: SESSION_ID }, headers, { stripe, lookupAllowed: allow });
  assert.equal(answer.status, 200);
  assert.deepEqual(answer.body, {
    order: {
      lines: [{ name: MONTHLY_DEAL.title, size: "M", color: "Navy", quantity: 2, amountTotal: 10000 }],
      currency: "usd",
      amountSubtotal: 10000,
      amountShipping: 999,
      amountTax: 0,
      amountDiscount: 0,
      pairPrices: false,
      amountTotal: 10999,
      shipsTo: ["US"],
      express: false,
      // The monthly deal is always placed by hand (app/lib/placing-days.ts).
      placingDays: 2,
      // Nothing in it is a download (app/lib/downloads.ts).
      downloads: [],
      downloadsOnly: false,
    },
  });
  assertNothingPrivate(answer.body);
  // The refund check reads the payment and its charge in the same call as the session.
  assert.deepEqual(stripe.expands[0], ["payment_intent.latest_charge", "shipping_cost.shipping_rate"]);
});

test("an unpaid, unfinished, refunded, cancelled or missing order gets the same not found", async () => {
  const cases: Array<[string, Stripe.Checkout.Session | undefined]> = [
    ["unpaid", paidSession({ payment_status: "unpaid" })],
    ["still open", paidSession({ status: "open", payment_status: "unpaid" })],
    ["expired", paidSession({ status: "expired", payment_status: "unpaid" })],
    ["refunded in full", paidSession({ payment_intent: { id: PI_ID, status: "succeeded", latest_charge: charge({ refunded: true, amount_refunded: 10999 }) } })],
    ["refunded by amount", paidSession({ payment_intent: { id: PI_ID, status: "succeeded", latest_charge: charge({ amount_refunded: 10999 }) } })],
    ["cancelled", paidSession({ payment_intent: { id: PI_ID, status: "canceled", latest_charge: null } })],
    ["missing", undefined],
  ];
  for (const [label, session] of cases) {
    const stripe = fakeStripe(session);
    assert.equal(await loadOrderSummary(stripe, SESSION_ID), null, `${label} order got a summary`);
    const answer = await answerOrderSummary({ ref: SESSION_ID }, headers, { stripe, lookupAllowed: allow });
    assert.deepEqual(answer, { status: 404, body: { error: "Order not found" } }, `${label} order`);
    assert.ok(!stripe.calls.includes(`lines:${SESSION_ID}`), `${label} order's lines were read`);
  }
});

test("a partly refunded order still shows, since some of it is still coming", async () => {
  const session = paidSession({ payment_intent: { id: PI_ID, status: "succeeded", latest_charge: charge({ amount_refunded: 5000 }) } });
  const answer = await answerOrderSummary({ ref: SESSION_ID }, headers, { stripe: fakeStripe(session), lookupAllowed: allow });
  assert.equal(answer.status, 200);
});

test("another order's reference doesn't open this one", async () => {
  const answer = await answerOrderSummary({ ref: OTHER_ID }, headers, { stripe: fakeStripe(paidSession()), lookupAllowed: allow });
  assert.equal(answer.status, 404);
});

test("a malformed reference, or an agent's payment id, is refused before anything is counted or asked", async () => {
  for (const body of [null, "x", {}, { ref: "" }, { ref: "1001" }, { ref: "cs_live_short" }, { ref: PI_ID }, { ref: `${SESSION_ID}/../x` }, { session_id: SESSION_ID }]) {
    const stripe = fakeStripe(paidSession());
    let counted = 0;
    const answer = await answerOrderSummary(body, headers, {
      stripe,
      lookupAllowed: async () => {
        counted += 1;
        return true;
      },
    });
    assert.equal(answer.status, 400, JSON.stringify(body));
    assert.equal(counted, 0);
    assert.deepEqual(stripe.calls, []);
  }
});

test("lookups share the gift card's limit, checked before Stripe is asked", async () => {
  // The gift card limit itself, with an in-memory counter in place of Redis.
  const counts = new Map<string, number>();
  const take = async (key: string, limit: number) => {
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    return count <= limit;
  };
  const lookupAllowed = (h: { get(name: string): string | null }) => giftCardLookupAllowed(h, take);
  const stripe = fakeStripe(paidSession());

  for (let visit = 0; visit < LOOKUPS_PER_ADDRESS; visit += 1) {
    const answer = await answerOrderSummary({ ref: SESSION_ID }, headers, { stripe, lookupAllowed });
    assert.equal(answer.status, 200);
  }
  const asked = stripe.calls.length;
  const stopped = await answerOrderSummary({ ref: SESSION_ID }, headers, { stripe, lookupAllowed });
  assert.deepEqual(stopped, { status: 429, body: { error: "Too many lookups" } });
  assert.equal(stripe.calls.length, asked, "Stripe was asked after the limit");
  // An unknown reference is stopped the same way, so the limit says nothing about which orders exist.
  assert.equal((await answerOrderSummary({ ref: OTHER_ID }, headers, { stripe, lookupAllowed })).status, 429);
  // The count is the gift card's own: it uses the same keys.
  assert.ok(Array.from(counts.keys()).some((key) => key.startsWith("giftcard:ip:")));
  // Another visitor isn't stopped.
  const elsewhere = new Headers({ "x-real-ip": "5.6.7.8" });
  assert.equal((await answerOrderSummary({ ref: SESSION_ID }, elsewhere, { stripe, lookupAllowed })).status, 200);
});

test("when Stripe fails, the answer says only that the lookup is unavailable", async () => {
  const logged: unknown[] = [];
  const answer = await answerOrderSummary({ ref: SESSION_ID }, headers, {
    stripe: fakeStripe(paidSession(), { down: true }),
    lookupAllowed: allow,
    logError: (error) => logged.push(error),
  });
  assert.deepEqual(answer, { status: 502, body: { error: "Order lookup unavailable" } });
  assert.equal(logged.length, 1);
  const noStripe = await answerOrderSummary({ ref: SESSION_ID }, headers, { stripe: null, lookupAllowed: allow });
  assert.equal(noStripe.status, 503);
});

test("the route answers only through the summary, by POST, never cached, and counts against the limit", () => {
  const route = read("app/api/monthly-deals/checkout-session/route.ts");
  assert.match(route, /export async function POST\(/);
  assert.doesNotMatch(route, /export async function GET\(/, "the reference would sit in the address and request logs");
  assert.match(route, /answerOrderSummary\(/);
  assert.match(route, /lookupAllowed: giftCardLookupAllowed/);
  assert.match(route, /"Cache-Control": "private, no-store"/);
  assert.doesNotMatch(route, /sessions\.retrieve|NextResponse\.json\(session\)|customer|shipping|searchParams/);
});

test("the thank-you page shows no email, name or address, and sends the reference only in the body", () => {
  const page = read("app/monthly-deals/success/page.tsx");
  assert.doesNotMatch(page, /customer_details|shipping_details|\.email\b|SHIPPING TO|address\./);
  assert.doesNotMatch(page, /checkout-session\?/, "the reference would sit in the lookup's address");
  assert.match(page, /fetch\("\/api\/monthly-deals\/checkout-session", \{\s*method: "POST"/);
  assert.match(page, /body: JSON\.stringify\(\{ ref: sessionId \}\)/);
  // The privacy work on the thank-you pages stays: the gift card link is checked, the console gets no order details.
  assert.match(page, /isOrderRef\(sessionId\) &&/);
  assert.doesNotMatch(page, /console\.(log|error)\([^)]*(session|data)/i);
});

test("the thank-you page shows what a code took off, between the subtotal and the total it leads to", async () => {
  const total_details = { amount_shipping: 0, amount_tax: 0, amount_discount: 2500 };
  const session = paidSession({ amount_subtotal: 10000, amount_total: 7500, total_details });
  const order = await loadOrderSummary(fakeStripe(session), SESSION_ID);
  assert.ok(order);
  assert.equal(order.amountDiscount, 2500);
  assert.equal(order.amountSubtotal - order.amountDiscount + order.amountShipping + order.amountTax, order.amountTotal);
  const page = read("app/monthly-deals/success/page.tsx");
  assert.match(page, /<span>Subtotal:<\/span>[\s\S]*sessionData\.amountDiscount > 0 && \([\s\S]*−\{money\(sessionData\.amountDiscount\)\}[\s\S]*TOTAL PAID:/);
});

test("the answer names the countries the order's checkout offered, so a US-only order reads no Canada time", async () => {
  const cases: Array<[string, unknown, string[]]> = [
    ["the deal, US only", { allowed_countries: ["US"] }, ["US"]],
    ["a cart without the deal", { allowed_countries: ["CA", "US"] }, ["US", "CA"]],
    ["no setting on the session", null, ["US", "CA"]],
    // France: no setting for it (the UK, Netherlands, Germany and Norway each have one: app/lib/europe.ts).
    ["only countries we don't ship to", { allowed_countries: ["FR"] }, ["US", "CA"]],
  ];
  for (const [label, setting, shipsTo] of cases) {
    const order = await loadOrderSummary(fakeStripe(paidSession({ shipping_address_collection: setting })), SESSION_ID);
    assert.ok(order, label);
    assert.deepEqual(order.shipsTo, shipsTo, label);
  }
  // The thank-you page gives its delivery line the order's countries, never a fixed list.
  const page = read("app/monthly-deals/success/page.tsx");
  assert.ok(page.includes("{deliveryTime(sessionData.placingDays, sessionData.shipsTo)}"));
  assert.doesNotMatch(page, /Canada/);
});
