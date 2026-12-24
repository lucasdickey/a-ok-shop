import { test } from "node:test";
import assert from "node:assert/strict";
import { buildLlmsTxt, buildProductMarkdown } from "@/app/lib/agent-docs";
import { getAllProducts, getProductByHandle, type SimpleProduct } from "@/app/lib/catalog";
import { shareCardSizeRange } from "@/app/lib/share";
import { CLOTHING_SIZES, getClothingSizes, isClothing, sizesOnSale } from "@/app/lib/sizes";

/*
 * The share cards, each product's page for agents (/products/<handle>.md) and the agents' shop
 * summary (/llms.txt) name only sizes that checkout sells. A size is on sale when its blank has it
 * and at least one variant in that size is on sale (availableForSale in product-catalog.json).
 * Worked out here from the variants themselves, not with the shop's own helper.
 *
 * The Virtual Machine tee comes only in White, and White XS (Printful 9526) is off sale, so it
 * sells S-2XL; its card and agent page once said XS-2XL and "every size is available". Ten agent
 * pages, the Day 2 Monkey hoodie's among them, went on saying so above a table with XS marked "no".
 */

const clothing = getAllProducts().filter((product) => isClothing(product.productType, product.tags));

const optionOf = (node: SimpleProduct["variants"]["edges"][number]["node"], name: string) =>
  node.selectedOptions?.find((option) => option.name.toLowerCase() === name)?.value;

/** The sizes on sale in `color`, or in any color when none is given. */
function onSale(product: SimpleProduct, color?: string): string[] {
  const nodes = product.variants.edges.map((edge) => edge.node).filter((node) => !color || optionOf(node, "color") === color);
  // Variants with no size option take any of the blank's sizes, picked in the cart.
  if (!nodes.some((node) => optionOf(node, "size"))) return [...getClothingSizes(product)];
  return getClothingSizes(product).filter((size) =>
    nodes.some((node) => optionOf(node, "size") === size && node.availableForSale)
  );
}

function colorsOnSale(product: SimpleProduct): string[] {
  const colors = product.variants.edges.filter((edge) => edge.node.availableForSale).map((edge) => optionOf(edge.node, "color"));
  return Array.from(new Set(colors.filter((color): color is string => Boolean(color))));
}

function sizesLine(product: SimpleProduct): string {
  const line = buildProductMarkdown(product.handle)?.split("\n").find((entry) => entry.startsWith("- Sizes: "));
  assert.ok(line, `${product.handle}'s agent page has a sizes line`);
  return line;
}

test("the clothing in the catalog all comes in sizes, every one checked below", () => {
  assert.ok(clothing.length >= 50, `only ${clothing.length} clothing items`);
  for (const product of clothing) assert.ok(onSale(product).length > 0, `${product.handle} sells no size`);
});

test("each share card's size range runs from the first to the last size on sale in the color its photo shows", () => {
  for (const product of clothing) {
    const color = product.images.edges[0]?.node.color;
    // A photo with no color can't say which sizes it shows: every clothing card's photo names one.
    assert.ok(color, `${product.handle}'s first photo names its color`);
    const sizes = onSale(product, color);
    assert.ok(sizes.length > 0, `${product.handle}'s first photo shows ${color}, which sells no size`);
    assert.equal(shareCardSizeRange(product), `${sizes[0]}–${sizes[sizes.length - 1]}`, product.handle);
  }
});

test("the Self-Replicating Tee's card, which shows White, says S–2XL though Black sells XS", () => {
  // Its card once said XS–2XL beside the White tee, whose White XS is off sale.
  const tee = getProductByHandle("a-ok-self-replicating-tee");
  assert.ok(tee, "the Self-Replicating Tee is in the catalog");
  assert.equal(tee.images.edges[0]?.node.color, "White");
  assert.deepEqual(onSale(tee, "Black"), CLOTHING_SIZES);
  assert.equal(shareCardSizeRange(tee), "S–2XL");
});

test("each agent page lists exactly the sizes on sale, and says every size is available only when no color on sale lacks one", () => {
  for (const product of clothing) {
    const sizes = onSale(product);
    const line = sizesLine(product);
    assert.ok(line.startsWith(`- Sizes: ${sizes.join(", ")} (`), `${product.handle}: ${line}`);
    const colors = colorsOnSale(product);
    const nothingOffSale = product.variants.edges.every(
      ({ node }) => node.availableForSale || !colors.includes(optionOf(node, "color") ?? "")
    );
    assert.equal(line.includes("every size is available"), nothingOffSale, `${product.handle}: ${line}`);
  }
});

test("each agent page agrees with sizesOnSale and with its own Variants table, for every product and color on sale", () => {
  const wrong: string[] = [];
  let checked = 0;
  for (const product of getAllProducts()) {
    const { handle } = product;
    const page = buildProductMarkdown(handle);
    assert.ok(page, `${handle} has an agent page`);
    const colors = colorsOnSale(product);
    const named = page.match(/^- Colors: (.+)$/m)?.[1].split(", ") ?? [];
    assert.deepEqual([...named].sort(), [...colors].sort(), `${handle} names the colors on sale and no other`);
    if (!isClothing(product.productType, product.tags)) continue;

    const line = sizesLine(product);
    const table = Array.from(page.matchAll(/^\| gid:\S+ \| (.*?) \| (.*?) \| (yes|no) \|$/gm));
    for (const color of colors) {
      checked += 1;
      const sizes = sizesOnSale(product, color);
      const rows = table.filter(([, rowColor]) => rowColor === color);
      assert.ok(rows.length > 0, `${handle}'s table lists ${color}`);
      for (const [, , size, sold] of rows) {
        if (!CLOTHING_SIZES.includes(size)) continue; // "any size listed above"
        assert.equal(sold, sizes.includes(size) ? "yes" : "no", `${handle} ${color} ${size}`);
        if (sold === "no" && line.includes("every size is available")) wrong.push(`${handle} ${color} ${size}`);
      }
    }
  }
  assert.ok(checked > clothing.length, `only ${checked} colors checked`);
  assert.deepEqual(wrong, [], "pages that say every size is available above a table that marks one off sale");
});

test("the Day 2 Monkey hoodie's agent page says XS is not available", () => {
  const hoodie = getProductByHandle("same-vibes-but-more");
  assert.ok(hoodie, "the Day 2 Monkey hoodie is in the catalog");
  assert.equal(sizesLine(hoodie), "- Sizes: S, M, L, XL, 2XL (printed to order; XS is not available)");
});

test("the Virtual Machine tee is offered in S-2XL only", () => {
  const tee = getProductByHandle("a-ok-virtual-machine-tee");
  assert.ok(tee, "the Virtual Machine tee is in the catalog");
  assert.deepEqual(onSale(tee), ["S", "M", "L", "XL", "2XL"]);
  assert.equal(shareCardSizeRange(tee), "S–2XL");
  assert.equal(sizesLine(tee), "- Sizes: S, M, L, XL, 2XL (printed to order; XS is not available)");
});

test("the agents' shop summary names every size sold, and that some items start later", () => {
  const line = buildLlmsTxt()
    .split("\n")
    .find((entry) => entry.startsWith("Every tee and hoodie is printed when it's ordered"));
  assert.ok(line, "llms.txt has its sizes line");
  const sold = new Set(clothing.flatMap((product) => onSale(product)));
  assert.ok(line.includes(`in sizes ${CLOTHING_SIZES.filter((size) => sold.has(size)).join(", ")}`), line);

  const short = clothing.filter((product) => onSale(product).length < CLOTHING_SIZES.length);
  if (short.length === 0) {
    assert.ok(!line.includes("("), line);
    return;
  }
  // "some start at S" only when every shorter item sells one unbroken run from S to the largest size.
  const start = onSale(short[0])[0];
  const run = CLOTHING_SIZES.slice(CLOTHING_SIZES.indexOf(start)).join();
  if (short.every((product) => onSale(product).join() === run)) assert.ok(line.includes(`some start at ${start}`), line);
  else assert.ok(line.includes("some come in fewer"), line);
  assert.ok(line.includes("each item's page lists its own sizes"), line);
});
