import { afterEach, beforeEach, describe, it, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Stripe from "stripe";
import { NextRequest } from "next/server";
import { getProductByHandle } from "@/app/lib/catalog";
import { orderEmailDeliveryLine, thankYouDeliverySteps } from "@/app/lib/delivery-time";
import { fetchOrderShipsTo, ORDER_LOOKUP_PATH } from "@/app/lib/order-ships-to";
import { isUsOnly } from "@/app/lib/us-only";
import { paidAtStripe, standInPayment } from "./support/good-payment";

/*
 * The shop's own thank-you page and the agent order email name the US delivery time alone for an
 * order that could only ship to the US (app/lib/us-only.ts), as the monthly-deal thank-you page and
 * the note above Stripe's Pay button already do. Every other order reads exactly as before.
 */

const read = (file: string) => readFileSync(file, "utf8");
const CHECKOUT_REF = "cs_test_a1B2c3D4e5F6g7H8i9J0k1L2m3";
const AGENT_REF = "pi_3Q9x8Y7w6V5u4T3s2R1q0P9o";

test("the thank-you steps and email line name the US time alone for a US-only order", () => {
  assert.deepEqual(thankYouDeliverySteps(undefined, ["US"]), [
    "We place your order with our print partner within 1-2 business days",
    "From then, delivery takes about 7-10 business days in the US, printing or embroidery included",
  ]);
  assert.equal(
    orderEmailDeliveryLine(undefined, ["US"]),
    "Your items are made to order. We place your order with our print partner within 1-2 business days; from then, delivery takes about 7-10 business days in the US. In all, allow up to 12 business days in the US."
  );
  for (const placing of [0, 1, 2, 3]) {
    const usOnly = [...thankYouDeliverySteps(placing, ["US"]), orderEmailDeliveryLine(placing, ["US"])].join(" ");
    assert.doesNotMatch(usOnly, /Canada/, `placing ${placing}`);
    assert.match(usOnly, /in the US/, `placing ${placing}`);
  }
});

test("a two-country order reads exactly as before, however its countries are given", () => {
  for (const placing of [undefined, 0, 1, 2, 3]) {
    const before = { steps: thankYouDeliverySteps(placing), email: orderEmailDeliveryLine(placing) };
    for (const countries of [["US", "CA"], ["CA", "US"], [], ["MX"]]) {
      assert.deepEqual(thankYouDeliverySteps(placing, countries), before.steps, `${placing} ${countries}`);
      assert.equal(orderEmailDeliveryLine(placing, countries), before.email, `${placing} ${countries}`);
    }
  }
  assert.match(thankYouDeliverySteps().join(" "), /7-10 business days in the US and 6-9 in Canada/);
});

describe("the thank-you page learns where the order could ship", () => {
  const answer = (status: number, body: unknown) => async () =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

  it("asks the order lookup, with the reference in the body, and reads its shipsTo", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const shipsTo = await fetchOrderShipsTo(CHECKOUT_REF, async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ order: { lines: [], shipsTo: ["US"] } }), { status: 200 });
    });
    assert.deepEqual(shipsTo, ["US"]);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, ORDER_LOOKUP_PATH);
    assert.equal(calls[0].init?.method, "POST");
    assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { ref: CHECKOUT_REF });
    assert.ok(!calls[0].url.includes(CHECKOUT_REF), "the reference stays out of the address");
  });

  it("keeps the shop's country order and drops countries it doesn't know", async () => {
    assert.deepEqual(await fetchOrderShipsTo(CHECKOUT_REF, answer(200, { order: { shipsTo: ["CA", "US"] } })), ["US", "CA"]);
    assert.deepEqual(await fetchOrderShipsTo(CHECKOUT_REF, answer(200, { order: { shipsTo: ["US", "XX"] } })), ["US"]);
  });

  it("gives null, so the page names both countries, on any failure or odd answer", async () => {
    for (const [status, body] of [
      [404, { error: "Order not found" }],
      [429, { error: "Too many lookups" }],
      [502, { error: "Order lookup unavailable" }],
      [200, {}],
      [200, { order: { shipsTo: "US" } }],
      [200, { order: { shipsTo: [] } }],
      [200, { order: { shipsTo: ["XX"] } }],
      [200, null],
    ] as const) {
      assert.equal(await fetchOrderShipsTo(CHECKOUT_REF, answer(status, body)), null, `${status} ${JSON.stringify(body)}`);
    }
    assert.equal(await fetchOrderShipsTo(CHECKOUT_REF, async () => { throw new Error("offline"); }), null);
    assert.equal(await fetchOrderShipsTo(CHECKOUT_REF, async () => new Response("not json", { status: 200 })), null);
  });

  it("asks nothing for a reference that has no lookup", async () => {
    let asked = 0;
    const count = async () => {
      asked += 1;
      return new Response("{}", { status: 200 });
    };
    for (const ref of [null, undefined, "", AGENT_REF, "nonsense", "cs_test_1", `${CHECKOUT_REF}/../x`]) {
      assert.equal(await fetchOrderShipsTo(ref, count), null, String(ref));
    }
    assert.equal(asked, 0);
  });

  it("is what the page passes to the delivery steps", () => {
    const page = read("app/checkout/success/page.tsx");
    assert.ok(page.includes("fetchOrderDelivery(sessionId)"));
    assert.ok(page.includes("...thankYouDeliverySteps(placingDays ?? undefined, shipsTo ?? SHIPPING_COUNTRIES)"));
    assert.ok(page.includes("nextSteps(shipsTo, placingDays, downloadsOnly, receipt).map("));
  });
});

/** A catalog variant of this product in this colour. */
function variantIn(handle: string, color: string): string {
  const product = getProductByHandle(handle, { includeArchived: true });
  const variant = product?.variants.edges.find((edge) =>
    edge.node.selectedOptions?.some((option) => option.name.toLowerCase() === "color" && option.value === color)
  )?.node;
  assert.ok(variant, `${handle} should sell ${color}`);
  return variant.id;
}

describe("the email to an agent buyer names the countries its cart could ship to", () => {
  const WEBHOOK_SECRET = "whsec_test_us_only_email";
  const savedEnv = { ...process.env };
  const savedFetch = globalThis.fetch;
  let emails: Array<{ to: unknown; text: string; html: string }>;
  let orderNumber = 0;

  beforeEach(() => {
    process.env.STRIPE_SECRET_KEY = "sk_test_us_only_email";
    standInPayment();
    process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET;
    process.env.RESEND_API_KEY = "re_test_us_only_email";
    process.env.ORDER_NOTIFICATION_EMAIL = "owner@example.com";
    delete process.env.STRIPE_WEBHOOK_SECRET_1;
    delete process.env.STRIPE_WEBHOOK_SECRET_2;
    delete process.env.REDIS_URL;
    delete process.env.PRINTFUL_API_TOKEN;
    emails = [];
    globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
      assert.equal(String(url), "https://api.resend.com/emails", "only Resend should be called");
      emails.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ id: "email_1" }), { status: 200 });
    }) as typeof fetch;
  });

  afterEach(() => {
    process.env = { ...savedEnv };
    globalThis.fetch = savedFetch;
  });

  /** Sends a paid agent order through the webhook and returns the buyer's email. */
  async function buyerEmail(items: Array<{ handle: string; variantId: string }>) {
    orderNumber += 1;
    const paymentIntent = {
      id: `pi_us_only_email_${orderNumber}`,
      object: "payment_intent",
      amount: 3600,
      created: Math.floor(Date.now() / 1000),
      livemode: false,
      receipt_email: "buyer@example.com",
      metadata: {
        source: "mpp-agent",
        agentId: "test-agent",
        customerEmail: "buyer@example.com",
        items: JSON.stringify(items.map((item) => ({ ...item, quantity: 1, size: "M" }))),
      },
      shipping: {
        name: "Test Buyer",
        phone: null,
        address: { line1: "1 Test Street", line2: null, city: "Testville", state: "OR", postal_code: "97403", country: "US" },
      },
    };
    const payload = JSON.stringify({
      id: `evt_us_only_email_${orderNumber}`,
      object: "event",
      type: "payment_intent.succeeded",
      created: Math.floor(Date.now() / 1000),
      data: { object: paidAtStripe(paymentIntent) },
    });
    const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
    const request = new NextRequest("https://a-ok.ai/api/stripe/webhook", {
      method: "POST",
      body: payload,
      headers: { "stripe-signature": signature, "content-type": "application/json" },
    });

    const { POST } = await import("../app/api/stripe/webhook/route");
    const quiet = console.log;
    console.log = () => {};
    try {
      assert.equal((await POST(request)).status, 200);
    } finally {
      console.log = quiet;
    }
    const buyer = emails.find((email) => email.to === "buyer@example.com");
    assert.ok(buyer, "the buyer gets a confirmation");
    return buyer;
  }

  const US_ONLY_LINE = orderEmailDeliveryLine(undefined, ["US"]);
  const BOTH_LINE = orderEmailDeliveryLine();

  it("a product sold to the US only: the US time alone", async () => {
    assert.ok(isUsOnly("a-ok-caps-lock-tee"));
    const buyer = await buyerEmail([{ handle: "a-ok-caps-lock-tee", variantId: variantIn("a-ok-caps-lock-tee", "All-over") }]);
    assert.ok(buyer.text.includes(US_ONLY_LINE), buyer.text);
    assert.ok(buyer.html.includes(`<p>${US_ONLY_LINE}</p>`), buyer.html);
    assert.doesNotMatch(buyer.text, /Canada/);
    assert.doesNotMatch(buyer.html, /Canada/);
  });

  it("a colour sold to the US only: the US time alone; the same tee in another colour: both, as before", async () => {
    assert.ok(isUsOnly("hallucination-club-2026-edition", "Oat"));
    assert.ok(!isUsOnly("hallucination-club-2026-edition", "Navy"));
    const oat = await buyerEmail([{ handle: "hallucination-club-2026-edition", variantId: variantIn("hallucination-club-2026-edition", "Oat") }]);
    assert.ok(oat.text.includes(US_ONLY_LINE), oat.text);
    assert.doesNotMatch(oat.text, /Canada/);

    emails = [];
    const navy = await buyerEmail([{ handle: "hallucination-club-2026-edition", variantId: variantIn("hallucination-club-2026-edition", "Navy") }]);
    assert.ok(navy.text.includes(BOTH_LINE), navy.text);
    assert.ok(navy.html.includes(`<p>${BOTH_LINE}</p>`), navy.html);
  });

  it("a cart mixing a US-only item with one that reaches Canada: the US time alone", async () => {
    const buyer = await buyerEmail([
      { handle: "hallucination-club-2026-edition", variantId: variantIn("hallucination-club-2026-edition", "Navy") },
      { handle: "a-ok-caps-lock-tee", variantId: variantIn("a-ok-caps-lock-tee", "All-over") },
    ]);
    assert.ok(buyer.text.includes(US_ONLY_LINE), buyer.text);
    assert.doesNotMatch(buyer.text, /Canada/);
  });

  it("an item the catalog doesn't know: both countries, as before", async () => {
    const buyer = await buyerEmail([{ handle: "a-test-tee", variantId: "gid://a-ok/ProductVariant/1" }]);
    assert.ok(buyer.text.includes(BOTH_LINE), buyer.text);
  });
});
