import { test } from "node:test";
import assert from "node:assert/strict";
import type Stripe from "stripe";
import { NextRequest } from "next/server";
import { getAllProducts, getProductByHandle } from "@/app/lib/catalog";
import { getStripeClient } from "@/app/lib/stripe-client";
import { isUsOnly } from "@/app/lib/us-only";
import { FLAT_SHIPPING_CENTS, FREE_SHIPPING_THRESHOLD_CENTS } from "@/app/lib/shipping";
import type { CartItemInput } from "@/app/lib/store-checkout";
import { anyOf, countryName, parseDeliveryCountry } from "@/app/lib/agent-checkout";
import { POST as catalogCheckout } from "@/app/api/catalog/checkout/route";

/*
 * The begin_checkout tool (an AI agent in the visitor's browser) opens a Stripe checkout only for a
 * country the cart ships to, and then tells the agent the total and the shopper's next step
 * (app/lib/agent-checkout.ts). Agents opened checkouts for shoppers abroad that could never be paid.
 */

// The route makes its sessions with the shop's own Stripe client: give it a stand-in key, then swap
// its session calls for ones that only record what they are asked.
const savedKey = process.env.STRIPE_SECRET_KEY;
process.env.STRIPE_SECRET_KEY = "sk_test_stand_in_for_tests";
const stripe = getStripeClient();
if (savedKey === undefined) delete process.env.STRIPE_SECRET_KEY;
else process.env.STRIPE_SECRET_KEY = savedKey;
assert.ok(stripe);
const created: Stripe.Checkout.SessionCreateParams[] = [];
const EXPIRES_AT = Date.UTC(2026, 11, 12, 1, 30) / 1000;
Object.assign(stripe.checkout.sessions, {
  create: async (params: Stripe.Checkout.SessionCreateParams) => {
    created.push(params);
    return {
      id: `cs_test_${created.length}`,
      url: `https://checkout.stripe.com/c/pay/cs_test_${created.length}`,
      status: "open",
      created: EXPIRES_AT - 24 * 60 * 60,
      expires_at: EXPIRES_AT,
      metadata: params.metadata,
    };
  },
  list: async () => ({ data: [] }),
});

function lineOf(handle: string, color: string): CartItemInput {
  const product = getProductByHandle(handle)!;
  const variant = product.variants.edges
    .map((edge) => edge.node)
    .find((node) => node.availableForSale && node.selectedOptions?.some((o) => o.name.toLowerCase() === "color" && o.value === color))!;
  return { variantId: variant.id, quantity: 1, size: "M", color };
}

const tee = () => [lineOf("a-ok-sovereign-tee", "Red")];
const teeCents = Math.round(parseFloat(getProductByHandle("a-ok-sovereign-tee")!.priceRange.minVariantPrice.amount) * 100);

/** A tee colour that ships to the US only (too slow for Canada). */
function usOnlyTee(): CartItemInput {
  for (const product of getAllProducts()) {
    if (product.productType !== "T-Shirts" && !/tee/i.test(product.title)) continue;
    for (const { node } of product.variants.edges) {
      const color = node.selectedOptions?.find((o) => o.name.toLowerCase() === "color")?.value;
      if (node.availableForSale && color && isUsOnly(product.handle, color)) return lineOf(product.handle, color);
    }
  }
  throw new Error("no US-only tee colour in the catalog");
}

async function agentCheckout(body: Record<string, unknown>, visitor?: string) {
  const before = created.length;
  const response = await catalogCheckout(
    new NextRequest("https://a-ok.ai/api/catalog/checkout", {
      method: "POST",
      headers: { "content-type": "application/json", ...(visitor ? { "x-vercel-ip-country": visitor } : {}) },
      body: JSON.stringify({ channel: "agent_browser", ...body }),
    })
  );
  return { status: response.status, body: await response.json(), opened: created.length - before };
}

test("an agent whose shopper is abroad gets a plain refusal, and no checkout opens", async () => {
  const answer = await agentCheckout({ items: tee() }, "NO");
  assert.equal(answer.status, 400);
  assert.equal(answer.opened, 0);
  assert.equal(answer.body.url, undefined);
  assert.equal(answer.body.checkout_opened, false);
  assert.deepEqual(answer.body.ships_to, ["US", "CA"]);
  assert.equal(answer.body.delivery_country, "NO");
  assert.match(answer.body.error, /^The shopper's connection is in Norway, and we can't ship there yet: this cart ships only to the US and Canada\. No checkout was opened\. If the order goes to an address in the US or Canada \(a gift, say\)/);
  assert.match(answer.body.error, /call begin_checkout again with delivery_country/);
});

test("a stated delivery country wins over the connection, both ways", async () => {
  // A gift to a US address from Norway opens.
  const gift = await agentCheckout({ items: tee(), delivery_country: "us" }, "NO");
  assert.equal(gift.status, 200, JSON.stringify(gift.body));
  assert.equal(gift.opened, 1);
  assert.equal(gift.body.delivery_country, "US");

  // An order for Germany from a US connection doesn't.
  const germany = await agentCheckout({ items: tee(), delivery_country: "DE" }, "US");
  assert.equal(germany.status, 400);
  assert.equal(germany.opened, 0);
  assert.equal(
    germany.body.error,
    "We can't ship to Germany yet: this cart ships only to the US and Canada. No checkout was opened."
  );

  // "UK" is what people type: read as GB, and refused as a country we don't ship to.
  const uk = await agentCheckout({ items: tee(), delivery_country: "UK" }, "US");
  assert.equal(uk.status, 400);
  assert.match(uk.body.error, /^We can't ship to the UK yet/);
});

test("a cart that ships to the US only is refused for Canada, saying which item keeps it there", async () => {
  const line = usOnlyTee();
  const canada = await agentCheckout({ items: [line] }, "CA");
  assert.equal(canada.status, 400);
  assert.equal(canada.opened, 0);
  assert.deepEqual(canada.body.ships_to, ["US"]);
  assert.match(
    canada.body.error,
    /^We can't yet promise delivery to Canada within two weeks for .+, so this order ships to US addresses only\. No checkout was opened\. For an address in Canada, remove it first; if the order goes to a US address, call begin_checkout again with delivery_country set to US\.$/
  );

  const stated = await agentCheckout({ items: [line], delivery_country: "CA" }, "US");
  assert.equal(stated.status, 400);
  assert.equal(stated.opened, 0);
  assert.match(stated.body.error, /No checkout was opened\. For an address in Canada, remove it first\.$/);

  const us = await agentCheckout({ items: [line] }, "US");
  assert.equal(us.status, 200, JSON.stringify(us.body));
  assert.equal(us.opened, 1);
});

test("a delivery country that isn't a two-letter code is refused, not guessed", async () => {
  for (const value of ["Canada", "USA", 12, ["US"]]) {
    const answer = await agentCheckout({ items: tee(), delivery_country: value }, "US");
    assert.equal(answer.status, 400, String(value));
    assert.equal(answer.opened, 0, String(value));
    assert.match(answer.body.error, /^delivery_country must be the two-letter code/, String(value));
  }
});

test("once open, the agent gets the total with shipping and what the shopper must do", async () => {
  const answer = await agentCheckout({ items: tee() }, "US");
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.equal(answer.opened, 1);
  assert.match(answer.body.url, /^https:\/\/checkout\.stripe\.com\//);
  const shipping = teeCents < FREE_SHIPPING_THRESHOLD_CENTS ? FLAT_SHIPPING_CENTS : 0;
  assert.equal(answer.body.currency, "usd");
  assert.equal(answer.body.subtotal_cents, teeCents);
  assert.equal(answer.body.shipping_cents, shipping);
  assert.equal(answer.body.total_before_tax_cents, teeCents + shipping);
  assert.deepEqual(answer.body.ships_to, ["US", "CA"]);
  assert.equal(answer.body.delivery_country, "US");
  assert.equal(answer.body.expires_at, "2026-12-12T01:30:00.000Z");
  const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;
  assert.equal(
    answer.body.next_step,
    `Total ${dollars(teeCents + shipping)} (${dollars(teeCents)} for the items and ${shipping > 0 ? `${dollars(shipping)} shipping` : "free shipping"}), before any tax or promotion code, which Stripe's page adds. ` +
      "Nothing is paid yet. The shopper must open the checkout link (it opens in this tab), enter a delivery address in the US or Canada and their card on Stripe's page, and press Pay. " +
      "The link works until 2026-12-12 01:30 UTC."
  );
});

test("with no country known, the agent's checkout still opens, and says where it ships", async () => {
  const answer = await agentCheckout({ items: tee() });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.equal(answer.opened, 1);
  assert.equal(answer.body.delivery_country, null);
  assert.match(answer.body.next_step, /enter a delivery address in the US or Canada/);
});

test("the cart's own button is unchanged: no check, and the answer is just the link", async () => {
  const before = created.length;
  const response = await catalogCheckout(
    new NextRequest("https://a-ok.ai/api/catalog/checkout", {
      method: "POST",
      headers: { "content-type": "application/json", "x-vercel-ip-country": "NO" },
      body: JSON.stringify({ items: tee(), channel: "site" }),
    })
  );
  assert.equal(response.status, 200);
  assert.deepEqual(Object.keys(await response.json()).sort(), ["reused", "url"]);
  assert.equal(created.length, before + 1);
});

test("an agent's dry run from abroad is unchanged: a quote that says the country isn't covered", async () => {
  const answer = await agentCheckout({ items: tee(), dry_run: true }, "NO");
  assert.equal(answer.status, 200);
  assert.equal(answer.opened, 0);
  assert.equal(answer.body.ships_to_visitor_country, false);
});

test("with a European country open, an agent is pointed to ship_to, which opens that country's checkout", async () => {
  const saved = process.env.NEXT_PUBLIC_SHIP_TO_UK;
  process.env.NEXT_PUBLIC_SHIP_TO_UK = "true";
  try {
    const asked = await agentCheckout({ items: tee(), delivery_country: "GB" }, "US");
    assert.equal(asked.status, 400);
    assert.equal(asked.opened, 0);
    assert.match(asked.body.error, /^For an address in the UK, call begin_checkout again with ship_to set to GB/);

    const shipTo = await agentCheckout({ items: tee(), ship_to: "GB" }, "GB");
    assert.equal(shipTo.status, 200, JSON.stringify(shipTo.body));
    assert.equal(shipTo.opened, 1);
    assert.deepEqual(shipTo.body.ships_to, ["GB"]);
    assert.equal(shipTo.body.delivery_country, "GB");
  } finally {
    if (saved === undefined) delete process.env.NEXT_PUBLIC_SHIP_TO_UK;
    else process.env.NEXT_PUBLIC_SHIP_TO_UK = saved;
  }
});

test("country names and codes", () => {
  assert.equal(countryName("US"), "the US");
  assert.equal(countryName("CA"), "Canada");
  assert.equal(countryName("NO"), "Norway");
  assert.equal(countryName("GB"), "the UK");
  assert.equal(countryName("IL"), "Israel");
  assert.deepEqual(parseDeliveryCountry(undefined), { country: null });
  assert.deepEqual(parseDeliveryCountry(""), { country: null });
  assert.deepEqual(parseDeliveryCountry(" ca "), { country: "CA" });
  assert.deepEqual(parseDeliveryCountry("uk"), { country: "GB" });
  assert.equal(anyOf(["US", "CA"]), "the US or Canada");
  assert.equal(anyOf(["US"]), "the US");
});
