/*
 * A product card's links carry the product's own address (and a page's visit tag), never the
 * tile's color. The color is picked at random on each visit, so a color in the address gave search
 * engines a new address for the same product every time, and on 11 December 2026 Google had never
 * fetched 14 product pages. A plain click still opens the color the tile shows.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const card = readFileSync("app/components/product/ProductCard.tsx", "utf8");

test("the card's links are written with the plain product address", () => {
  assert.match(card, /const plain = `\/products\/\$\{handle\}`;/);
  assert.match(card, /const href = sourceTag \? withSourceTag\(plain, sourceTag\) : plain;/);
  const links = card.match(/<Link\b[^>]*?href=\{([a-zA-Z]+)\}/g) ?? [];
  assert.equal(links.length, 2, "the photo link and the name link");
  for (const link of links) assert.match(link, /href=\{href\}/);
});

test("a plain click opens the tile's color, and a new tab opens the address as written", () => {
  assert.match(card, /const shown = photo\?\.color \? `\$\{plain\}\?color=\$\{encodeURIComponent\(photo\.color\)\}` : plain;/);
  assert.match(card, /event\.metaKey \|\| event\.ctrlKey \|\| event\.shiftKey \|\| event\.altKey \|\| event\.button !== 0\) return;/);
  assert.match(card, /event\.preventDefault\(\);\s*router\.push\(clickHref\);/);
  assert.equal((card.match(/onClick=\{openShownColor\}/g) ?? []).length, 2);
});
