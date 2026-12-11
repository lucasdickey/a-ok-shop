import { test } from "node:test";
import assert from "node:assert/strict";
import type Stripe from "stripe";
import { NextRequest } from "next/server";
import { getProductByHandle } from "@/app/lib/catalog";
import { getStripeClient } from "@/app/lib/stripe-client";
import { quoteStoreCheckout, type CartItemInput } from "@/app/lib/store-checkout";
import { isUsOnly, US_ONLY } from "@/app/lib/us-only";
import { checkoutDeliveryNote } from "@/app/lib/delivery-time";
import {
  MONTHLY_DEAL,
  MONTHLY_DEAL_HANDLE,
  cartLineHandle,
  monthlyDealVariantId,
} from "@/app/lib/monthly-deal";
import { priceMonthlyDealLines } from "@/app/lib/monthly-deal-checkout";
import { POST as dealCheckout } from "@/app/api/monthly-deals/create-checkout-session/route";
import { POST as catalogCheckout } from "@/app/api/catalog/checkout/route";
import { POST as agentCheckout } from "@/app/api/acp/checkout/route";

/*
 * No record names the monthly deal hoodie's blank, so nobody knows whether it reaches Canada
 * within two weeks. Like the other products with an unknown blank, it ships to US addresses
 * only, in every color, on the only checkout that sells it.
 */

function dealLine(color: string, size = "M"): CartItemInput {
  return { variantId: monthlyDealVariantId(size, color), quantity: 1, size, color };
}

/** All Angles in White: a catalog color that reaches Canada in 6-9 business days. */
function fastCatalogLine(): CartItemInput {
  const product = getProductByHandle("a-ok-all-angles-tee");
  assert.ok(product);
  const variant = product.variants.edges
    .map((edge) => edge.node)
    .find(
      (node) =>
        node.availableForSale &&
        node.selectedOptions?.some((option) => option.name.toLowerCase() === "color" && option.value === "White")
    );
  assert.ok(variant);
  return { variantId: variant.id, quantity: 1, size: "M", color: "White" };
}

/*
 * The deal route makes its session with the shop's own Stripe client. Give it a stand-in key,
 * then swap that client's session calls for ones that only record what they are asked.
 */
const savedKey = process.env.STRIPE_SECRET_KEY;
process.env.STRIPE_SECRET_KEY = "sk_test_stand_in_for_tests";
const stripe = getStripeClient();
if (savedKey === undefined) delete process.env.STRIPE_SECRET_KEY;
else process.env.STRIPE_SECRET_KEY = savedKey;
assert.ok(stripe);
const created: Stripe.Checkout.SessionCreateParams[] = [];
Object.assign(stripe.checkout.sessions, {
  create: async (params: Stripe.Checkout.SessionCreateParams) => {
    created.push(params);
    const now = Math.floor(Date.now() / 1000);
    return {
      id: `cs_test_${created.length}`,
      url: `https://checkout.stripe.com/c/pay/cs_test_${created.length}`,
      status: "open",
      created: now,
      expires_at: now + 24 * 60 * 60,
      metadata: params.metadata,
    };
  },
  list: async () => ({ data: [] }),
});

function post(url: string, body: unknown) {
  return new NextRequest(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** The note Stripe shows above the Pay button, or "". */
function payNote(params: Stripe.Checkout.SessionCreateParams): string {
  const text = params.custom_text?.submit;
  return text ? text.message : "";
}

/** The line Stripe shows on its address step, or "". */
function addressNote(params: Stripe.Checkout.SessionCreateParams): string {
  const text = params.custom_text?.shipping_address;
  return text ? text.message : "";
}

async function dealSession(items: CartItemInput[]) {
  const before = created.length;
  const response = await dealCheckout(post("https://a-ok.ai/api/monthly-deals/create-checkout-session", { items }));
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
  assert.equal(created.length, before + 1);
  return created[created.length - 1];
}

test("the deal hoodie refuses Canada at checkout, in every color it sells", async () => {
  assert.deepEqual(MONTHLY_DEAL.colors, ["Black", "Navy", "Heather Grey"]);
  for (const color of MONTHLY_DEAL.colors) {
    const params = await dealSession([dealLine(color)]);
    assert.deepEqual(params.shipping_address_collection?.allowed_countries, ["US"], color);
    const message = addressNote(params);
    assert.match(message, new RegExp(`${MONTHLY_DEAL.title} in ${color}`), color);
    assert.match(message, /US addresses only/, color);
    // The note above the Pay button gives the US time alone, with nothing about Canada.
    assert.equal(payNote(params), checkoutDeliveryNote(undefined, ["US"]), color);
    assert.doesNotMatch(payNote(params), /Canada/, color);
    // Price unchanged: $50, from the server.
    assert.equal(params.line_items?.[0]?.price_data?.unit_amount, 5000);
  }
});

test("a cart with the deal and a fast catalog color goes to the US only", async () => {
  const params = await dealSession([fastCatalogLine(), dealLine("Black", "L")]);
  assert.deepEqual(params.shipping_address_collection?.allowed_countries, ["US"]);
  assert.doesNotMatch(payNote(params), /Canada/);
  const message = addressNote(params);
  assert.match(message, /Day 2 Monkey Hoodie in Black/);
  assert.doesNotMatch(message, /All Angles/);
});

test("the deal page's checkout still lets a cart without the deal ship to Canada", async () => {
  const params = await dealSession([fastCatalogLine()]);
  assert.deepEqual(params.shipping_address_collection?.allowed_countries, ["US", "CA"]);
  assert.equal(addressNote(params), "");
  // It can go to Canada, so its note keeps both times, and the express time, as express is offered.
  assert.equal(payNote(params), checkoutDeliveryNote(undefined, undefined, { embroidered: false }));
  assert.match(payNote(params), /in Canada/);
});

test("a dry-run quote with the deal reports the US only", () => {
  const deal = priceMonthlyDealLines([dealLine("Navy")]);
  assert.ok(!("error" in deal));
  const quote = quoteStoreCheckout(deal.catalogItems, { country: "CA", serverPricedLines: deal.dealLines });
  assert.ok(!("error" in quote));
  assert.deepEqual(quote.shipping_countries, ["US"]);
  assert.equal(quote.ships_to_visitor_country, false);
  assert.deepEqual(quote.us_only_items, [`${MONTHLY_DEAL.title} in Navy`]);
});

test("a deal color or size the deal doesn't sell is still refused", async () => {
  assert.ok("error" in priceMonthlyDealLines([dealLine("Sand")]));
  const response = await dealCheckout(
    post("https://a-ok.ai/api/monthly-deals/create-checkout-session", { items: [dealLine("Sand")] })
  );
  assert.equal(response.status, 400);
});

test("the store and agent checkouts don't sell the deal at all", async () => {
  const store = await catalogCheckout(
    post("https://a-ok.ai/api/catalog/checkout", { items: [dealLine("Black")], dry_run: true })
  );
  assert.equal(store.status, 400);
  const agent = await agentCheckout(
    post("https://a-ok.ai/api/acp/checkout", { cart: { items: [dealLine("Black")] }, dry_run: true })
  );
  assert.equal(agent.status, 400);
});

test("the cart's shipping note knows a deal line, even one saved without a handle", () => {
  assert.ok(US_ONLY[MONTHLY_DEAL_HANDLE]);
  for (const color of MONTHLY_DEAL.colors) assert.equal(isUsOnly(MONTHLY_DEAL_HANDLE, color), true);
  const saved = { variantId: monthlyDealVariantId("M", "Navy"), color: "Navy" };
  assert.equal(cartLineHandle(saved), MONTHLY_DEAL_HANDLE);
  assert.equal(isUsOnly(cartLineHandle(saved), saved.color), true);
  // A catalog line keeps its own handle.
  assert.equal(cartLineHandle({ variantId: "gid://a-ok/ProductVariant/1", handle: "a-ok-all-angles-tee" }), "a-ok-all-angles-tee");
  assert.equal(cartLineHandle({ variantId: "gid://a-ok/ProductVariant/1" }), undefined);
});
