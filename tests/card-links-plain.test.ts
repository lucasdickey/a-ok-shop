/*
 * Product links carry the product's own address (and a page's visit tag), never a color. Tiles pick
 * their color at random on each visit, so a color in the address gave search engines a new address for
 * the same product every time, and on 11 December 2026 Google had never fetched 14 product pages. A
 * plain click still opens the color the link shows. Every product link on a page goes through
 * ProductLink (app/components/product/ProductLink.tsx): shop cards, topic pages, the gift guide and
 * Goes with. This test fails when code writes a color into a product link anywhere else.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { productLinkHrefs } from "@/app/lib/product-link";

const read = (path: string) => readFileSync(path, "utf8");

test("a product link's address is the plain one; a plain click opens the color shown", () => {
  assert.deepEqual(productLinkHrefs("a-ok-drift-tee", "Heather Navy"), {
    href: "/products/a-ok-drift-tee",
    clickHref: "/products/a-ok-drift-tee?color=Heather%20Navy",
  });
  assert.deepEqual(productLinkHrefs("a-ok-drift-tee", "Black", "gift-guide"), {
    href: "/products/a-ok-drift-tee?src=gift-guide",
    clickHref: "/products/a-ok-drift-tee?color=Black&src=gift-guide",
  });
  assert.deepEqual(productLinkHrefs("a-ok-cap", undefined), { href: "/products/a-ok-cap", clickHref: "/products/a-ok-cap" });
  assert.deepEqual(productLinkHrefs("a-ok-cap", null), { href: "/products/a-ok-cap", clickHref: "/products/a-ok-cap" });
});

test("ProductLink writes the plain address, and only a plain click opens the color", () => {
  const link = read("app/components/product/ProductLink.tsx");
  assert.match(link, /const \{ href, clickHref \} = productLinkHrefs\(handle, color, sourceTag\);/);
  assert.match(link, /<Link \{\.\.\.rest\} href=\{href\} onClick=\{openShownColor\} \/>/);
  // The caller's own click (a count, say) runs first.
  assert.match(link, /onClick\?\.\(event\);\s*if \(event\.defaultPrevented \|\| clickHref === href\) return;/);
  // A new tab or window (modifier keys, middle click) opens the address as written.
  assert.match(link, /event\.metaKey \|\| event\.ctrlKey \|\| event\.shiftKey \|\| event\.altKey \|\| event\.button !== 0\) return;/);
  assert.match(link, /event\.preventDefault\(\);\s*router\.push\(clickHref\);/);
});

test("shop cards, gift and topic cards, and Goes with link products through ProductLink", () => {
  const card = read("app/components/product/ProductCard.tsx");
  assert.match(card, /const link = \{ handle, color: photo\?\.color, sourceTag \};/);
  assert.equal((card.match(/<ProductLink\s+\{\.\.\.link\}/g) ?? []).length, 2, "the photo link and the name link");
  assert.doesNotMatch(card, /<Link\b/);

  const goesWith = read("app/components/product/GoesWith.tsx");
  assert.equal((goesWith.match(/<ProductLink\s+handle=\{pick\.handle\}\s+color=\{color\}\s+onClick=\{opened\}/g) ?? []).length, 2);
  assert.doesNotMatch(goesWith, /<Link\b/);

  const gift = read("app/gift-guide/GiftPickCard.tsx");
  assert.match(gift, /<ProductLink handle=\{product\.handle\} color=\{color\} sourceTag=\{sourceTag\}/);
  assert.doesNotMatch(gift, /<Link\b/);
});

/*
 * Code that writes a color into a product address. Only these may: the shared rule itself; the
 * Google Merchant feed, which lists each color as its own item on purpose; and the cart's and the
 * order page's picks (pickPageHref, GoesWithCart), which are drawn in the shopper's browser from
 * their cart or order and are never in a page's HTML for a search engine to follow.
 */
const MAY_WRITE_COLOR = new Set([
  "app/lib/product-link.ts",
  "app/lib/google-feed.ts",
  "app/lib/goes-with-card.ts",
  "app/components/cart/GoesWithCart.tsx",
]);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

test("no other code writes a color into a product link's address", () => {
  const writesColor = /[?&]color=(\$\{|["'`]\s*\+)|searchParams\.(set|append)\(\s*["'`]color["'`]/;
  const offenders = sourceFiles("app").filter((path) => !MAY_WRITE_COLOR.has(path) && writesColor.test(read(path)));
  assert.deepEqual(offenders, [], "link products with ProductLink, which writes the plain address");
});
