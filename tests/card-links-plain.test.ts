/*
 * Product links carry the product's own address, never a color or a page's visit tag. Tiles pick
 * their color at random on each visit, so a color in the address gave search engines a new address for
 * the same product every time, and on 11 December 2026 Google had never fetched 14 product pages. A
 * plain click still opens the color the link shows, and the size picked on its card. Every product link on a page goes through
 * ProductLink (app/components/product/ProductLink.tsx): shop cards, topic pages, the gift guide and
 * Goes with. This test fails when code writes a color into a product link anywhere else.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { productAddressRedirect, productLinkHrefs } from "@/app/lib/product-link";

const read = (path: string) => readFileSync(path, "utf8");

test("a product link's address is the plain one; a plain click opens the color shown and the size picked", () => {
  assert.deepEqual(productLinkHrefs("a-ok-drift-tee", "Heather Navy"), {
    href: "/products/a-ok-drift-tee",
    clickHref: "/products/a-ok-drift-tee?color=Heather%20Navy",
  });
  assert.deepEqual(productLinkHrefs("a-ok-drift-tee", "Heather Navy", "2XL"), {
    href: "/products/a-ok-drift-tee",
    clickHref: "/products/a-ok-drift-tee?color=Heather%20Navy&size=2XL",
  });
  assert.equal(productLinkHrefs("a-ok-drift-tee", "Black", "").clickHref, "/products/a-ok-drift-tee?color=Black", "no size picked");
  assert.deepEqual(productLinkHrefs("a-ok-cap", undefined), { href: "/products/a-ok-cap", clickHref: "/products/a-ok-cap" });
  assert.deepEqual(productLinkHrefs("a-ok-cap", null), { href: "/products/a-ok-cap", clickHref: "/products/a-ok-cap" });
});

test("ProductLink writes the plain address, and only a plain click opens the color", () => {
  const link = read("app/components/product/ProductLink.tsx");
  assert.match(link, /const \{ href, clickHref \} = productLinkHrefs\(handle, color, size\);/);
  assert.match(link, /<Link \{\.\.\.rest\} href=\{href\} onClick=\{openAsShown\} \/>/);
  // The caller's own click (a count, say) runs first.
  assert.match(link, /onClick\?\.\(event\);\s*if \(event\.defaultPrevented \|\| clickHref === href\) return;/);
  // A new tab or window (modifier keys, middle click) opens the address as written.
  assert.match(link, /event\.metaKey \|\| event\.ctrlKey \|\| event\.shiftKey \|\| event\.altKey \|\| event\.button !== 0\) return;/);
  assert.match(link, /event\.preventDefault\(\);\s*router\.push\(clickHref\);/);
});

test("shop cards, gift and topic cards, and Goes with link products through ProductLink", () => {
  const card = read("app/components/product/ProductCard.tsx");
  assert.match(card, /const link = \{ handle, color: photo\?\.color, size \};/);
  assert.equal((card.match(/<ProductLink\s+\{\.\.\.link\}/g) ?? []).length, 2, "the photo link and the name link");
  assert.doesNotMatch(card, /<Link\b/);

  const goesWith = read("app/components/product/GoesWith.tsx");
  assert.equal((goesWith.match(/<ProductLink\s+handle=\{pick\.handle\}\s+color=\{color\}\s+onClick=\{opened\}/g) ?? []).length, 2);
  assert.doesNotMatch(goesWith, /<Link\b/);

  const gift = read("app/gift-guide/GiftPickCard.tsx");
  assert.match(gift, /<ProductLink handle=\{product\.handle\} color=\{color\} size=\{chosenSize\} className=/);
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

/*
 * A page's visit tag (?src=gift-guide, ?src=press, ...) in a link inside the shop gave search engines
 * one more address per product: on 14 December 2026 Google had products filed under ?src=press,
 * ?src=team and ?src=gift-guide. The shop's links carry no tag; each page's tracker keeps the page's
 * tag for the visit when a link to the shop is clicked (rememberSourceTagIfNone, which never replaces
 * a post's or ad's tag). Only text written for AI agents, which they hand on outside the shop, still
 * carries one.
 */
const MAY_ADD_TAG = new Set(["app/lib/source-tag.ts", "app/lib/agent-docs.ts", "app/lib/agents-page.ts"]);

const TRACKERS: ReadonlyArray<[string, string]> = [
  ["app/gift-guide/GiftGuideTracker.tsx", "/products/"],
  ["app/llm-shirts/LlmShirtsTracker.tsx", "/products/"],
  ["app/ai-agent-shirts/AgentShirtsTracker.tsx", "/products/"],
  ["app/gifts-for-data-scientists/DataScientistsTracker.tsx", "/products/"],
  ["app/components/TopicPageTracker.tsx", "/products/"],
  ["app/press/PressTracker.tsx", "/products/"],
  ["app/wallpapers/WallpapersTracker.tsx", "/products"],
  ["app/agents/AgentsPageTracker.tsx", "/products"],
  ["app/team-orders/TeamOrdersTracker.tsx", "/products"],
];

test("no link inside the shop carries a visit tag", () => {
  const addsTag = sourceFiles("app").filter((path) => !MAY_ADD_TAG.has(path) && /\bwithSourceTag\(/.test(read(path)));
  assert.deepEqual(addsTag, [], "the shop's own links carry no ?src= tag");
  // No card or product link is handed a tag to put in its address.
  const tagsCards = sourceFiles("app").filter((path) => /<(ProductCard|ProductLink)\b[^>]*\bsourceTag=/.test(read(path)));
  assert.deepEqual(tagsCards, []);
  assert.doesNotMatch(read("app/components/product/ProductCard.tsx"), /sourceTag/);
  assert.doesNotMatch(read("app/components/product/ProductLink.tsx"), /sourceTag/);
});

test("each page's tracker keeps the page's tag on a click of any link to the shop", () => {
  for (const [file, prefix] of TRACKERS) {
    const tracker = read(file);
    const escaped = prefix.replace(/\//g, "\\/");
    assert.match(
      tracker,
      new RegExp(`if \\(href\\.startsWith\\('${escaped}'\\)\\) \\{\\s*rememberSourceTagIfNone\\(sourceTag\\);`),
      file
    );
    assert.doesNotMatch(tracker, /src=/, file);
  }
});

test("an address naming a color that isn't on sale moves to the product's address, keeping the rest", () => {
  const onSale = ["Black", "Heather Navy"];
  // A color on sale, or none, shows the page as it is.
  assert.equal(productAddressRedirect("a-ok-drift-tee", {}, onSale), null);
  assert.equal(productAddressRedirect("a-ok-drift-tee", { color: "Heather Navy", src: "x01" }, onSale), null);
  // One taken off sale, never sold, empty or given twice: the plain address.
  assert.equal(productAddressRedirect("a-ok-drift-tee", { color: "Bone" }, onSale), "/products/a-ok-drift-tee");
  assert.equal(productAddressRedirect("a-ok-drift-tee", { color: "bone" }, onSale), "/products/a-ok-drift-tee");
  assert.equal(productAddressRedirect("a-ok-drift-tee", { color: "" }, onSale), "/products/a-ok-drift-tee");
  assert.equal(productAddressRedirect("a-ok-drift-tee", { color: ["Black", "Black"] }, onSale), "/products/a-ok-drift-tee");
  // A product with no colors at all.
  assert.equal(productAddressRedirect("a-ok-cap", { color: "Red" }, []), "/products/a-ok-cap");
  // A post's tag, a team check and utm_ tags still count after the move.
  assert.equal(
    productAddressRedirect("a-ok-drift-tee", { color: "Bone", src: "team-check" }, onSale),
    "/products/a-ok-drift-tee?src=team-check"
  );
  assert.equal(
    productAddressRedirect("a-ok-drift-tee", { utm_source: "x", color: "Bone", utm_content: ["x01", "x02"] }, onSale),
    "/products/a-ok-drift-tee?utm_source=x&utm_content=x01&utm_content=x02"
  );
  // The size chosen for that color goes too, or the page would open on another color with it already picked.
  assert.equal(
    productAddressRedirect("a-ok-drift-tee", { color: "Bone", size: "M", src: "x01" }, onSale, ["S", "M"]),
    "/products/a-ok-drift-tee?src=x01"
  );
  assert.equal(productAddressRedirect("a-ok-drift-tee", { color: "Bone", size: ["M", "L"] }, onSale), "/products/a-ok-drift-tee");
  assert.equal(productAddressRedirect("a-ok-drift-tee", { color: "Bone", src: undefined }, onSale), "/products/a-ok-drift-tee");
});

test("a color or size in other capitals moves to the catalog's spelling, keeping the pick and the rest", () => {
  const colors = ["Black", "Heather Navy"];
  const sizes = ["XS", "S", "M", "L", "XL", "2XL"];
  const move = (params: Record<string, string | string[] | undefined>) =>
    productAddressRedirect("a-ok-drift-tee", params, colors, sizes);
  // Any capitals open the same color, in one move to the catalog's spelling.
  assert.equal(move({ color: "black" }), "/products/a-ok-drift-tee?color=Black");
  assert.equal(move({ color: "BLACK" }), "/products/a-ok-drift-tee?color=Black");
  assert.equal(move({ color: "bLaCk" }), "/products/a-ok-drift-tee?color=Black");
  assert.equal(move({ color: "heather navy" }), "/products/a-ok-drift-tee?color=Heather+Navy");
  // The same for a size.
  assert.equal(move({ size: "xs" }), "/products/a-ok-drift-tee?size=XS");
  assert.equal(move({ size: "2xl" }), "/products/a-ok-drift-tee?size=2XL");
  // Both mended in a single move, every other part kept in its place.
  assert.equal(
    move({ src: "team-check", color: "black", size: "m", utm_source: "x" }),
    "/products/a-ok-drift-tee?src=team-check&color=Black&size=M&utm_source=x"
  );
  // Already spelled as the catalog spells them: no move, so the address settles after one.
  assert.equal(move({ color: "Black", size: "XS", src: "x01" }), null);
  const settled = new URL(move({ color: "black", size: "xs" }) ?? "", "https://a-ok.ai");
  assert.equal(move(Object.fromEntries(settled.searchParams)), null);
  // A color not on sale still goes, and the size with it.
  assert.equal(move({ color: "bone", size: "xs" }), "/products/a-ok-drift-tee");
  // A size the product doesn't sell, or given twice, is left as it is.
  assert.equal(move({ size: "3xl" }), null);
  assert.equal(move({ color: "Black", size: ["m", "L"] }), null);
});

test("the product page moves an off-sale color's address with the colors it offers", () => {
  const page = read("app/products/[handle]/page.tsx");
  // The same list the page opens a requested color from (colorOptions), so the two can't disagree.
  assert.match(
    page,
    /const mendedAddress = productAddressRedirect\(product\.handle, searchParams, colorValues, sizeValues, params\.handle\);\s*if \(mendedAddress\) permanentRedirect\(mendedAddress\);/
  );
  assert.match(page, /colorOptions=\{colorValues\}/);
  // Its canonical address is the plain one whatever the query (shareMetadata), so a tagged or colored address points there.
  assert.match(read("app/lib/share.ts"), /path: `\/products\/\$\{product\.handle\}`/);
});
