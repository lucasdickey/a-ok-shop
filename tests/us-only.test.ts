import { test } from "node:test";
import assert from "node:assert/strict";
import type Stripe from "stripe";
import { NextRequest } from "next/server";
import { getAllProducts, getProductByHandle } from "@/app/lib/catalog";
import { createStoreCheckoutSession, quoteStoreCheckout, type CartItemInput } from "@/app/lib/store-checkout";
import { cartShippingCountries, isUsOnly, US_ONLY, usOnlyColors, usOnlyNote } from "@/app/lib/us-only";
import { regionName, shipsTo } from "@/app/lib/shipping";
import { checkoutDeliveryNote } from "@/app/lib/delivery-time";
import { MONTHLY_DEAL, MONTHLY_DEAL_HANDLE } from "@/app/lib/monthly-deal";
import { POST as catalogCheckout } from "@/app/api/catalog/checkout/route";
import { POST as agentCheckout } from "@/app/api/acp/checkout/route";
import { POST as mppPurchase } from "@/app/api/mpp/purchase/route";
import { soldInstead } from "./support/sold-instead";

/*
 * Some colors can't reach Canada within two weeks, so a cart holding one ships to US
 * addresses only (app/lib/us-only.ts). Everything else still ships to the US and Canada.
 */

const colorOf = (node: { selectedOptions?: Array<{ name: string; value: string }> }) =>
  node.selectedOptions?.find((option) => option.name.toLowerCase() === "color")?.value;

/** A variant of a real catalog product in one color, for sale. */
function variantIn(handle: string, color: string) {
  const product = getProductByHandle(soldInstead(handle));
  assert.ok(product, `${handle} is in the catalog`);
  const node = product.variants.edges
    .map((edge) => edge.node)
    .find((variant) => variant.availableForSale && colorOf(variant) === color);
  assert.ok(node, `${handle} sells ${color}`);
  return { product, variant: node };
}

function line(handle: string, color: string, size = "M"): CartItemInput {
  return { variantId: variantIn(handle, color).variant.id, quantity: 1, size, color };
}

// All Angles: White reaches Canada in 6-9 business days, Natural takes 10-12.
const slow = line("a-ok-all-angles-tee", "Natural");
const fast = line("a-ok-all-angles-tee", "White");
const otherFast = line("a-ok-sovereign-tee", "Red");

/** Stands in for Stripe: keeps the sessions it is asked to create. */
function fakeStripe() {
  const created: Stripe.Checkout.SessionCreateParams[] = [];
  const stripe = {
    checkout: {
      sessions: {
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
          } as unknown as Stripe.Checkout.Session;
        },
        list: async () => ({ data: [] }),
      },
    },
  } as unknown as Stripe;
  return { stripe, created };
}

/** The text Stripe shows on its address step, or at the pay button. */
function stripeText(params: Stripe.Checkout.SessionCreateParams, where: "shipping_address" | "submit") {
  const text = params.custom_text?.[where];
  return text ? text.message : undefined;
}

async function sessionFor(items: CartItemInput[]) {
  const fake = fakeStripe();
  const result = await createStoreCheckoutSession(fake.stripe, items, { baseUrl: "https://a-ok.ai" });
  assert.ok(!("error" in result));
  assert.equal(fake.created.length, 1);
  return fake.created[0];
}

test("a slow color refuses Canada at checkout", async () => {
  const params = await sessionFor([slow]);
  assert.deepEqual(params.shipping_address_collection?.allowed_countries, ["US"]);
  // Stripe's address step says why, naming the item.
  assert.match(stripeText(params, "shipping_address") ?? "", /All Angles Tee in Natural/);
  assert.match(stripeText(params, "shipping_address") ?? "", /US addresses only/);

  const quote = quoteStoreCheckout([slow], { country: "CA" });
  assert.ok(!("error" in quote));
  assert.deepEqual(quote.shipping_countries, ["US"]);
  assert.equal(quote.ships_to_visitor_country, false);
  assert.deepEqual(quote.us_only_items, ["A-OK All Angles Tee in Natural"]);
  assert.match(quote.note, /ships to addresses in the US;/);
});

test("the same product's fast color keeps Canada", async () => {
  const params = await sessionFor([fast]);
  assert.deepEqual(params.shipping_address_collection?.allowed_countries, ["US", "CA"]);
  assert.equal(stripeText(params, "shipping_address"), undefined);

  const quote = quoteStoreCheckout([fast], { country: "CA" });
  assert.ok(!("error" in quote));
  assert.deepEqual(quote.shipping_countries, ["US", "CA"]);
  assert.equal(quote.ships_to_visitor_country, true);
  assert.equal(quote.us_only_items, undefined);
});

test("a mixed cart with one slow item goes to the US only", async () => {
  const params = await sessionFor([otherFast, fast, slow]);
  assert.deepEqual(params.shipping_address_collection?.allowed_countries, ["US"]);
  const message = stripeText(params, "shipping_address") ?? "";
  assert.match(message, /All Angles Tee in Natural/);
  assert.doesNotMatch(message, /Sovereign/);
  assert.doesNotMatch(message, /World Model/);
});

test("a cart of fast items keeps both countries", async () => {
  const params = await sessionFor([otherFast, fast]);
  assert.deepEqual(params.shipping_address_collection?.allowed_countries, ["US", "CA"]);
  // The submit line is the shop's usual delivery note, with no US-only wording added.
  assert.equal(
    stripeText(params, "submit"),
    checkoutDeliveryNote(),
  );
});

test("the Mixture of Apes tee's Gray reaches Canada, and its Green stays US only", async () => {
  // Read 2026-12-10 at 2XL: Asphalt (Gray) 5-8 business days to Canada, Sage (Green) 10-12.
  const handle = "mixture-of-apes-finetuned-personalities-tee";
  const gray = await sessionFor([line(handle, "Gray")]);
  assert.deepEqual(gray.shipping_address_collection?.allowed_countries, ["US", "CA"]);
  assert.equal(stripeText(gray, "shipping_address"), undefined);

  const green = await sessionFor([line(handle, "Green")]);
  assert.deepEqual(green.shipping_address_collection?.allowed_countries, ["US"]);
  assert.match(stripeText(green, "shipping_address") ?? "", /in Green, so this order ships to US addresses only/);

  // A cart with both goes to the US only, and names only the Green.
  const both = await sessionFor([line(handle, "Gray"), line(handle, "Green")]);
  assert.deepEqual(both.shipping_address_collection?.allowed_countries, ["US"]);
  assert.doesNotMatch(stripeText(both, "shipping_address") ?? "", /Gray/);
});

test("the Baby Ape tee's White reaches Canada, and its Natural stays US only, as on the other 3001 tees", async () => {
  // Bella + Canvas 3001: White 6-9 business days to Canada, Natural 10-12 (read 2026-12-08).
  const handle = "a-ok-baby-ape-little-operator";
  assert.deepEqual(US_ONLY[handle], US_ONLY["a-ok-all-angles-tee"]);
  const white = await sessionFor([line(handle, "White")]);
  assert.deepEqual(white.shipping_address_collection?.allowed_countries, ["US", "CA"]);
  assert.equal(stripeText(white, "shipping_address"), undefined);

  const natural = await sessionFor([line(handle, "Natural")]);
  assert.deepEqual(natural.shipping_address_collection?.allowed_countries, ["US"]);
  assert.match(stripeText(natural, "shipping_address") ?? "", /in Natural, so this order ships to US addresses only/);
});

test("the color comes from the variant the server resolves, not from what the browser says", async () => {
  // A slow variant id with no color given: the variant's own color counts.
  const noColor = await sessionFor([{ ...slow, color: undefined }]);
  assert.deepEqual(noColor.shipping_address_collection?.allowed_countries, ["US"]);
  // A fast variant id with the slow color named: checkout sells the slow color, so US only.
  const renamed = await sessionFor([{ ...fast, color: "Natural" }]);
  assert.equal(renamed.line_items?.[0]?.price_data?.product_data?.metadata?.color, "Natural");
  assert.deepEqual(renamed.shipping_address_collection?.allowed_countries, ["US"]);
});

test("products closed in every color ship to the US only", async () => {
  // The Fuzzy Spectrum sweatshirt was here until 14 December 2026, when it was archived (taken off sale).
  // Hallucinated Keystrokes was here until #261 named its blank: see the next test.
  for (const handle of ["a-ok-blueprint-sweatshirt"]) {
    const product = getProductByHandle(handle);
    assert.ok(product);
    const variant = product.variants.edges.map((edge) => edge.node).find((node) => node.availableForSale);
    assert.ok(variant, `${handle} has a variant for sale`);
    const quote = quoteStoreCheckout(
      [{ variantId: variant.id, quantity: 1, size: "M", color: colorOf(variant) }],
      { country: null }
    );
    assert.ok(!("error" in quote), handle);
    assert.deepEqual(quote.shipping_countries, ["US"], handle);
  }
});

test("2034 Prophecy and Keystrokes ship where their blank's colours do, since #261 named their blanks", () => {
  // Gildan 18500 Red, Black and White, and Bella + Canvas 3001 Black: 6-9 business days to Canada.
  // Keystrokes' Beige (Printful's Soft Cream) in S to 2XL: 4-7 business days to Canada, read 14 December 2026.
  // Its XS is slower, so it ships to the US only (tests/us-only-sizes.test.ts).
  // Its Brown isn't stocked in Canada and takes 9-11, so the US only.
  const reach = { "1984-ape": { Red: ["US", "CA"], Black: ["US", "CA"], White: ["US", "CA"] },
    "a-ok-the-typewriter": { Black: ["US", "CA"], Beige: ["US", "CA"], Brown: ["US"] } } as const;
  for (const [handle, colors] of Object.entries(reach)) {
    assert.doesNotMatch(US_ONLY[handle]?.why ?? "", /blank unknown/, handle);
    for (const [color, countries] of Object.entries(colors)) {
      assert.equal(isUsOnly(handle, color), countries.length === 1, `${handle} ${color}`);
      for (const size of ["S", "M", "2XL"]) {
        const quote = quoteStoreCheckout([line(handle, color, size)], { country: null });
        assert.ok(!("error" in quote), `${handle} ${color} ${size}`);
        assert.deepEqual(quote.shipping_countries, [...countries], `${handle} ${color} ${size}`);
      }
    }
  }
  assert.deepEqual(usOnlyColors("1984-ape", ["Red", "Black", "White"]), []);
  assert.deepEqual(usOnlyColors("a-ok-the-typewriter", ["Black", "Beige", "Brown"]), ["Brown"]);
});

test("the Bella + Canvas 3001 Soft Cream ships to Canada and the Brown doesn't, whichever product sells them", () => {
  // Printful's Canada times, read 14 December 2026 for product 71: Soft Cream in S to 2XL is stocked in Canada, 4-7
  // business days in all; its XS (9554) isn't, 9-11, so it ships to the US only (tests/us-only-sizes.test.ts). Brown
  // isn't stocked there in any size, 9-11. Only Keystrokes sells either today, so the shared-variant test below can't see them.
  const read: Record<string, boolean> = { 9554: true, 4151: false, 4152: false, 4153: false, 4154: false, 4155: false,
    9533: true, 4046: true, 4047: true, 4048: true, 4049: true, 4050: true };
  const found = new Set<string>();
  for (const product of getAllProducts()) {
    if (!product.availableForSale) continue;
    for (const { node } of product.variants.edges) {
      const printful = /^printful-(\d+)$/.exec(node.sku ?? "")?.[1];
      if (!node.availableForSale || !printful || !(printful in read)) continue;
      found.add(printful);
      const size = node.selectedOptions?.find((option) => option.name.toLowerCase() === "size")?.value;
      assert.equal(isUsOnly(product.handle, colorOf(node), size), read[printful], `${product.handle} ${colorOf(node)} ${size} (Printful ${printful})`);
    }
  }
  assert.ok(found.size >= 10, `${found.size} of these Printful variants are on sale`);
});

test("one Printful variant ships to the same places whichever product sells it", () => {
  // The Canada time belongs to the blank's colour (its Printful variant), not to the design printed on it.
  const byVariant = new Map<string, Array<{ handle: string; color: string; usOnly: boolean }>>();
  for (const product of getAllProducts()) {
    if (!product.availableForSale) continue;
    for (const { node } of product.variants.edges) {
      const printful = /^printful-(\d+)$/.exec(node.sku ?? "")?.[1];
      const color = colorOf(node);
      if (!node.availableForSale || !printful || !color) continue;
      const seen = byVariant.get(printful) ?? [];
      seen.push({ handle: product.handle, color, usOnly: isUsOnly(product.handle, color) });
      byVariant.set(printful, seen);
    }
  }
  const shared = Array.from(byVariant.values()).filter((sellers) => new Set(sellers.map((seller) => seller.handle)).size > 1);
  assert.ok(shared.length > 50, `${shared.length} Printful variants are sold by more than one product`);
  for (const sellers of shared) {
    const answers = new Set(sellers.map((seller) => seller.usOnly));
    assert.equal(answers.size, 1, `US only for some sellers of one Printful variant: ${JSON.stringify(sellers)}`);
  }
});

function post(url: string, body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

async function withoutStripe<T>(run: () => Promise<T>): Promise<T> {
  const saved = process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_SECRET_KEY;
  try {
    return await run();
  } finally {
    if (saved !== undefined) process.env.STRIPE_SECRET_KEY = saved;
  }
}

test("the store and agent checkouts report the cart's countries in a dry run", async () => {
  await withoutStripe(async () => {
    const store = await catalogCheckout(
      post("https://a-ok.ai/api/catalog/checkout", { items: [fast, slow], dry_run: true }, { "x-vercel-ip-country": "CA" })
    );
    assert.equal(store.status, 200);
    const storeBody = await store.json();
    assert.deepEqual(storeBody.shipping_countries, ["US"]);
    assert.equal(storeBody.ships_to_visitor_country, false);

    const agent = await agentCheckout(post("https://a-ok.ai/api/acp/checkout", { cart: { items: [fast] }, dry_run: true }));
    assert.equal(agent.status, 200);
    assert.deepEqual((await agent.json()).shipping_countries, ["US", "CA"]);
  });
});

const canadianAddress = {
  name: "Test Buyer",
  address: { line1: "1 Test St", city: "Toronto", state: "ON", postal_code: "M5V 1A1", country: "CA" },
};
const usAddress = {
  name: "Test Buyer",
  address: { line1: "1 Test St", city: "Portland", state: "OR", postal_code: "97201", country: "US" },
};

function mppItem(handle: string, color: string) {
  return { handle: soldInstead(handle), variantId: variantIn(handle, color).variant.id, quantity: 1, size: "M" };
}

test("the machine-payments purchase refuses a Canadian address for a slow color", async () => {
  await withoutStripe(async () => {
    const refused = await mppPurchase(
      post("https://a-ok.ai/api/mpp/purchase", {
        items: [mppItem("a-ok-sovereign-tee", "Red"), mppItem("a-ok-all-angles-tee", "Natural")],
        shipping: canadianAddress,
      })
    );
    assert.equal(refused.status, 400);
    assert.match((await refused.json()).error, /All Angles Tee in Natural.*US addresses only/);

    // The same cart to a US address, and a fast color to Canada, get past the shipping check
    // (to the payment step, which needs Stripe).
    for (const body of [
      { items: [mppItem("a-ok-all-angles-tee", "Natural")], shipping: usAddress },
      { items: [mppItem("a-ok-all-angles-tee", "White")], shipping: canadianAddress },
    ]) {
      const response = await mppPurchase(post("https://a-ok.ai/api/mpp/purchase", body));
      assert.notEqual(response.status, 400, JSON.stringify(body.items));
    }
  });
});

test("every entry in the US-only list names a product and colors the shop sells", () => {
  const products = new Map(getAllProducts().map((product) => [product.handle, product]));
  // An archived product keeps its entry, so it ships under the same rule if it comes back on sale.
  for (const handle of Object.keys(US_ONLY)) {
    const archived = getProductByHandle(handle, { includeArchived: true });
    if (archived?.archived) products.set(handle, archived);
  }
  for (const [handle, rule] of Object.entries(US_ONLY)) {
    // The monthly deal isn't in the catalog: its colors come from app/lib/monthly-deal.ts.
    if (handle === MONTHLY_DEAL_HANDLE) {
      assert.equal(products.has(handle), false, "the deal's key is no catalog handle");
      if (rule.colors !== "all") for (const color of rule.colors) assert.ok(MONTHLY_DEAL.colors.includes(color));
      continue;
    }
    const product = products.get(handle);
    assert.ok(product, `${handle} is a product on sale`);
    if (rule.colors === "all") continue;
    const colors = new Set(product.variants.edges.map((edge) => colorOf(edge.node)));
    for (const color of rule.colors) assert.ok(colors.has(color), `${handle} sells ${color}`);
  }
});

test("the list's helpers", () => {
  assert.equal(isUsOnly("a-ok-drift-hoodie", "Yellow"), true);
  assert.equal(isUsOnly("a-ok-drift-hoodie", "yellow"), true);
  assert.equal(isUsOnly("a-ok-drift-hoodie", "White"), false);
  assert.equal(isUsOnly("a-ok-drift-hoodie"), false);
  assert.equal(isUsOnly("a-ok-fuzzy-spectrum-sweatshirt"), true);
  assert.equal(isUsOnly(undefined, "Natural"), false);
  assert.deepEqual(usOnlyColors("same-vibes-but-more", ["Beige", "Black"]), ["Beige"]);
  assert.deepEqual(cartShippingCountries([]), ["US", "CA"]);
  assert.deepEqual(cartShippingCountries([{ handle: "a-ok-for-america", color: "Dark Chocolate" }]), ["US"]);
  assert.equal(regionName(["US"]), "the US");
  assert.equal(regionName(["US", "CA"]), "the US and Canada");
  assert.equal(shipsTo("ca", ["US"]), false);
  assert.equal(shipsTo("CA"), true);
  assert.match(usOnlyNote(["A", "B", "C", "D", "E"]), /for A, B, C and 2 more, so/);
});
