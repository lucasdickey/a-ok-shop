/*
 * Links to products that left the catalog altogether still stand, on our own design pages for one, and their
 * addresses showed an error page. Each now moves for good to the closest product on sale, or to its kind of item
 * (app/lib/gone-products.ts), as an off-sale product's page does. An address that never was a product's still
 * gets the not-found page.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { getAllProducts, getProductByHandle, getProductsByCategory } from "@/app/lib/catalog";
import { GONE_PRODUCT_HANDLES, goneProductPath } from "@/app/lib/gone-products";
import { keepSourceTag } from "@/app/lib/source-tag";

test("each old address goes to a product on sale, or to a kind of item with something on sale", () => {
  assert.equal(GONE_PRODUCT_HANDLES.length, 10);
  const onSale = new Set(getAllProducts().map((product) => product.handle));
  for (const handle of GONE_PRODUCT_HANDLES) {
    const path = goneProductPath(handle)!;
    const [, product] = /^\/products\/([a-z0-9-]+)$/.exec(path) ?? [];
    const [, category] = /^\/products\?category=(t-shirts|hoodies|hats)$/.exec(path) ?? [];
    assert.ok(product ? onSale.has(product) : category && getProductsByCategory(category).length > 0, `${handle} goes to ${path}`);
  }
  assert.equal(goneProductPath("ape-logo-embroidered"), "/products/a-ok-cap");
  assert.equal(goneProductPath("business-logic-crew-neck-sweatshirt"), "/products?category=hoodies");
  assert.equal(goneProductPath("a-ok-basic-ape"), "/products?category=t-shirts");
});

test("no old address is one the catalog knows, on sale or off, so none hides a product's own page", () => {
  for (const handle of GONE_PRODUCT_HANDLES) {
    assert.equal(handle, handle.toLowerCase());
    assert.equal(getProductByHandle(handle, { includeArchived: true, anyCapitals: true }), null, handle);
  }
});

test("an old address is found in any capitals, and one that never was a product's is not", () => {
  assert.equal(goneProductPath("Ape-Logo-Embroidered"), "/products/a-ok-cap");
  for (const never of ["a-ok-no-such-tee", "ape-logo", "ape-logo-embroidered-0", "", "constructor", "__proto__"]) {
    assert.equal(goneProductPath(never), null, never);
  }
});

test("a post's or ad's tag goes along", () => {
  assert.equal(keepSourceTag(goneProductPath("ape-logo-embroidered")!, { src: "x01", color: "Red" }), "/products/a-ok-cap?src=x01");
  assert.equal(keepSourceTag(goneProductPath("a-ok-basic-ape")!, { src: "x01" }), "/products?category=t-shirts&src=x01");
  const page = readFileSync("app/products/[handle]/page.tsx", "utf8");
  assert.match(page, /if \(gonePath\) permanentRedirect\(keepSourceTag\(gonePath, searchParams\)\);/);
});

test("every product the design pages name opens or moves on", () => {
  const folder = "public/design-concepts";
  const named = readdirSync(folder)
    .filter((file) => /\.(html|js)$/.test(file))
    .flatMap((file) => Array.from(readFileSync(`${folder}/${file}`, "utf8").matchAll(/"handle": "([^"]+)"|href="\/products\/([a-z0-9-]+)"/g)))
    .map((match) => match[1] ?? match[2]);
  assert.ok(named.includes("ape-logo-embroidered"));
  for (const handle of Array.from(new Set(named))) {
    assert.ok(getProductByHandle(handle, { includeArchived: true }) || goneProductPath(handle), `/products/${handle} is a dead link`);
  }
});
