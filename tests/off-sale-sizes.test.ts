import { test } from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import type Stripe from "stripe";
import { NextRequest } from "next/server";
import { getAllProducts, getProductByHandle } from "@/app/lib/catalog";
import { getStripeClient } from "@/app/lib/stripe-client";
import { quoteStoreCheckout, type CartItemInput } from "@/app/lib/store-checkout";
import { getClothingSizes, sizesInColor } from "@/app/lib/sizes";
import { toGoesWithCard } from "@/app/lib/goes-with";
import { monthlyDealVariantId } from "@/app/lib/monthly-deal";
import { CHRISTMAS_AFTER_ORDER_NOTE, CHRISTMAS_LATE_ORDER_NOTE, christmasLateOrderNote, christmasOrderByLine } from "@/app/lib/christmas-delivery";
import { GIFT_GUIDE_GROUPS, giftGuideSections } from "@/app/lib/gift-guide";
import { productCardLabel } from "@/app/products/categories";
import { POST as catalogCheckout } from "@/app/api/catalog/checkout/route";
import { POST as agentCheckout } from "@/app/api/acp/checkout/route";
import { POST as mppPurchase } from "@/app/api/mpp/purchase/route";
import { POST as dealCheckout } from "@/app/api/monthly-deals/create-checkout-session/route";

/*
 * Sizes Printful can't make are off sale everywhere a shopper or an agent can pick a size, and
 * every checkout refuses them if sent anyway (read on Printful, 9 December 2026):
 *   - White XS on the Bella + Canvas 3001 tee (Printful variant 9526) is out of stock. Other
 *     colors keep XS, and White keeps S-2XL.
 *   - The Operator Turnaround Hoodie's blank, the Stanley/Stella Chaser, has no XS at all.
 */

const WHITE_XS_SKU = "printful-9526";
const CHASER = "a-ok-operator-turnaround-hoodie"; // Off sale as a whole until its art is redrawn: read from its kept record.

type Variant = ReturnType<typeof getAllProducts>[number]["variants"]["edges"][number]["node"];
const optionOf = (variant: Variant, name: string) =>
  variant.selectedOptions?.find((option) => option.name.toLowerCase() === name)?.value;

function variantOf(handle: string, color: string, size: string): Variant {
  const product = getProductByHandle(handle, { includeArchived: handle === CHASER });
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

/** Every product that sells Printful's White XS on the 3001 tee, with or without a named blank. */
const whiteTees = getAllProducts().filter((product) =>
  product.variants.edges.some((edge) => edge.node.sku === WHITE_XS_SKU)
);

test("White XS is off sale on every tee that uses the 3001's White XS, and nothing else is", () => {
  // The 22 tees the stock read named, plus three older ones whose catalog also points at 9526.
  // A new White tee joins this list, and must keep its White XS off sale until Printful has it.
  assert.ok(whiteTees.length >= 25, `only ${whiteTees.length} tees use White XS`);
  for (const product of whiteTees) {
    for (const { node } of product.variants.edges) {
      const isWhiteXs = optionOf(node, "color") === "White" && optionOf(node, "size") === "XS";
      assert.equal(node.sku === WHITE_XS_SKU, isWhiteXs, `${product.handle} ${node.title}`);
      if (isWhiteXs) assert.equal(node.availableForSale, false, `${product.handle} White / XS`);
    }
  }
});

test("other sizes and colors stay on sale, at the same price", () => {
  for (const product of whiteTees) {
    const sized = product.variants.edges.map(({ node }) => ({
      color: optionOf(node, "color"),
      size: optionOf(node, "size"),
      available: node.availableForSale,
    }));
    assert.deepEqual(sizesInColor(getClothingSizes(product), sized, "White"), ["S", "M", "L", "XL", "2XL"], product.handle);
    const colors = product.options?.find((option) => option.name === "Color")?.values ?? [];
    // Blue and Yellow XS are off sale too, since 14 December 2026: 9-11 business days even to the US
    // (tests/us-only-sizes.test.ts). They keep S-2XL, like White.
    const withoutXs = ["White", "Blue", "Yellow"];
    for (const color of colors.filter((c) => c !== "White")) {
      const expected = withoutXs.includes(color) ? ["S", "M", "L", "XL", "2XL"] : [...getClothingSizes(product)];
      assert.deepEqual(sizesInColor(getClothingSizes(product), sized, color), expected, `${product.handle} ${color}`);
    }
    const prices = new Set(product.variants.edges.map(({ node }) => node.price.amount));
    assert.equal(prices.size, 1, `${product.handle} has one price`);
  }
  // The Virtual Machine Tee comes only in White, so it loses XS altogether.
  const vm = getProductByHandle("a-ok-virtual-machine-tee");
  assert.ok(vm);
  assert.deepEqual(vm.options?.find((option) => option.name === "Color")?.values, ["White"]);
});

test("the Operator Turnaround Hoodie is sold S-2XL, as its Chaser blank is made", () => {
  const product = getProductByHandle(CHASER, { includeArchived: true });
  assert.ok(product);
  assert.deepEqual([...getClothingSizes(product)], ["S", "M", "L", "XL", "2XL"]);
  assert.equal(variantOf(CHASER, "Khaki Green", "XS").availableForSale, false);
  for (const size of ["S", "M", "L", "XL", "2XL"]) {
    assert.equal(variantOf(CHASER, "Khaki Green", size).availableForSale, true, size);
  }
});

test("sizesInColor drops a size only where that color's variant is off sale", () => {
  const sizes = ["XS", "S", "M"];
  const variants = [
    { color: "White", size: "XS", available: false },
    { color: "White", size: "S", available: true },
    { color: "White", size: "M", available: true },
    { color: "Red", size: "XS", available: true },
    { color: "Red", size: "S", available: true },
    { color: "Red", size: "M", available: true },
  ];
  assert.deepEqual(sizesInColor(sizes, variants, "White"), ["S", "M"]);
  assert.deepEqual(sizesInColor(sizes, variants, "white"), ["S", "M"]);
  assert.deepEqual(sizesInColor(sizes, variants, "Red"), ["XS", "S", "M"]);
  // With no color, a size counts if any color sells it.
  assert.deepEqual(sizesInColor(sizes, variants, null), ["XS", "S", "M"]);
  // A list of only the variants on sale gives the same answer (the cart's picks get that list).
  assert.deepEqual(sizesInColor(sizes, variants.filter((v) => v.available), "White"), ["S", "M"]);
  // Variants with no size (sizes not in the catalog) keep every size.
  assert.deepEqual(sizesInColor(sizes, [{ color: "White" }], "White"), sizes);
});

test("checkout refuses White XS however it is sent, and still sells the rest", () => {
  const tee = "a-ok-local-minimum-tee";
  const refused: Array<[string, CartItemInput]> = [
    ["the White XS variant", line(tee, "White", "XS")],
    ["a White S variant with size XS", line(tee, "White", "XS", "S")],
    ["a White S variant, size XS, no color", { ...line(tee, "White", "XS", "S"), color: undefined }],
    ["a Red variant renamed White, size XS", { ...line(tee, "Red", "XS"), color: "White" }],
    ["the Virtual Machine Tee in XS", line("a-ok-virtual-machine-tee", "White", "XS", "S")],
    ["the Chaser in XS", line(CHASER, "Khaki Green", "XS", "S")],
    ["the Chaser in S, off sale until its art is redrawn", line(CHASER, "Khaki Green", "S")],
  ];
  for (const [what, item] of refused) {
    const quote = quoteStoreCheckout([item], { country: null });
    assert.ok("error" in quote, `${what} is refused`);
  }
  const quote = quoteStoreCheckout([line(tee, "White", "XS", "S")], { country: null });
  assert.ok("error" in quote);
  assert.match(quote.error, /XS isn't available in White for/);

  for (const item of [
    line(tee, "White", "S"),
    line(tee, "Red", "XS"),
    line("a-ok-virtual-machine-tee", "White", "2XL"),
  ]) {
    const sold = quoteStoreCheckout([item], { country: null });
    assert.ok(!("error" in sold), `${item.color} ${item.size}: ${"error" in sold ? sold.error : ""}`);
  }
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

test("the store and agent checkouts refuse White XS and Chaser XS end to end", async () => {
  await withoutStripe(async () => {
    for (const item of [line("a-ok-flops-tee", "White", "XS", "S"), line(CHASER, "Khaki Green", "XS", "S")]) {
      const store = await catalogCheckout(post("https://a-ok.ai/api/catalog/checkout", { items: [item], dry_run: true }));
      assert.equal(store.status, 400, `store: ${item.color} ${item.size}`);
      const agent = await agentCheckout(
        post("https://a-ok.ai/api/acp/checkout", { cart: { items: [item] }, dry_run: true })
      );
      assert.equal(agent.status, 400, `agent: ${item.color} ${item.size}`);
    }
    const fine = await catalogCheckout(
      post("https://a-ok.ai/api/catalog/checkout", { items: [line("a-ok-flops-tee", "White", "S")], dry_run: true })
    );
    assert.equal(fine.status, 200);
  });
});

test("the machine-payments purchase refuses White XS and Chaser XS", async () => {
  const usAddress = {
    name: "Test Buyer",
    address: { line1: "1 Test St", city: "Portland", state: "OR", postal_code: "97201", country: "US" },
  };
  const mppItem = (handle: string, color: string, size: string, variantSize = size) => ({
    handle,
    variantId: variantOf(handle, color, variantSize).id,
    quantity: 1,
    size,
  });
  await withoutStripe(async () => {
    for (const item of [
      mppItem("a-ok-long-running-tee", "White", "XS", "S"),
      mppItem("a-ok-long-running-tee", "White", "XS"),
      mppItem(CHASER, "Khaki Green", "XS", "S"),
    ]) {
      const response = await mppPurchase(post("https://a-ok.ai/api/mpp/purchase", { items: [item], shipping: usAddress }));
      // The Chaser hoodie is off sale as a whole, so the purchase doesn't know it at all.
      assert.equal(response.status, item.handle === CHASER ? 404 : 400, `${item.handle} ${item.size}`);
    }
    const refused = await mppPurchase(
      post("https://a-ok.ai/api/mpp/purchase", {
        items: [mppItem("a-ok-long-running-tee", "White", "XS", "S")],
        shipping: usAddress,
      })
    );
    assert.match((await refused.json()).error, /in White comes in S, M, L, XL, 2XL/);
    // Other sizes get past the size check (to the payment step, which needs Stripe).
    for (const item of [mppItem("a-ok-long-running-tee", "White", "S"), mppItem("a-ok-long-running-tee", "Black", "XS")]) {
      const response = await mppPurchase(post("https://a-ok.ai/api/mpp/purchase", { items: [item], shipping: usAddress }));
      assert.notEqual(response.status, 400, `${item.handle} ${item.size}`);
    }
  });
});

test("the monthly-deal checkout refuses a White XS tee in the same cart", async () => {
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
      return { id: "cs_test_deal", url: "https://checkout.stripe.com/c/pay/cs_test_deal", metadata: params.metadata };
    },
    list: async () => ({ data: [] }),
  });
  const deal = { variantId: monthlyDealVariantId("M", "Black"), quantity: 1, size: "M", color: "Black" };

  const refused = await dealCheckout(
    post("https://a-ok.ai/api/monthly-deals/create-checkout-session", {
      items: [deal, line("a-ok-world-model-tee", "White", "XS", "S")],
    })
  );
  assert.equal(refused.status, 400);
  assert.equal(created.length, 0);

  const sold = await dealCheckout(
    post("https://a-ok.ai/api/monthly-deals/create-checkout-session", {
      items: [deal, line("a-ok-world-model-tee", "White", "S")],
    })
  );
  assert.equal(sold.status, 200);
  assert.equal(created.length, 1);
});

test("the cart's picks offer no XS in White, and XS in other colors", () => {
  const product = getProductByHandle("a-ok-singularity-tee");
  assert.ok(product);
  const card = toGoesWithCard(product, { kind: "series" }, { withVariants: true });
  assert.deepEqual(sizesInColor(card.sizes, card.variants ?? [], "White"), ["S", "M", "L", "XL", "2XL"]);
  const other = card.colors.find((color) => color !== "White");
  assert.ok(other);
  assert.deepEqual(sizesInColor(card.sizes, card.variants ?? [], other), ["XS", "S", "M", "L", "XL", "2XL"]);
});

test("the gift guide's late-delivery note shows exactly while the shop's Christmas line says so", () => {
  const lines = giftGuideSections().flatMap((section) => section.items.map((item) => ({ handle: item.product.handle })));
  assert.ok(lines.length > 0);
  const lateLineShows = (now: Date) => /may not arrive by Christmas|will arrive after Christmas/.test(christmasOrderByLine(lines, now) ?? "");

  // Launch week: shown, with the line.
  const launch = new Date("2026-12-09T12:00:00Z");
  assert.equal(christmasLateOrderNote(lines, launch), CHRISTMAS_LATE_ORDER_NOTE);
  // 23:59 Eastern on 25 December: still shown. Midnight Eastern: gone, with the line.
  assert.equal(christmasLateOrderNote(lines, new Date("2026-12-26T04:59:00Z")), CHRISTMAS_AFTER_ORDER_NOTE);
  assert.equal(christmasLateOrderNote(lines, new Date("2026-12-26T05:00:00Z")), null);
  assert.equal(christmasLateOrderNote(lines, new Date("2027-01-15T12:00:00Z")), null);
  // Early in the season, before any date has passed: not shown either.
  assert.equal(christmasLateOrderNote(lines, new Date("2026-11-20T12:00:00Z")), null);

  // One switch: every hour from 1 November to 1 January agrees with the Christmas line.
  for (let t = Date.UTC(2026, 10, 1); t < Date.UTC(2027, 0, 1); t += 60 * 60 * 1000) {
    const now = new Date(t);
    assert.equal(christmasLateOrderNote(lines, now) !== null, lateLineShows(now), now.toISOString());
  }
});

test("each gift guide item is labelled as the garment it opens", () => {
  const products = new Map(getAllProducts().map((product) => [product.handle, product]));
  // A joke that opens by naming the item ("A hoodie of apes ...") must open that kind of item.
  const garment = (text: string) =>
    /^an? hoodie\b/i.test(text) ? "Hoodies" : /^an? sweatshirt\b/i.test(text) ? "Sweatshirts" : /^an? (tee|t-shirt)\b/i.test(text) ? "Tees" : null;
  for (const group of GIFT_GUIDE_GROUPS) {
    for (const pick of group.picks) {
      const product = products.get(pick.handle);
      if (!product) continue;
      const label = productCardLabel(product.productType, product.tags);
      const named = garment(pick.joke);
      if (named) assert.equal(label, named, `${pick.handle}: "${pick.joke}"`);
      if (/\btee\b/i.test(product.title)) assert.equal(label, "Tees", pick.handle);
      // "Hoodies and a sweatshirt": the always-cold group holds no tees.
      if (group.id === "always-cold") assert.notEqual(label, "Tees", pick.handle);
    }
  }
  // The Recursive Monk's address says "tee", but it is a hoodie, and its card says so.
  const monk = products.get("a-ok-recursive-monk-tee");
  assert.ok(monk);
  assert.equal(productCardLabel(monk.productType, monk.tags), "Hoodies");
  const blueprint = products.get("a-ok-blueprint-sweatshirt");
  assert.ok(blueprint);
  assert.equal(productCardLabel(blueprint.productType, blueprint.tags), "Sweatshirts");
});

test("product card labels: type first, tags only when the type names no garment", () => {
  assert.equal(productCardLabel("T-Shirts", ["red hoodie"]), "Tees");
  assert.equal(productCardLabel("Hoodies", []), "Hoodies");
  assert.equal(productCardLabel("Sweatshirts", []), "Sweatshirts");
  assert.equal(productCardLabel("Hats", []), "Hats");
  assert.equal(productCardLabel("", ["Hoodies"]), "Hoodies");
  assert.equal(productCardLabel("Stickers", []), "Stickers");
});

test("a product's written size range matches the sizes it sells", () => {
  // The Operator Turnaround Hoodie's description said "Sizes XS–2XL" while checkout sold S–2XL.
  // Any "Sizes A–B" in a garment's description, page text or search description must name the
  // first and last size on sale in some color, as the size picker offers them.
  const raw = JSON.parse(readFileSync(path.join(process.cwd(), "product-catalog.json"), "utf8"));
  const texts = new Map<string, string[]>(
    raw.products.edges.map(({ node }: { node: Record<string, any> }) => [
      node.handle,
      [node.description, node.descriptionHtml, node.seo?.title, node.seo?.description].filter(
        (text): text is string => typeof text === "string"
      ),
    ])
  );
  let checked = 0;
  // The Fuzzy Spectrum sweatshirt (off sale since 14 December 2026) and the Operator Turnaround hoodie (since 13
  // December 2026) are read from their kept records: their text still writes a range, and they may come back.
  const keptOffSale = ["a-ok-fuzzy-spectrum-sweatshirt", CHASER].map((handle) => getProductByHandle(handle, { includeArchived: true })!);
  for (const product of [...getAllProducts(), ...keptOffSale]) {
    const sized = product.variants.edges.map(({ node }) => ({
      color: optionOf(node, "color"),
      size: optionOf(node, "size"),
      available: node.availableForSale,
    }));
    const onSale = sizesInColor(getClothingSizes(product), sized);
    for (const text of texts.get(product.handle) ?? []) {
      for (const match of Array.from(text.matchAll(/\bSizes? (XS|S|M|L|XL|2XL)\s*[–-]\s*(XS|S|M|L|XL|2XL)\b/g))) {
        assert.deepEqual(
          [match[1], match[2]],
          [onSale[0], onSale[onSale.length - 1]],
          `${product.handle} says "${match[0]}" but sells ${onSale.join(", ")}`
        );
        checked += 1;
      }
    }
  }
  // The Blueprint sweatshirt on sale, and the two kept records off sale, write their range today.
  assert.ok(checked >= 4, `only ${checked} written size ranges found`);
});
