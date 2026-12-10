import { describe, it } from "node:test";
import assert from "node:assert/strict";
import catalogData from "../product-catalog.json";
import { getClothingSizes, isClothing, sizesInColor } from "../app/lib/sizes";
import { isPrintFilePath, printfulThreadColors } from "../app/lib/printful";
import { compareWithRecord } from "../scripts/print-file-check";
import type { Product } from "../app/lib/catalog";

const products = (catalogData as unknown as { products: { edges: Array<{ node: Product }> } }).products.edges.map((e) => e.node);
const onSale = products.filter((p) => !p.archived);
const option = (variant: Product["variants"]["edges"][number]["node"], name: string) =>
  variant.selectedOptions.find((o) => o.name === name)?.value;

describe("catalog data for Printful", () => {
  it("offers every garment only in sizes Printful makes it in (B4)", () => {
    for (const product of onSale.filter((p) => p.variants.edges.some((e) => e.node.sku?.startsWith("printful-")))) {
      if (!isClothing(product.productType, product.tags)) continue;
      const colors = product.options.find((o) => o.name === "Color")?.values ?? [];
      const sized = product.variants.edges.map((e) => ({
        color: option(e.node, "Color"),
        size: option(e.node, "Size"),
        available: e.node.availableForSale,
      }));
      for (const color of colors) {
        // Every size the shop offers in this color (a color can lack one, like White XS).
        for (const size of sizesInColor(getClothingSizes(product), sized, color)) {
          const variant = product.variants.edges
            .map((e) => e.node)
            .find((v) => v.availableForSale && option(v, "Color") === color && option(v, "Size") === size);
          assert.ok(variant, `${product.handle}: ${color} / ${size} is offered but has no variant for sale`);
          assert.match(variant.sku ?? "", /^printful-\d+$/, `${product.handle}: ${color} / ${size} has no Printful variant`);
        }
      }
    }
  });

  it("takes XS off the Gildan 18500 hoodies, which the blank doesn't come in", () => {
    for (const handle of ["a-ok-escape-key-hoodie", "a-ok-drift-hoodie", "a-ok-deepfake-hoodie"]) {
      const product = products.find((p) => p.handle === handle)!;
      assert.deepEqual([...getClothingSizes(product)], ["S", "M", "L", "XL", "2XL"]);
      assert.ok(product.variants.edges.every((e) => option(e.node, "Size") !== "XS" || !e.node.availableForSale));
    }
  });

  it("names a print file in the archive for every colour of a product with a Printful design", () => {
    const withDesign = onSale.filter((p) => p.printful);
    assert.ok(withDesign.length >= 42, `only ${withDesign.length} products have a Printful design`);
    for (const product of withDesign) {
      const design = product.printful!;
      assert.ok(["front", "all-over", "embroidery_front"].includes(design.placement), product.handle);
      if (design.placement === "embroidery_front") {
        assert.ok(printfulThreadColors(design.threadColors), `${product.handle}: no thread colours from Printful's list`);
      }
      if (design.libraryFile) {
        // Art that lives only in Printful's file library: one file, by its id, for every colour.
        assert.equal(design.placement, "front", `${product.handle}: a library file is a front print`);
        assert.ok(Number.isSafeInteger(design.libraryFile.id) && design.libraryFile.id > 0, `${product.handle}: library file id`);
        assert.deepEqual(design.files, {}, `${product.handle}: a library file or archive files, not both`);
        const at = design.libraryFile.position;
        assert.ok(at.width > 0 && at.height > 0 && at.top >= 0 && at.left >= 0, `${product.handle}: position`);
        assert.ok(at.left + at.width <= at.area_width && at.top + at.height <= at.area_height, `${product.handle}: prints inside the area`);
        continue;
      }
      for (const color of product.options.find((o) => o.name === "Color")?.values ?? []) {
        const path = design.files[color];
        assert.ok(path, `${product.handle}: no print file for ${color}`);
        assert.ok(isPrintFilePath(path), `${product.handle}: ${path}`);
      }
    }
  });

  it("checks a Printful library file against the archive's record, colour by colour", () => {
    const babyApe = products.find((p) => p.handle === "a-ok-baby-ape-little-operator")!;
    const variants = Object.fromEntries(
      babyApe.variants.edges.map((e) => [`${option(e.node, "Color")} / ${option(e.node, "Size")}`, (e.node.sku ?? "").replace(/^printful-/, "")])
    );
    const record = (fileId: number) =>
      new Map([["a-ok-baby-ape-little-operator", [{ folder: "merch/x", record: { handle: "a-ok-baby-ape-little-operator", variants, colors: [{ color: "White", printfulFile: fileId }, { color: "Natural", printfulFile: fileId }] } }]]]);
    assert.deepEqual(compareWithRecord(babyApe, record(1099781453)), []);
    assert.equal(compareWithRecord(babyApe, record(42)).length, 2);
  });
});
