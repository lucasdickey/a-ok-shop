/*
 * A product address typed in other capitals (/products/A-OK-Off-By-One-Tee, from a post, a sticker or
 * a photo of a shirt) opens the product: the page finds it whatever the capitals and moves for good to
 * the catalog's own handle, keeping the whole query (?color=, ?size=, ?src=), in the same single move
 * that mends a color or size in other capitals (tests/card-links-plain.test.ts). An address that names
 * no product still gets the not-found page.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { getAllProducts, getProductByHandle } from "@/app/lib/catalog";
import { productAddressRedirect } from "@/app/lib/product-link";

const catalogHandles = (): string[] => {
  const raw = JSON.parse(readFileSync("product-catalog.json", "utf8")) as {
    products: { edges: { node: { handle: string } }[] };
  };
  return raw.products.edges.map(({ node }) => node.handle);
};

test("no two catalog handles differ only in capitals, so a match in any capitals is never ambiguous", () => {
  const handles = catalogHandles();
  const lower = new Set(handles.map((handle) => handle.toLowerCase()));
  assert.equal(lower.size, handles.length);
});

test("a handle in other capitals finds the product only when asked to", () => {
  const product = getAllProducts().find((one) => one.handle === "a-ok-off-by-one-tee");
  assert.ok(product, "the example product is on sale");
  for (const typed of ["A-OK-Off-By-One-Tee", "A-OK-OFF-BY-ONE-TEE", "a-ok-off-by-one-TEE"]) {
    assert.equal(getProductByHandle(typed, { anyCapitals: true })?.handle, "a-ok-off-by-one-tee", typed);
    // Every other caller (checkout, orders, the agent routes) still matches exactly.
    assert.equal(getProductByHandle(typed), null, typed);
  }
  assert.equal(getProductByHandle("a-ok-off-by-one-tee", { anyCapitals: true })?.handle, "a-ok-off-by-one-tee");
  // A product off sale is found in other capitals only among the archived ones.
  assert.equal(getProductByHandle("A-OK-Monkey-Master", { anyCapitals: true }), null);
  assert.equal(
    getProductByHandle("A-OK-Monkey-Master", { includeArchived: true, anyCapitals: true })?.handle,
    "a-ok-monkey-master"
  );
  // An address that names no product finds nothing.
  assert.equal(getProductByHandle("A-OK-No-Such-Tee", { anyCapitals: true }), null);
  assert.equal(getProductByHandle("A-OK-No-Such-Tee", { includeArchived: true, anyCapitals: true }), null);
});

test("a handle typed in other capitals moves to the catalog's handle, keeping the whole query", () => {
  const colors = ["Black", "Heather Navy"];
  const sizes = ["XS", "S", "M", "L", "XL", "2XL"];
  const move = (typed: string, params: Record<string, string | string[] | undefined>) =>
    productAddressRedirect("a-ok-off-by-one-tee", params, colors, sizes, typed);
  assert.equal(move("A-OK-Off-By-One-Tee", {}), "/products/a-ok-off-by-one-tee");
  assert.equal(
    move("A-OK-Off-By-One-Tee", { color: "Black", size: "M", src: "x01" }),
    "/products/a-ok-off-by-one-tee?color=Black&size=M&src=x01"
  );
  assert.equal(
    move("A-OK-Off-By-One-Tee", { src: "team-check", utm_source: "x", size: ["M", "L"] }),
    "/products/a-ok-off-by-one-tee?src=team-check&utm_source=x&size=M&size=L"
  );
  // The handle, a color and a size in other capitals are all mended in one move.
  assert.equal(
    move("A-OK-OFF-BY-ONE-TEE", { color: "heather navy", size: "xl", src: "x01" }),
    "/products/a-ok-off-by-one-tee?color=Heather+Navy&size=XL&src=x01"
  );
  // The catalog's own handle, with nothing to mend, shows the page as it is, so the address settles.
  assert.equal(move("a-ok-off-by-one-tee", { color: "Black", src: "x01" }), null);
  assert.equal(productAddressRedirect("a-ok-off-by-one-tee", { color: "Black" }, colors, sizes), null);
});

test("the product page finds a product in any capitals and moves to its own handle", () => {
  const page = readFileSync("app/products/[handle]/page.tsx", "utf8");
  assert.match(page, /const product = await getProductByHandle\(params\.handle, \{ anyCapitals: true \}\);/);
  // An off-sale product typed in other capitals still moves to its category, and anything else is not found.
  assert.match(
    page,
    /const offSale = getProductByHandle\(params\.handle, \{ includeArchived: true, anyCapitals: true \}\);\s*\/\/[^\n]*\n\s*if \(offSale\) permanentRedirect\([^\n]*\);\s*notFound\(\);/
  );
  assert.match(page, /productAddressRedirect\(product\.handle, searchParams, colorValues, sizeValues, params\.handle\)/);
});
