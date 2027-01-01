import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { getAllProducts, getProductByHandle } from "@/app/lib/catalog";
import { pickIsUsOnly } from "@/app/lib/goes-with-card";
import { quoteStoreCheckout, type CartItemInput } from "@/app/lib/store-checkout";
import { getClothingSizes, sizesInColor } from "@/app/lib/sizes";
import { cartShippingCountries, isUsOnly, US_ONLY_SIZES, usOnlyLineName } from "@/app/lib/us-only";
import { POST as catalogCheckout } from "@/app/api/catalog/checkout/route";
import { POST as agentCheckout } from "@/app/api/acp/checkout/route";
import { POST as mppPurchase } from "@/app/api/mpp/purchase/route";

/*
 * No Bella + Canvas 3001 tee in XS sells where Printful's delivery time passes the two-week rule.
 * Read 14 December 2026 on Printful's 3001 page, by colour, at XS (business days, making included):
 *   - Black XS (Printful variant 9527) is made in Canada: 4-7 to Canada, 6-9 to the US.
 *   - Kelly, Navy, Red and Soft Cream XS (9541, 9546, 9552, 9554; the shop's Green, Navy, Red, Beige)
 *     are made outside Canada: 9-11 to Canada, 6-9 to the US. They ship to US addresses only.
 *   - True Royal, Yellow and Brown XS (9558, 9560, 9533; the shop's Blue, Yellow, Brown): 16-19 to
 *     Canada and 9-11 even to the US. They are off sale, like White XS (9526, out of stock).
 * The colours are matched by the Printful variant id in each catalog SKU, not by name.
 */

const XS_TO_CANADA = new Set(["printful-9527"]);
const XS_US_ONLY = new Set(["printful-9541", "printful-9546", "printful-9552", "printful-9554"]);
const XS_OFF_SALE = new Set(["printful-9558", "printful-9560", "printful-9533", "printful-9526"]);
// 3001 XS in colours that already ship to the US only in every size (US_ONLY): Heather Dust, Natural,
// Sage and Heather Natural. Their XS times weren't read on 14 December.
const XS_IN_US_ONLY_COLORS = new Set(["printful-10359", "printful-14681", "printful-22049", "printful-24365"]);

type Variant = ReturnType<typeof getAllProducts>[number]["variants"]["edges"][number]["node"];
const optionOf = (variant: Variant, name: string) =>
  variant.selectedOptions?.find((option) => option.name.toLowerCase() === name)?.value;

/** Every XS variant in the catalog, with its product's handle. */
const xsVariants = getAllProducts().flatMap((product) =>
  product.variants.edges
    .map(({ node }) => node)
    .filter((node) => optionOf(node, "size") === "XS")
    .map((node) => ({ handle: product.handle, node, color: optionOf(node, "color") }))
);

function variantOf(handle: string, color: string, size: string): Variant {
  const product = getProductByHandle(handle);
  assert.ok(product, `${handle} is in the catalog`);
  const variant = product.variants.edges
    .map((edge) => edge.node)
    .find((node) => optionOf(node, "color") === color && optionOf(node, "size") === size);
  assert.ok(variant, `${handle} has a ${color} / ${size} variant`);
  return variant;
}

function line(handle: string, color: string, size: string, variantSize = size): CartItemInput {
  return { variantId: variantOf(handle, color, variantSize).id, quantity: 1, size, color };
}

const TEE = "a-ok-local-minimum-tee"; // Sold in Red, Yellow, Blue, Green, Black, White and Navy.

test("an XS on sale goes to Canada only where Printful makes it there (Black, variant 9527)", () => {
  const onSale = xsVariants.filter(({ node }) => node.availableForSale);
  assert.ok(onSale.length > 50, `only ${onSale.length} XS variants on sale`);
  let toCanada = 0;
  for (const { handle, node, color } of onSale) {
    if (isUsOnly(handle, color, "XS")) continue;
    toCanada += 1;
    assert.ok(XS_TO_CANADA.has(node.sku ?? ""), `${handle} ${node.title} (${node.sku}) would go to Canada`);
  }
  assert.ok(toCanada >= 20, `only ${toCanada} Black XS tees reach Canada`);
  for (const { handle, node, color } of onSale.filter(({ node }) => XS_US_ONLY.has(node.sku ?? ""))) {
    assert.equal(isUsOnly(handle, color, "XS"), true, `${handle} ${node.title}`);
    // The same colour in its other sizes keeps whatever it had: the rule is about XS alone.
    assert.equal(isUsOnly(handle, color, "S"), isUsOnly(handle, color), `${handle} ${color} S`);
  }
});

test("XS that is slow even to the US is off sale everywhere, and its colours keep S-2XL", () => {
  for (const { handle, node } of xsVariants.filter(({ node }) => XS_OFF_SALE.has(node.sku ?? ""))) {
    assert.equal(node.availableForSale, false, `${handle} ${node.title} (${node.sku})`);
  }
  for (const color of ["Blue", "Yellow"]) {
    const product = getProductByHandle(TEE);
    assert.ok(product);
    const sized = product.variants.edges.map(({ node }) => ({
      color: optionOf(node, "color"),
      size: optionOf(node, "size"),
      available: node.availableForSale,
    }));
    assert.deepEqual(sizesInColor(getClothingSizes(product), sized, color), ["S", "M", "L", "XL", "2XL"], color);
  }
});

test("every XS on sale is a 3001 XS whose delivery time was read, or on a product that ships to the US only", () => {
  // A new blank's XS fails here until its Canada time is read and US_ONLY_SIZES says which colours go there.
  const known = new Set([XS_TO_CANADA, XS_US_ONLY, XS_IN_US_ONLY_COLORS].flatMap((set) => Array.from(set)));
  for (const { handle, node, color } of xsVariants.filter(({ node }) => node.availableForSale)) {
    if (known.has(node.sku ?? "")) continue;
    assert.equal(isUsOnly(handle), true, `${handle} ${node.title} (${node.sku}) is no 3001 XS that was read`);
    assert.equal(isUsOnly(handle, color, "XS"), true);
  }
});

test("the rule names XS and Black alone, and takes any case", () => {
  assert.deepEqual(Object.keys(US_ONLY_SIZES), ["XS"]);
  assert.deepEqual(US_ONLY_SIZES.XS.canada, ["Black"]);
  assert.equal(isUsOnly(TEE, "Navy", "XS"), true);
  assert.equal(isUsOnly(TEE, "navy", "xs"), true);
  assert.equal(isUsOnly(TEE, "Black", "XS"), false);
  assert.equal(isUsOnly(TEE, "Navy", "S"), false);
  assert.equal(isUsOnly(TEE, "Navy"), false, "with no size, Navy still reaches Canada in S-2XL");
  assert.equal(isUsOnly(TEE, undefined, "XS"), true, "an XS with no colour can't be shown to be Black");
  assert.deepEqual(cartShippingCountries([{ handle: TEE, color: "Navy", size: "M" }]), ["US", "CA"]);
  assert.deepEqual(cartShippingCountries([{ handle: TEE, color: "Navy", size: "XS" }]), ["US"]);
  assert.deepEqual(cartShippingCountries([{ handle: TEE, color: "Black", size: "XS" }]), ["US", "CA"]);
  assert.equal(usOnlyLineName("Tee", TEE, "Navy", "XS"), "Tee in Navy, size XS");
  // A colour that is slow in every size is named by colour alone.
  assert.equal(usOnlyLineName("Tee", "hallucination-club-2026-edition", "Oat", "XS"), "Tee in Oat");
  // A cart line's title already carries its size and color, so they aren't said twice ("A-OK Cap - Ivory in Ivory").
  assert.equal(usOnlyLineName("A-OK Cap - Ivory", "a-ok-cap", "Ivory"), "A-OK Cap in Ivory");
  assert.equal(usOnlyLineName("Tee - XS - Navy", TEE, "Navy", "XS"), "Tee in Navy, size XS");
});

test("checkout sends Navy XS to US addresses only, and keeps Canada for Navy M and Black XS", () => {
  const navyXs = quoteStoreCheckout([line(TEE, "Navy", "XS")], { country: "CA" });
  assert.ok(!("error" in navyXs), "error" in navyXs ? navyXs.error : "");
  assert.deepEqual(navyXs.shipping_countries, ["US"]);
  assert.equal(navyXs.ships_to_visitor_country, false);
  assert.deepEqual(navyXs.us_only_items, ["A-OK Local Minimum Tee in Navy, size XS"]);

  // A Navy S variant sent with size XS is made in XS, so it is judged as XS.
  const sentAsS = quoteStoreCheckout([line(TEE, "Navy", "XS", "S")], { country: "CA" });
  assert.ok(!("error" in sentAsS));
  assert.deepEqual(sentAsS.shipping_countries, ["US"]);

  for (const item of [line(TEE, "Navy", "M"), line(TEE, "Black", "XS")]) {
    const quote = quoteStoreCheckout([item], { country: "CA" });
    assert.ok(!("error" in quote), `${item.color} ${item.size}`);
    assert.deepEqual(quote.shipping_countries, ["US", "CA"], `${item.color} ${item.size}`);
  }

  // One Navy XS keeps a whole cart to the US.
  const mixed = quoteStoreCheckout([line(TEE, "Black", "XS"), line(TEE, "Navy", "XS")], { country: "CA" });
  assert.ok(!("error" in mixed));
  assert.deepEqual(mixed.shipping_countries, ["US"]);
});

test("checkout refuses Blue, Yellow and Brown XS, and sells them in S", () => {
  for (const [handle, color] of [
    [TEE, "Blue"],
    [TEE, "Yellow"],
    ["a-ok-the-typewriter", "Brown"],
  ] as const) {
    const refused = quoteStoreCheckout([line(handle, color, "XS", "S")], { country: null });
    assert.ok("error" in refused, `${handle} ${color} XS is refused`);
    const sold = quoteStoreCheckout([line(handle, color, "S")], { country: null });
    assert.ok(!("error" in sold), `${handle} ${color} S`);
  }
});

test("Keystrokes Beige XS ships to US addresses only, whatever its colour's own rule", () => {
  assert.equal(isUsOnly("a-ok-the-typewriter", "Beige", "XS"), true);
  assert.equal(isUsOnly("a-ok-the-typewriter", "Black", "XS"), false);
});

function post(url: string, body: unknown) {
  return new NextRequest(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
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

test("the store and agent checkouts report Navy XS as US only in a dry run", async () => {
  await withoutStripe(async () => {
    const store = await catalogCheckout(
      post("https://a-ok.ai/api/catalog/checkout", { items: [line(TEE, "Navy", "XS")], dry_run: true })
    );
    assert.equal(store.status, 200);
    assert.deepEqual((await store.json()).shipping_countries, ["US"]);

    const agent = await agentCheckout(
      post("https://a-ok.ai/api/acp/checkout", { cart: { items: [line(TEE, "Navy", "XS")] }, dry_run: true })
    );
    assert.equal(agent.status, 200);
    assert.deepEqual((await agent.json()).shipping_countries, ["US"]);

    const black = await agentCheckout(
      post("https://a-ok.ai/api/acp/checkout", { cart: { items: [line(TEE, "Black", "XS")] }, dry_run: true })
    );
    assert.deepEqual((await black.json()).shipping_countries, ["US", "CA"]);
  });
});

test("the machine-payments purchase refuses a Canadian address for Navy XS, not for Navy M or Black XS", async () => {
  const canadianAddress = {
    name: "Test Buyer",
    address: { line1: "1 Test St", city: "Toronto", state: "ON", postal_code: "M5V 1A1", country: "CA" },
  };
  const mppItem = (color: string, size: string) => ({
    handle: TEE,
    variantId: variantOf(TEE, color, "M").id,
    quantity: 1,
    size,
  });
  await withoutStripe(async () => {
    const refused = await mppPurchase(
      post("https://a-ok.ai/api/mpp/purchase", { items: [mppItem("Navy", "XS")], shipping: canadianAddress })
    );
    assert.equal(refused.status, 400);
    assert.match((await refused.json()).error, /Local Minimum Tee in Navy, size XS.*US addresses only/);

    // These get past the shipping check, to the payment step, which needs Stripe.
    for (const items of [[mppItem("Navy", "M")], [mppItem("Black", "XS")]]) {
      const response = await mppPurchase(post("https://a-ok.ai/api/mpp/purchase", { items, shipping: canadianAddress }));
      assert.notEqual(response.status, 400, JSON.stringify(items));
    }
  });
});

test("a cart suggestion says it ships to the US only once the size picked makes it so, and a US visitor sees no change", () => {
  const tee = { handle: TEE };
  for (const country of ["CA", "NO", null]) {
    // No size yet, then XS, then another size.
    assert.deepEqual(["", "XS", "M"].map((size) => pickIsUsOnly(tee, "Red", size, country)), [false, true, false], String(country));
    // Black XS is made in Canada.
    assert.equal(pickIsUsOnly(tee, "Black", "XS", country), false);
  }
  // Every item, colour and size on sale: the suggestion says beforehand what the cart says once it is added.
  let sized = 0;
  for (const product of getAllProducts()) {
    for (const { node } of product.variants.edges.filter(({ node }) => node.availableForSale)) {
      const [color, size] = [optionOf(node, "color"), optionOf(node, "size") ?? ""];
      const inCart = cartShippingCountries([{ handle: product.handle, color, size }]);
      assert.equal(pickIsUsOnly(product, color, size, "CA"), !inCart.includes("CA"), `${product.handle} ${node.title}`);
      // In the US the size never adds the line: it depends on the colour alone, as before.
      assert.equal(pickIsUsOnly(product, color, size, "US"), isUsOnly(product.handle, color), `${product.handle} ${node.title}`);
      if (pickIsUsOnly(product, color, size, "CA") !== pickIsUsOnly(product, color, size, "US")) sized += 1;
    }
  }
  assert.ok(sized > 20, `only ${sized} variants differ by size`);
});

test("both cart suggestions, and the agents' view_cart, go by the size picked", () => {
  // These are .tsx files, which the tests can't load: this reads the calls to the rules tested above.
  for (const file of ["FreeShippingPick", "GoesWithCart"]) {
    const source = readFileSync(`app/components/cart/${file}.tsx`, "utf8");
    assert.match(source, /<p role="status"[^>]*>\s*\{pickIsUsOnly\(pick, color, size, country\) && <span[^>]*>Ships to \{usOnlyPlace\(\)\}\.<\/span>\}/, file);
  }
  const tools = readFileSync("app/components/WebMcpTools.tsx", "utf8");
  assert.match(tools, /cartShippingCountries\(cart\.map\(\(item\) => \(\{ handle: cartLineHandle\(item\), color: item\.color, size: item\.size \}\)\)\)/);
  assert.match(tools, /standard shipping to \$\{place\}:/);
});
