import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NAV_LINKS, currentNavHref } from "@/app/lib/nav-links";
import { CATEGORY_FILTERS } from "@/app/products/categories";

// The header marks the menu entry for the page a shopper is on. The Tees and Hoodies lists are the shop
// page (/products) with a category in the query, so the path alone once marked "The collection" there.

const TEES = "/products?category=t-shirts";
const HOODIES = "/products?category=hoodies";

test("a category list with its own menu entry marks that entry, not The collection", () => {
  assert.equal(currentNavHref("/products", "t-shirts"), TEES);
  assert.equal(currentNavHref("/products", "hoodies"), HOODIES);
  // The shop page reads the category in any case (ProductBrowser lowercases it).
  assert.equal(currentNavHref("/products", "T-Shirts"), TEES);
});

test("the shop page, and a category without an entry of its own, mark The collection", () => {
  assert.equal(currentNavHref("/products", null), "/products");
  assert.equal(currentNavHref("/products", ""), "/products");
  assert.equal(currentNavHref("/products", "hats"), "/products");
});

test("other pages mark their own entry, and a page without one marks none", () => {
  assert.equal(currentNavHref("/gift-guide", null), "/gift-guide");
  assert.equal(currentNavHref("/game", null), "/game");
  // A product's own page sits under /products but has no entry.
  assert.equal(currentNavHref("/products/some-tee", null), null);
  assert.equal(currentNavHref("/", null), null);
  assert.equal(currentNavHref(null, null), null);
  // A category in the query only counts on the page its entry is for.
  assert.equal(currentNavHref("/gift-guide", "t-shirts"), "/gift-guide");
});

test("each menu entry for a category names a chip on the shop page", () => {
  const chips = new Set(CATEGORY_FILTERS.map((filter) => filter.category).filter(Boolean));
  const categoryLinks = NAV_LINKS.filter((link) => link.href.includes("?"));
  assert.ok(categoryLinks.length > 0);
  for (const link of categoryLinks) {
    const url = new URL(link.href, "https://a-ok.ai");
    assert.equal(url.pathname, "/products", link.label);
    assert.ok(chips.has(url.searchParams.get("category") ?? ""), link.label);
  }
});

test("the desktop menu and the phone menu both mark the entry for the address, category included", () => {
  const root = path.resolve(fileURLToPath(import.meta.url), "../..");
  const navbar = readFileSync(path.join(root, "app/components/layout/Navbar.tsx"), "utf8");
  assert.match(navbar, /useSearchParams\(\)\.get\("category"\)/);
  assert.match(navbar, /currentNavHref\(pathname, category\)/);
  assert.equal(navbar.match(/aria-current=\{link\.href === current \? "page" : undefined\}/g)?.length, 2);
});

test("the phone menu closes on any change of address, query included (Back between two lists)", () => {
  // Back from Tees to Hats changes only the query (/products?category=...), as does a chip on the shop
  // page, so a close keyed to the path alone left the menu open over the page.
  const root = path.resolve(fileURLToPath(import.meta.url), "../..");
  const navbar = readFileSync(path.join(root, "app/components/layout/Navbar.tsx"), "utf8");
  assert.match(navbar, /const query = useSearchParams\(\)\.toString\(\);/);
  assert.match(navbar, /useEffect\(\(\) => onChange\(\), \[pathname, query, onChange\]\);/);
  assert.match(navbar, /<OnAddressChange onChange=\{closeMenu\} \/>/);
  assert.match(navbar, /const closeMenu = useCallback\(\(\) => setMenuOpen\(false\), \[\]\);/);
});
