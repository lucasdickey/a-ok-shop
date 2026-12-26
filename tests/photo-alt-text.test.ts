import { test } from "node:test";
import assert from "node:assert/strict";
import { designOf, getAllProducts } from "@/app/lib/catalog";
import { productImageEntries } from "@/app/lib/image-sitemap";

/*
 * Google Images ranks a product photo mostly by its alt text, and the image sitemap lists every photo
 * of every on-sale product. So each photo's alt text, as the shop serves it (the product page gallery,
 * product cards and collection grids all read it from the catalog), says what the photo shows: the
 * design's name, the garment and, where the photo is of one colour, that colour. Plain words: the
 * design's name once, and no list of search words.
 */

/** The word a shopper would use for each kind of product, as the catalog's product types name them. */
const GARMENT_WORDS: Record<string, RegExp> = {
  "T-Shirts": /\b(tee|t-shirt)\b/i,
  "Long Sleeve T-Shirts": /\blong[- ]sleeve (tee|t-shirt)\b/i,
  Hoodies: /\bhoodie\b/i,
  Sweatshirts: /\bsweatshirt\b/i,
  Hats: /\bcap\b/i,
  Stickers: /\bsticker\b/i,
  Downloads: /\bdownload\b/i,
};

const MAX_ALT_LENGTH = 200;

const occurrences = (text: string, part: string) => text.split(part).length - 1;

test("every on-sale product photo's alt text names the design, the garment and the photo's colour", () => {
  const problems: string[] = [];
  let photos = 0;
  for (const product of getAllProducts()) {
    const design = designOf(product);
    const garment = GARMENT_WORDS[product.productType];
    assert.ok(garment, `${product.title}: no garment word for the product type "${product.productType}"`);
    for (const { node } of product.images.edges) {
      photos += 1;
      const alt = node.altText;
      const where = `${product.title} (${node.url})`;
      const lower = alt.toLowerCase();
      if (occurrences(lower, design) !== 1) problems.push(`${where}: names the design "${design}" not exactly once: "${alt}"`);
      if (!garment.test(alt)) problems.push(`${where}: names no garment: "${alt}"`);
      if (node.color && !lower.includes(node.color.toLowerCase())) problems.push(`${where}: misses its colour ${node.color}: "${alt}"`);
      if (alt.length > MAX_ALT_LENGTH) problems.push(`${where}: longer than ${MAX_ALT_LENGTH} characters`);
    }
  }
  assert.ok(photos > 0);
  assert.deepEqual(problems, []);
});

test("the image sitemap's photos are the ones checked above, so each one Google gets is described", () => {
  const described = getAllProducts().flatMap((product) => product.images.edges.map(({ node }) => node.url));
  for (const entry of productImageEntries()) {
    for (const image of entry.images) {
      assert.ok(
        described.some((url) => image.endsWith(url)),
        `${image} is in the image sitemap but on no on-sale product`
      );
    }
  }
});
