// findCatalogVariant (app/lib/catalog.ts) reads a list made once. It must answer exactly as a search
// through the catalog in order does, which is what this file compares it with.
import { test } from "node:test";
import assert from "node:assert/strict";
import catalog from "@/product-catalog.json";
import { findCatalogVariant, isSameId } from "@/app/lib/catalog";

const products = catalog.products.edges.map(({ node }) => node);
const ids = products.flatMap((product) => product.variants.edges.map(({ node }) => node.id));

function search(id: string) {
  for (const product of products) {
    const variant = product.variants.edges.find(({ node }) => isSameId(node.id, id))?.node;
    if (variant) return { product, variant };
  }
  return null;
}

/** The very same records, not just equal ones. */
function sameAnswer(id: string) {
  const found = findCatalogVariant(id);
  const expected = search(id);
  assert.equal(found?.product, expected?.product, id);
  assert.equal(found?.variant, expected?.variant, id);
  return found;
}

test("every variant is found by its id, by an id with another prefix, and by its number alone", () => {
  assert.ok(ids.length > 500);
  for (const id of ids) {
    const number = id.match(/(\d+)(?!.*\d)/)?.[1];
    assert.ok(sameAnswer(id), id);
    if (number) {
      assert.ok(sameAnswer(`gid://another-shop/ProductVariant/${number}`));
      assert.ok(sameAnswer(number));
    }
  }
});

test("an id the catalog doesn't have finds nothing", () => {
  for (const id of ["", "0", "x", "gid://a-ok/ProductVariant/", "gid://a-ok/ProductVariant/0", "999999999999999999999999", "constructor", "__proto__"]) {
    assert.equal(sameAnswer(id), null, id);
  }
});
