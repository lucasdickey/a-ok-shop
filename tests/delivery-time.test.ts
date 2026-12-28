import { afterEach, beforeEach, describe, it, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import Stripe from "stripe";
import { NextRequest } from "next/server";
import { AGENTS_DELIVERY_LINES } from "@/app/lib/agents-page";
import { PLACING_BUSINESS_DAYS, SLOWEST_BUSINESS_DAYS } from "@/app/lib/christmas-delivery";
import {
  agentDeliveryLines,
  checkoutDeliveryNote,
  deliveryTime,
  FASTEST_BUSINESS_DAYS,
  longestBusinessDays,
  orderEmailDeliveryLine,
  thankYouDeliverySteps,
} from "@/app/lib/delivery-time";
import { TEAM_DELIVERY_LINES } from "@/app/lib/team-orders";
import { paidAtStripe, standInPayment } from "./support/good-payment";

/** Every delivery line a buyer reads, at a given wait before the order is placed with Printful. */
function everyLine(placingDays: number): string[] {
  return [
    checkoutDeliveryNote(placingDays),
    orderEmailDeliveryLine(placingDays),
    ...thankYouDeliverySteps(placingDays),
    ...agentDeliveryLines(placingDays),
  ];
}

test("today, with orders placed by hand, every line includes the wait and the sum is done for the buyer", () => {
  assert.equal(PLACING_BUSINESS_DAYS, 2, "the placing wait changed: check the wording below still reads well");
  assert.equal(
    checkoutDeliveryNote(),
    "Made to order. We place your order with our print partner within 1-2 business days; from then, delivery takes about 7-10 business days in the US and 6-10 in Canada. In all, allow up to 12 business days in the US and 12 in Canada."
  );
  assert.equal(
    orderEmailDeliveryLine(),
    "Your items are made to order. We place your order with our print partner within 1-2 business days; from then, delivery takes about 7-10 business days in the US and 6-10 in Canada. In all, allow up to 12 business days in the US and 12 in Canada."
  );
  assert.deepEqual(thankYouDeliverySteps(), [
    "We place your order with our print partner within 1-2 business days",
    "From then, delivery takes about 7-10 business days in the US and 6-10 in Canada, printing or embroidery included",
  ]);
  assert.deepEqual(AGENTS_DELIVERY_LINES, [
    "Each piece is made for your order. We place it with our print partner within 1-2 business days.",
    "From then, delivery takes about 7-10 business days in the US and 6-10 in Canada, printing or embroidery included.",
  ]);
  assert.equal(TEAM_DELIVERY_LINES, AGENTS_DELIVERY_LINES);
});

test("the total is the placing wait plus Printful's slowest time, as the Christmas order-by sums count it", () => {
  assert.deepEqual(FASTEST_BUSINESS_DAYS, { US: 7, CA: 6 });
  assert.deepEqual(SLOWEST_BUSINESS_DAYS, { US: 10, CA: 10 });
  for (const placing of [0, 1, 2, 3]) {
    assert.equal(longestBusinessDays("US", placing), placing + SLOWEST_BUSINESS_DAYS.US);
    assert.equal(longestBusinessDays("CA", placing), placing + SLOWEST_BUSINESS_DAYS.CA);
  }
  assert.match(deliveryTime(), /up to 12 business days in the US and 12 in Canada/);
});

test("once orders reach Printful on their own, setting the wait to 0 drops it from every line at once", () => {
  for (const line of everyLine(0)) assert.doesNotMatch(line, /place|In all|1-2/, line);
  for (const text of [checkoutDeliveryNote(0), orderEmailDeliveryLine(0), thankYouDeliverySteps(0).join(" "), agentDeliveryLines(0).join(" ")]) {
    assert.match(text, /7-10 business days in the US and 6-10 in Canada/, text);
  }
  // The checkout note goes back to exactly what it said before the wait was added.
  assert.equal(
    checkoutDeliveryNote(0),
    "Made to order. Delivery takes about 7-10 business days in the US and 6-10 in Canada."
  );
  assert.equal(
    orderEmailDeliveryLine(0),
    "Your items are made to order. Delivery takes about 7-10 business days in the US and 6-10 in Canada."
  );
});

test("every line follows the shared wait: one day reads as one day, and the sum moves with it", () => {
  for (const line of [checkoutDeliveryNote(1), orderEmailDeliveryLine(1), thankYouDeliverySteps(1)[0], agentDeliveryLines(1)[0]]) {
    assert.match(line, /within 1 business day\b/, line);
    assert.doesNotMatch(line, /1-1|1-2/, line);
  }
  assert.match(checkoutDeliveryNote(1), /allow up to 11 business days in the US and 11 in Canada/);
  assert.match(orderEmailDeliveryLine(3), /within 1-3 business days.*up to 13 business days in the US and 13 in Canada/);
});

test("an order that ships to the US only reads the US time alone, and nothing about Canada", () => {
  assert.equal(
    checkoutDeliveryNote(undefined, ["US"]),
    "Made to order. We place your order with our print partner within 1-2 business days; from then, delivery takes about 7-10 business days in the US. In all, allow up to 12 business days in the US."
  );
  assert.equal(
    deliveryTime(undefined, ["US"]),
    "We place your order with our print partner within 1-2 business days; from then, delivery takes about 7-10 business days in the US. In all, allow up to 12 business days in the US."
  );
  for (const placing of [0, 1, 2, 3]) {
    for (const text of [deliveryTime(placing, ["US"]), checkoutDeliveryNote(placing, ["US"])]) {
      assert.doesNotMatch(text, /Canada|\bCA\b/, text);
      assert.match(text, new RegExp(`${FASTEST_BUSINESS_DAYS.US}-${SLOWEST_BUSINESS_DAYS.US} business days in the US`), text);
    }
    if (placing > 0) {
      assert.match(deliveryTime(placing, ["US"]), new RegExp(`allow up to ${placing + SLOWEST_BUSINESS_DAYS.US} business days in the US\\.$`));
    }
  }
  assert.equal(deliveryTime(0, ["US"]), "Delivery takes about 7-10 business days in the US.");
});

test("the countries default to both, come out in the usual order, and an empty or unknown list names both", () => {
  assert.equal(deliveryTime(undefined, ["US", "CA"]), deliveryTime());
  assert.equal(deliveryTime(undefined, ["CA", "US"]), deliveryTime());
  assert.equal(deliveryTime(undefined, []), deliveryTime());
  // France: a country the shop has no setting for (the UK, Netherlands, Germany and Norway each have one: app/lib/europe.ts).
  assert.equal(deliveryTime(undefined, ["FR"]), deliveryTime());
  assert.equal(checkoutDeliveryNote(undefined, ["US", "CA"]), checkoutDeliveryNote());
  assert.equal(deliveryTime(0, ["CA"]), "Delivery takes about 6-10 business days in Canada.");
});

test("the checkout note fits Stripe's 1200-character limit for custom text", () => {
  for (const placing of [0, 1, 2, 5]) assert.ok(checkoutDeliveryNote(placing).length <= 1200);
});

/** Files under app/, for the check that no delivery time is typed out by hand. */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(name) ? [full] : [];
  });
}

test("no delivery line types its own time: each reads app/lib/delivery-time.ts", () => {
  // The Christmas file names the figure in a comment; the US-only list records Printful's slower times
  // for colours not sold to Canada.
  const allowed = new Set([
    "app/lib/christmas-delivery.ts",
    "app/lib/delivery-time.ts",
    "app/lib/us-only.ts",
    // Like the US-only list, the Europe settings record Printful's times there (and why some pieces can't go).
    "app/lib/europe.ts",
  ]);
  const typed = sourceFiles("app")
    .map((file) => file.split(path.sep).join("/"))
    .filter((file) => !allowed.has(file))
    .filter((file) => /\d+-\d+ business days|6-10 in Canada/.test(readFileSync(file, "utf8")));
  assert.deepEqual(typed, []);

  const uses: Array<[string, string]> = [
    // A cart of downloads alone has nothing to deliver, so its line says where the link comes instead.
    ["app/lib/store-checkout.ts", "message: downloadsOnly ? DOWNLOAD_CHECKOUT_NOTE : checkoutDeliveryNote(placingDays, shippingCountries, expressOrder)"],
    ["app/api/stripe/webhook/route.ts", 'lines.push("", orderEmailDeliveryLine(orderData.placingDays, orderData.shipsTo));'],
    ["app/api/stripe/webhook/route.ts", "<p>${orderEmailDeliveryLine(orderData.placingDays, orderData.shipsTo)}</p>"],
    ["app/checkout/success/page.tsx", "...thankYouDeliverySteps(placingDays ?? undefined, shipsTo ?? SHIPPING_COUNTRIES)"],
    ["app/monthly-deals/success/page.tsx", "{deliveryTime(sessionData.placingDays, sessionData.shipsTo)}"],
    ["app/lib/agents-page.ts", "AGENTS_DELIVERY_LINES: readonly string[] = agentDeliveryLines(placingBusinessDays())"],
    ["app/shipping/page.tsx", "{deliveryTime(placingDays)}"],
    // Express keeps the placing wait whatever the settings (app/lib/placing-days.ts).
    ["app/shipping/page.tsx", "{expressDeliveryTime(EXPRESS_PLACING_BUSINESS_DAYS)}"],
  ];
  for (const [file, use] of uses) assert.ok(readFileSync(file, "utf8").includes(use), `${file} should use ${use}`);
});

test("the Terms give the same delivery time as checkout, from deliveryTime()", () => {
  // A change to the figures in app/lib/delivery-time.ts changes the Terms' wording too, so move the
  // Terms' last-updated line in the same change.
  const terms = readFileSync("app/terms/page.tsx", "utf8");
  assert.ok(terms.includes('<p className="mb-4">{deliveryTime()}</p>'), "app/terms/page.tsx should use deliveryTime()");
});

describe("the email to an agent buyer", () => {
  const WEBHOOK_SECRET = "whsec_test_delivery_time";
  const savedEnv = { ...process.env };
  const savedFetch = globalThis.fetch;
  let emails: Array<{ to: unknown; text: string; html: string }>;

  beforeEach(() => {
    process.env.STRIPE_SECRET_KEY = "sk_test_delivery_time";
    standInPayment();
    process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET;
    process.env.RESEND_API_KEY = "re_test_delivery_time";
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

  it("states the wait to place the order and the total, in the text and the HTML", async () => {
    const paymentIntent = {
      id: "pi_delivery_time_1",
      object: "payment_intent",
      amount: 3600,
      created: Math.floor(Date.now() / 1000),
      livemode: false,
      receipt_email: "buyer@example.com",
      metadata: {
        source: "mpp-agent",
        agentId: "test-agent",
        customerEmail: "buyer@example.com",
        items: JSON.stringify([{ handle: "a-test-tee", variantId: "gid://a-ok/ProductVariant/1", quantity: 1, size: "M" }]),
      },
      shipping: {
        name: "Test Buyer",
        phone: null,
        address: { line1: "1 Test Street", line2: null, city: "Testville", state: "OR", postal_code: "97403", country: "US" },
      },
    };
    const payload = JSON.stringify({
      id: "evt_delivery_time_1",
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
    assert.ok(buyer.text.includes(orderEmailDeliveryLine()), buyer.text);
    assert.ok(buyer.html.includes(`<p>${orderEmailDeliveryLine()}</p>`), buyer.html);
    assert.match(buyer.text, /within 1-2 business days/);
    assert.match(buyer.text, /allow up to 12 business days in the US and 12 in Canada/);
  });
});
