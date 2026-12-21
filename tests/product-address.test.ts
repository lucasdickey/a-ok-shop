import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { searchWithChoice } from "@/app/lib/product-choice";

/*
 * A product page opened on a colour or size in its address (?color=Black from a shop tile, ?size=XS
 * from a Google item) kept that value after the shopper picked another, so a reload, bookmark or shared
 * link opened on the old one (21 December 2026, on the Off By One tee). The address now follows the pick.
 */

test("a colour the address names follows the pick, and every other part is kept", () => {
  assert.equal(
    searchWithChoice("?color=Black&src=x01", { color: "White", size: "M" }),
    "?color=White&src=x01",
    "the size isn't added to an address that named none"
  );
  assert.equal(
    searchWithChoice("?src=team-check&color=Black&utm_source=x", { color: "Heather Grey", size: null }),
    "?src=team-check&color=Heather+Grey&utm_source=x",
    "the tag and its place stay as they were"
  );
});

test("a size the address names follows the pick too", () => {
  assert.equal(
    searchWithChoice("?color=Green&size=XS", { color: "Green", size: "L" }),
    "?color=Green&size=L"
  );
  assert.equal(
    searchWithChoice("?color=Green&size=XS", { color: "Black", size: "XL" }),
    "?color=Black&size=XL"
  );
  // No size chosen yet (XS isn't sold in the new colour): the address keeps its size until one is.
  assert.equal(searchWithChoice("?color=Green&size=XS", { color: "White", size: null }), "?color=White&size=XS");
});

test("an address already in step, or one that names neither, is left alone", () => {
  assert.equal(searchWithChoice("?color=Black&src=x01", { color: "Black", size: "M" }), null);
  assert.equal(searchWithChoice("", { color: "White", size: "L" }), null, "a plain address stays plain");
  assert.equal(searchWithChoice("?src=x01", { color: "White", size: "L" }), null);
  assert.equal(searchWithChoice("?color=Black", { color: null, size: null }), null);
});

test("a colour named twice is written once", () => {
  assert.equal(searchWithChoice("?color=Black&color=White", { color: "White", size: null }), "?color=White");
});

test("the product page replaces the address rather than adding a step to Back", () => {
  const page = readFileSync("app/products/[handle]/ProductPageClient.tsx", "utf8");
  assert.match(page, /searchWithChoice\(window\.location\.search/);
  assert.match(page, /window\.history\.replaceState\(/);
  assert.doesNotMatch(page, /pushState|router\.(push|replace)/);
});
