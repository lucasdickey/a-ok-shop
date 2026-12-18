import { test } from "node:test";
import assert from "node:assert/strict";
import { buildLlmsTxt, buildProductMarkdown } from "@/app/lib/agent-docs";
import { getAllProducts, getProductByHandle, type SimpleProduct } from "@/app/lib/catalog";
import { shareCardSizeRange } from "@/app/lib/share";
import { CLOTHING_SIZES, getClothingSizes, isClothing } from "@/app/lib/sizes";

/*
 * The share cards, each product's page for agents (/products/<handle>.md) and the agents' shop
 * summary (/llms.txt) name only sizes that checkout sells. A size is on sale when its blank has it
 * and at least one variant in that size is on sale (availableForSale in product-catalog.json).
 * Worked out here from the variants themselves, not with the shop's own helper.
 *
 * The Virtual Machine tee comes only in White, and White XS (Printful 9526) is off sale, so it
 * sells S-2XL; its card and agent page once said XS-2XL and "every size is available".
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

test("each agent page lists exactly the sizes on sale, and says every size is available only when each color has it", () => {
  for (const product of clothing) {
    const sizes = onSale(product);
    const line = sizesLine(product);
    assert.ok(line.startsWith(`- Sizes: ${sizes.join(", ")} (`), `${product.handle}: ${line}`);
    const everyColorHasEvery = colorsOnSale(product).every((color) => onSale(product, color).length === sizes.length);
    assert.equal(line.includes("every size is available"), everyColorHasEvery, `${product.handle}: ${line}`);
  }
});

test("the Virtual Machine tee is offered in S-2XL only", () => {
  const tee = getProductByHandle("a-ok-virtual-machine-tee");
  assert.ok(tee, "the Virtual Machine tee is in the catalog");
  assert.deepEqual(onSale(tee), ["S", "M", "L", "XL", "2XL"]);
  assert.equal(shareCardSizeRange(tee), "S–2XL");
  assert.equal(sizesLine(tee), "- Sizes: S, M, L, XL, 2XL (printed to order, so every size is available)");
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
