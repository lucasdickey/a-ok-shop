import { test } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { getAllProducts, getProductByHandle } from "@/app/lib/catalog";
import { buildLlmsTxt, buildProductJsonLd, buildProductMarkdown } from "@/app/lib/agent-docs";
import { chatGptFeedRows } from "@/app/lib/chatgpt-feed";
import { giftGuideShippingNote } from "@/app/lib/gift-guide";
import { googleFeedItems } from "@/app/lib/google-feed";
import { colorsOf } from "@/app/lib/goes-with";
import { getClothingSizes, sizesInColor } from "@/app/lib/sizes";
import { quoteStoreCheckout, type CartItemInput } from "@/app/lib/store-checkout";
import { POST as agentCheckout } from "@/app/api/acp/checkout/route";
import { POST as mppPurchase } from "@/app/api/mpp/purchase/route";

/*
 * No Bella + Canvas 3001 tee sells in a colour and size that Printful takes 9-11 business days to
 * make and deliver to a US address: past the two-week rule once weekends are counted. Read 14 December
 * 2026 on Printful's 3001 page (reports/3001-xs-us-times-2026-12-14.md in the project's files):
 *   - Heather Natural (the shop's Bone), variants 24365-24370: 9-11 at XS, S and M; L-2XL weren't read,
 *     so every size is off sale.
 *   - Heather Dust (the shop's Oat) XS, variant 10359: 9-11. Its S-2XL (10360-10364) take 6-9 and stay.
 * Matched by the Printful variant id in each catalog SKU, not by colour name: the Bubble hoodie's Bone
 * is a Gildan 18500 Sand, a different garment, and stays on sale.
 */

const HEATHER_NATURAL = new Set(["printful-24365", "printful-24366", "printful-24367", "printful-24368", "printful-24369", "printful-24370"]);
const HEATHER_DUST_XS = "printful-10359";
const HEATHER_DUST_S_TO_2XL = new Set(["printful-10360", "printful-10361", "printful-10362", "printful-10363", "printful-10364"]);
const SLOW = new Set([...Array.from(HEATHER_NATURAL), HEATHER_DUST_XS]);

const BACKPROP = "a-ok-backprop-tee"; // 3001 in White and Heather Natural (Bone)
const HALLUCINATION = "hallucination-club-2026-edition"; // 3001 in Navy, Kelly (Green) and Heather Dust (Oat)

type Product = ReturnType<typeof getAllProducts>[number];
type Variant = Product["variants"]["edges"][number]["node"];
const optionOf = (variant: Variant, name: string) =>
  variant.selectedOptions?.find((option) => option.name.toLowerCase() === name)?.value;
const listedColors = (product: Product) =>
  product.options?.find((option) => option.name.toLowerCase() === "color")?.values ?? [];
const sized = (product: Product) =>
  product.variants.edges.map(({ node }) => ({
    color: optionOf(node, "color"),
    size: optionOf(node, "size"),
    available: node.availableForSale,
  }));

function product(handle: string): Product {
  const found = getProductByHandle(handle);
  assert.ok(found, `${handle} is in the catalog`);
  return found;
}

function variantOf(handle: string, color: string, size: string): Variant {
  const variant = product(handle)
    .variants.edges.map((edge) => edge.node)
    .find((node) => optionOf(node, "color") === color && optionOf(node, "size") === size);
  assert.ok(variant, `${handle} has a ${color} / ${size} variant`);
  return variant;
}

function line(handle: string, color: string, size: string): CartItemInput {
  return { variantId: variantOf(handle, color, size).id, quantity: 1, size, color };
}

/** Every catalog variant on one of the slow Printful variants, with its product. */
const slowVariants = getAllProducts().flatMap((item) =>
  item.variants.edges.map(({ node }) => ({ product: item, node })).filter(({ node }) => SLOW.has(node.sku ?? ""))
);

test("every 3001 Heather Natural variant and Heather Dust XS is off sale, matched by Printful variant id", () => {
  assert.equal(slowVariants.length, 7, slowVariants.map(({ product: p, node }) => `${p.handle} ${node.title}`).join(", "));
  for (const { product: p, node } of slowVariants) {
    assert.equal(node.availableForSale, false, `${p.handle} ${node.title} (${node.sku})`);
  }
  // Oat keeps S-2XL; the Bubble hoodie's Bone (Gildan 18500 Sand) is another garment and keeps every size.
  for (const node of product(HALLUCINATION).variants.edges.map((edge) => edge.node)) {
    if (HEATHER_DUST_S_TO_2XL.has(node.sku ?? "")) assert.equal(node.availableForSale, true, node.title);
  }
  const oat = sizesInColor(getClothingSizes(product(HALLUCINATION)), sized(product(HALLUCINATION)), "Oat");
  assert.deepEqual(oat, ["S", "M", "L", "XL", "2XL"]);
  const hoodie = product("a-ok-bubble-hoodie");
  assert.deepEqual(sizesInColor(getClothingSizes(hoodie), sized(hoodie), "Bone"), ["S", "M", "L", "XL", "2XL"]);
});

test("no product on sale lists a colour that has no size on sale, and none is left with no colour", () => {
  for (const item of getAllProducts()) {
    if (!item.availableForSale) continue;
    const listed = listedColors(item);
    for (const color of listed) {
      const onSale = item.variants.edges.some(({ node }) => node.availableForSale && optionOf(node, "color") === color);
      assert.ok(onSale, `${item.handle} lists ${color}, but no size of it is on sale`);
    }
  }
  assert.deepEqual(listedColors(product(BACKPROP)), ["White"]);
  assert.deepEqual(colorsOf(product(BACKPROP)), ["White"]);
  assert.deepEqual(listedColors(product(HALLUCINATION)), ["Navy", "Green", "Oat"]);
});

test("the Backprop tee's page shows no Bone: no photo, swatch of a colour on sale, or words", () => {
  const backprop = product(BACKPROP);
  assert.deepEqual(
    backprop.images.edges.map(({ node }) => node.color),
    ["White"],
    "the gallery shows only colours on sale"
  );
  assert.doesNotMatch(backprop.description, /\bBone\b/);
  assert.doesNotMatch(backprop.descriptionHtml ?? "", /\bBone\b/);
  assert.doesNotMatch(backprop.seo?.description ?? "", /\bBone\b/);
  assert.deepEqual(sizesInColor(getClothingSizes(backprop), sized(backprop), "White"), ["S", "M", "L", "XL", "2XL"]);
});

test("the gift guide, agent pages and structured data name no Bone Backprop and no Oat XS", () => {
  // With Bone gone, every colour left reaches Canada, so the gift guide adds no US-only line.
  assert.equal(giftGuideShippingNote(product(BACKPROP)), null);
  assert.equal(giftGuideShippingNote(product(HALLUCINATION)), "Oat ships to the US only.");

  const guide = buildProductMarkdown(BACKPROP) ?? "";
  assert.match(guide, /^- Colors: White$/m);
  assert.doesNotMatch(guide, /Bone ships/);
  assert.doesNotMatch(guide, /\| Bone \|/, "no Bone row in the Variants table");
  assert.match(guide, /\| White \| XS \| no \|/, "a size off sale in a color on sale still shows, as no");
  assert.doesNotMatch(buildProductMarkdown(HALLUCINATION) ?? "", /\| Oat \| XS \| yes \|/);

  const llms = buildLlmsTxt();
  const backpropLine = llms.split("\n").find((entry) => entry.includes(`/products/${BACKPROP}.md`)) ?? "";
  assert.match(backpropLine, /1 color; sizes S, M, L, XL, 2XL;/);
  assert.doesNotMatch(backpropLine, /Bone/);

  assert.doesNotMatch(JSON.stringify(buildProductJsonLd(product(BACKPROP))), /Bone/);
});

test("the Google and ChatGPT feeds list no Bone Backprop and no Oat XS, and keep Oat S", () => {
  const ids = new Set(slowVariants.map(({ node }) => node.id));
  const google = googleFeedItems();
  assert.equal(google.some((item) => ids.has(item.checkout.variantId)), false);
  assert.equal(google.some((item) => item.color === "Oat" && item.size === "XS"), false);
  assert.ok(google.some((item) => item.checkout.variantId === variantOf(HALLUCINATION, "Oat", "S").id), "Oat S is listed");

  const backpropGroup = product(BACKPROP).id.split("/").pop();
  const hallucinationGroup = product(HALLUCINATION).id.split("/").pop();
  const rows = chatGptFeedRows();
  assert.equal(rows.some((row) => row.group_id === backpropGroup && row.variant_dict.color === "Bone"), false);
  assert.equal(
    rows.some((row) => row.group_id === hallucinationGroup && row.variant_dict.color === "Oat" && row.variant_dict.size === "XS"),
    false
  );
  assert.ok(rows.some((row) => row.group_id === hallucinationGroup && row.variant_dict.color === "Oat" && row.variant_dict.size === "S"));
});

test("checkout refuses Backprop Bone in every size and Oat XS, and sells Backprop White S and Oat S", () => {
  for (const size of ["XS", "S", "M", "L", "XL", "2XL"]) {
    const refused = quoteStoreCheckout([line(BACKPROP, "Bone", size)], { country: null });
    assert.ok("error" in refused, `Backprop Bone ${size} is refused`);
  }
  assert.ok("error" in quoteStoreCheckout([line(HALLUCINATION, "Oat", "XS")], { country: null }), "Oat XS is refused");
  // A size S variant sent with size XS is still an Oat XS, and refused.
  const sentAsS: CartItemInput = { ...line(HALLUCINATION, "Oat", "S"), size: "XS" };
  assert.ok("error" in quoteStoreCheckout([sentAsS], { country: null }), "Oat XS sent on an S variant is refused");
  for (const item of [line(BACKPROP, "White", "S"), line(HALLUCINATION, "Oat", "S")]) {
    const sold = quoteStoreCheckout([item], { country: null });
    assert.ok(!("error" in sold), `${item.color} ${item.size}`);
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

test("the agent checkout and the machine-payments purchase refuse Backprop Bone and Oat XS", async () => {
  const usAddress = {
    name: "Test Buyer",
    address: { line1: "1 Test St", city: "Austin", state: "TX", postal_code: "78701", country: "US" },
  };
  await withoutStripe(async () => {
    for (const item of [line(BACKPROP, "Bone", "M"), line(HALLUCINATION, "Oat", "XS")]) {
      const agent = await agentCheckout(post("https://a-ok.ai/api/acp/checkout", { cart: { items: [item] }, dry_run: true }));
      assert.equal(agent.status, 400, `agent checkout ${item.color} ${item.size}`);

      const handle = item.color === "Bone" ? BACKPROP : HALLUCINATION;
      const mpp = await mppPurchase(
        post("https://a-ok.ai/api/mpp/purchase", {
          items: [{ handle, variantId: item.variantId, quantity: 1, size: item.size, color: item.color }],
          shipping: usAddress,
        })
      );
      assert.equal(mpp.status, 400, `machine-payments purchase ${item.color} ${item.size}`);
      const { error } = (await mpp.json()) as { error: string };
      if (item.color === "Bone") {
        assert.equal(error, "A-OK Backprop Tee in Bone isn't on sale in any size");
      } else {
        // Oat names only the sizes it still sells.
        assert.equal(error, "Hallucination Club v1.0 — 2026 Edition in Oat comes in S, M, L, XL, 2XL");
      }
    }
  });
});
