import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import catalogData from "../product-catalog.json";
import { getAllProducts, getProductByHandle, getProductsByCategory, type Product } from "../app/lib/catalog";
import { garmentFor, isFairMade } from "../app/lib/fair-made";
import { MAKERS } from "../app/lib/product-questions";
import { sizesOnSale } from "../app/lib/sizes";
import { isUsOnly } from "../app/lib/us-only";
import { EUROPE_COLORS } from "../app/lib/europe";
import { pickGoesWith } from "../app/lib/goes-with";
import { describeReason } from "../app/lib/goes-with-card";
import { priceStoreCart } from "../app/lib/store-checkout";
import { expressFor } from "../app/lib/delivery-time";

/*
 * The long-sleeve tees: Long Context, Long-Running and Deepfake on the Bella + Canvas 3501 (Printful product 356),
 * $40, S to 2XL. Black, Navy and Heather Grey (Printful's Athletic Heather) reach Canada in 5-8 business days;
 * Red (15-18) and White (9-11 at 2XL) ship to the US only. No XS: Printful stocks none in Canada, and its times
 * weren't read. Printful's variant ids are the merch note's reading of its catalog, 10 December 2026.
 */

const PRINTFUL_3501: Record<string, number[]> = {
  // S, M, L, XL, 2XL
  Black: [10094, 10095, 10096, 10097, 10098],
  Navy: [10124, 10125, 10126, 10127, 10128],
  "Heather Grey": [10088, 10089, 10090, 10091, 10092],
  White: [10142, 10143, 10144, 10145, 10146],
  Red: [10136, 10137, 10138, 10139, 10140],
};
const SIZES = ["S", "M", "L", "XL", "2XL"];
const COLOURS: Record<string, string[]> = {
  "a-ok-long-context-long-sleeve-tee": ["Black", "Navy", "Heather Grey", "White"],
  "a-ok-long-running-long-sleeve-tee": ["Black", "Navy", "Red"],
  "a-ok-deepfake-long-sleeve-tee": ["Black", "Navy", "Heather Grey", "White", "Red"],
};
const US_ONLY = new Set(["White", "Red"]);

const raw = (catalogData as unknown as { products: { edges: Array<{ node: Product }> } }).products.edges.map((e) => e.node);
const option = (variant: Product["variants"]["edges"][number]["node"], name: string) =>
  variant.selectedOptions.find((o) => o.name === name)?.value;

describe("the long-sleeve tees", () => {
  for (const [handle, colours] of Object.entries(COLOURS)) {
    const product = getProductByHandle(handle)!;
    const record = raw.find((p) => p.handle === handle)!;

    it(`${handle}: on sale at $40, S to 2XL, in its colours`, () => {
      assert.ok(product, "on the shop");
      assert.ok(getProductsByCategory("t-shirts").some((p) => p.handle === handle), "listed with the tees");
      assert.deepEqual(record.options.find((o) => o.name === "Color")?.values, colours);
      assert.deepEqual(sizesOnSale(product), SIZES, "no XS");
      for (const { node } of product.variants.edges) assert.equal(node.price.amount, "40.0");
    });

    it(`${handle}: each colour and size sends the Bella + Canvas 3501's Printful variant`, () => {
      const sent = Object.fromEntries(record.variants.edges.map((e) => [`${option(e.node, "Color")} / ${option(e.node, "Size")}`, e.node.sku]));
      const expected = Object.fromEntries(colours.flatMap((c) => SIZES.map((s, i) => [`${c} / ${s}`, `printful-${PRINTFUL_3501[c][i]}`])));
      assert.deepEqual(sent, expected);
      for (const colour of colours) {
        const file = record.printful?.files[colour] ?? "";
        assert.match(file, /^merch\/2026-12-10-long-sleeve\/a-ok-[a-z-]+-long-sleeve-print(-light-ink)?\.png$/, colour);
      }
    });

    it(`${handle}: White and Red ship to the US only, the rest to the US and Canada too, and none to Europe`, () => {
      for (const colour of colours) {
        assert.equal(isUsOnly(handle, colour), US_ONLY.has(colour), colour);
        const variant = product.variants.edges.find((e) => e.node.selectedOptions?.some((o) => o.value === colour))!.node;
        const priced = priceStoreCart([{ variantId: variant.id, quantity: 1, size: "M", color: colour }]);
        assert.ok(!("error" in priced), colour);
        if (!("error" in priced)) assert.deepEqual([...priced.shippingCountries].sort(), US_ONLY.has(colour) ? ["US"] : ["CA", "US"], colour);
      }
      assert.equal(EUROPE_COLORS[handle], undefined);
    });

    it(`${handle}: made by a maker on a labour group's list`, () => {
      assert.equal(garmentFor(product), "bc3501");
      assert.equal(MAKERS.bc3501?.maker, "Bella + Canvas");
      assert.ok(isFairMade(product));
    });

    it(`${handle}: a picture for every colour, marked as drawn`, () => {
      for (const colour of colours) {
        const image = product.images.edges.find((e) => e.node.color === colour)?.node;
        assert.ok(image, colour);
        assert.match(image.altText, /^Drawn mockup of the .+, not a photo$/);
        assert.ok(existsSync(`public${image.url}`), image.url);
      }
      assert.match(product.descriptionHtml ?? "", /drawn mockups made from the print file, not photos/);
    });

    it(`${handle}: no picture ships for a colour it doesn't sell`, () => {
      const sold = new Set(colours.map((c) => `${handle}-${c.toLowerCase().replace(/ /g, "-")}.webp`));
      for (const dir of ["public/images/products", "public/images/products/sized/384", "public/images/products/sized/640", "public/images/products/sized/1080"]) {
        const shipped = readdirSync(dir).filter((f) => f.startsWith(`${handle}-`) && f.endsWith(".webp"));
        assert.deepEqual(shipped.filter((f) => !sold.has(f)), [], dir);
      }
    });

    it(`${handle}: standard shipping only, since Printful hasn't quoted its express`, () => {
      assert.equal(expressFor([handle]), false);
      assert.equal(expressFor([handle, "a-ok-long-running-tee"]), false, "not with a tee either");
    });
  }

  it("is offered as the same design, as a long-sleeve tee, on its tee's page", () => {
    const tee = getAllProducts().find((p) => p.handle === "a-ok-long-running-tee")!;
    const pick = pickGoesWith(tee, getAllProducts()).find((p) => p.product.handle === "a-ok-long-running-long-sleeve-tee");
    assert.ok(pick, "picked");
    assert.equal(describeReason(pick.reason), "Same design, as a long-sleeve tee");
  });
});
