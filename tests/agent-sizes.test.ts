import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { getAllProducts, getProductByHandle } from "@/app/lib/catalog";
import { quoteStoreCheckout } from "@/app/lib/store-checkout";
import { chooseSize, getClothingSizes, isClothing, sizesInColor } from "@/app/lib/sizes";
import { buildLlmsTxt, buildProductMarkdown, describeProduct } from "@/app/lib/agent-docs";
import { GET as storefront } from "@/app/api/storefront/route";

/*
 * Agents are offered only sizes Printful can make: the in-browser agent tools (which read
 * /api/storefront) and the agent-readable pages (/llms.txt, /products/<handle>.md) list sizes by
 * the same rule as the product page and checkout (sizes.ts, sizesInColor). Before, they listed
 * the blank's whole range, so an agent could pick White XS and be refused at the last step.
 */

type StoreProduct = {
  handle: string;
  sizes: string[];
  colors: Array<{ name: string; sizes: string[] }>;
  variants: Array<{ id: string; color?: string; size?: string; available: boolean }>;
};

async function storefrontProducts(): Promise<StoreProduct[]> {
  const response = await storefront();
  const body = (await response.json()) as { products: StoreProduct[] };
  return body.products;
}

const TEE = "a-ok-local-minimum-tee"; // White, Red and more; White XS is off sale
const WHITE_ONLY = "a-ok-virtual-machine-tee";

test("the agent tools' catalog lists each color's own sizes, without White XS", async () => {
  const products = await storefrontProducts();
  const tee = products.find((p) => p.handle === TEE);
  assert.ok(tee);
  assert.deepEqual(tee.colors.find((c) => c.name === "White")?.sizes, ["S", "M", "L", "XL", "2XL"]);
  assert.deepEqual(tee.colors.find((c) => c.name === "Red")?.sizes, ["XS", "S", "M", "L", "XL", "2XL"]);
  // In any color, XS is still sold (Red has it).
  assert.deepEqual(tee.sizes, ["XS", "S", "M", "L", "XL", "2XL"]);

  const vm = products.find((p) => p.handle === WHITE_ONLY);
  assert.ok(vm);
  assert.deepEqual(vm.sizes, ["S", "M", "L", "XL", "2XL"]);
});

test("every size an agent is offered, in every color, is one checkout accepts", async () => {
  let checked = 0;
  for (const product of await storefrontProducts()) {
    for (const color of product.colors) {
      for (const size of color.sizes) {
        // The variant the add_to_cart tool picks: the color's, preferring the size.
        const forColor = product.variants.filter((v) => v.available && v.color === color.name);
        const variant = forColor.find((v) => v.size === size) ?? forColor[0];
        assert.ok(variant, `${product.handle} ${color.name} has a variant on sale`);
        const quote = quoteStoreCheckout([{ variantId: variant.id, quantity: 1, size, color: color.name }], { country: null });
        assert.ok(!("error" in quote), `${product.handle} ${color.name} ${size}: ${"error" in quote ? quote.error : ""}`);
        checked += 1;
      }
    }
  }
  // 991 on 10 December 2026, after the six all-over prints were taken off sale.
  assert.ok(checked > 900, `only ${checked} color and size pairs checked`);
});

test("no color lists a size whose variant in that color is off sale", async () => {
  for (const product of await storefrontProducts()) {
    for (const color of product.colors) {
      for (const size of color.sizes) {
        const offSale = product.variants.some((v) => v.color === color.name && v.size === size && !v.available);
        assert.equal(offSale, false, `${product.handle} ${color.name} ${size}`);
      }
    }
  }
});

test("the add_to_cart size check refuses a size missing in the chosen color, and says which it has", () => {
  const all = ["XS", "S", "M", "L", "XL", "2XL"];
  const white = ["S", "M", "L", "XL", "2XL"];
  assert.deepEqual(chooseSize("XS", all, white, "White"), {
    error: "XS isn't available in White right now.",
    sizes: white,
  });
  assert.deepEqual(chooseSize("xs", all, white, "white"), {
    error: "XS isn't available in white right now.",
    sizes: white,
  });
  assert.deepEqual(chooseSize("m", all, white, "White"), { size: "M" });
  assert.deepEqual(chooseSize(" xs ", all, all, "Red"), { size: "XS" });
  assert.deepEqual(chooseSize(undefined, all, white, "White"), { error: "Choose a size.", sizes: white });
  assert.deepEqual(chooseSize("3XL", all, white, "White"), {
    error: "\"3XL\" isn't a size we print for this product.",
    sizes: white,
  });
});

test("product pages for agents list sizes by color, and say every size is available only when their table agrees", () => {
  const tee = buildProductMarkdown(TEE);
  assert.ok(tee);
  // The sizes line itself follows main's wording (tests/sizes-on-sale-text.test.ts).
  assert.match(tee, /^- Sizes: XS, S, M, L, XL, 2XL \(printed to order; the Variants table below shows which sizes each color comes in\)$/m);
  assert.match(tee, /^- White comes in S, M, L, XL, 2XL only \(XS not available in White right now\)$/m);
  assert.doesNotMatch(tee, /^- Red comes in/m);

  const vm = buildProductMarkdown(WHITE_ONLY);
  assert.ok(vm);
  assert.match(vm, /^- Sizes: S, M, L, XL, 2XL \(printed to order; XS is not available\)$/m);
  // White is its only color, so its sizes are the product's: no extra line.
  assert.doesNotMatch(vm, /comes in/);

  for (const product of getAllProducts()) {
    const page = buildProductMarkdown(product.handle) ?? "";
    if (/^- Sizes: /m.test(page)) assert.equal(/every size is available/.test(page), !/\| no \|/.test(page), product.handle);
    const { sizes, sizesByColor, variants } = describeProduct(product);
    for (const [color, inColor] of Object.entries(sizesByColor)) {
      for (const size of inColor) {
        assert.ok(sizes.includes(size), `${product.handle} ${color} ${size}`);
        assert.ok(!variants.some((v) => v.color === color && v.size === size && !v.available), `${product.handle} ${color} ${size}`);
      }
    }
  }
  // llms.txt names the sizes sold and that each page lists its own (main's wording, tests/sizes-on-sale-text.test.ts).
  assert.doesNotMatch(buildLlmsTxt(), /every size is available/);
  assert.match(buildLlmsTxt(), /each item's page lists its own sizes/);
});

test("the two older hoodies are sold S-2XL, like the shop's other Gildan-style hoodies", () => {
  // The drip hoodie's table lists XS, off sale, so its page says so; 1984 Ape's lists no XS.
  const notes = {
    "1984-ape": "printed to order, so every size is available",
    "ape-ocalypse-drip-dress-for-the-unknown": "printed to order; XS is not available",
  };
  for (const [handle, note] of Object.entries(notes)) {
    const product = getProductByHandle(handle);
    assert.ok(product, handle);
    assert.deepEqual([...getClothingSizes(product)], ["S", "M", "L", "XL", "2XL"], handle);
    const quote = quoteStoreCheckout(
      [{ variantId: product.variants.edges[0].node.id, quantity: 1, size: "XS", color: undefined }],
      { country: null }
    );
    assert.ok("error" in quote, `${handle} XS is refused`);
    const page = buildProductMarkdown(handle) ?? "";
    assert.ok(page.includes(`\n- Sizes: S, M, L, XL, 2XL (${note})\n`), handle);
  }
});

test("Baby Ape's White XS is off sale; its Natural XS and White S-2XL stay", () => {
  const product = getProductByHandle("a-ok-baby-ape-little-operator");
  assert.ok(product);
  const sized = product.variants.edges.map(({ node }) => ({
    color: node.selectedOptions?.find((o) => o.name === "Color")?.value,
    size: node.selectedOptions?.find((o) => o.name === "Size")?.value,
    available: node.availableForSale,
  }));
  assert.deepEqual(sizesInColor(getClothingSizes(product), sized, "White"), ["S", "M", "L", "XL", "2XL"]);
  assert.deepEqual(sizesInColor(getClothingSizes(product), sized, "Natural"), ["XS", "S", "M", "L", "XL", "2XL"]);
  const prices = new Set(product.variants.edges.map(({ node }) => node.price.amount));
  assert.deepEqual(Array.from(prices), ["30.0"]);
});

test("a hoodie sells XS only where the catalog names a Printful variant for it", () => {
  for (const product of getAllProducts()) {
    if (!isClothing(product.productType, product.tags)) continue;
    const isHoodie = [product.productType, ...(product.tags ?? [])].some((t) => /hood|sweat/i.test(t));
    if (!isHoodie || !getClothingSizes(product).includes("XS")) continue;
    const xs = product.variants.edges
      .map(({ node }) => node)
      .filter((node) => node.availableForSale && node.selectedOptions?.some((o) => o.name === "Size" && o.value === "XS"));
    assert.ok(xs.length > 0, `${product.handle} offers XS with no XS variant`);
    for (const node of xs) assert.match(node.sku ?? "", /^printful-\d+$/, `${product.handle} ${node.title}`);
  }
});

test("no product's text promises a size range it isn't sold in, and the list header names none", () => {
  for (const product of getAllProducts()) {
    if (!isClothing(product.productType, product.tags)) continue;
    const text = [product.description, product.descriptionHtml, product.seo?.description ?? ""].join(" ");
    const sizes = getClothingSizes(product);
    for (const match of Array.from(text.matchAll(/\b(XS|S|M|L|XL|2XL)\s*[–-]\s*(XS|S|M|L|XL|2XL)\b/g))) {
      assert.equal(match[1], sizes[0], `${product.handle} says ${match[0]}`);
      assert.equal(match[2], sizes[sizes.length - 1], `${product.handle} says ${match[0]}`);
    }
  }
  const header = readFileSync(path.join(process.cwd(), "app/products/ProductBrowser.tsx"), "utf8");
  assert.doesNotMatch(header, /Printed on demand, XS/);
});
