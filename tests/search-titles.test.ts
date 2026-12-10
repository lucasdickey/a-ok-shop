import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sitemap from "@/app/sitemap";
import { getProductByHandle } from "@/app/lib/catalog";
import { GIFT_GUIDE_DESCRIPTION, GIFT_GUIDE_GROUPS, GIFT_GUIDE_TITLE } from "@/app/lib/gift-guide";
import { MONTHLY_DEAL, MONTHLY_DEAL_DESCRIPTION, MONTHLY_DEAL_TITLE, monthlyDealName } from "@/app/lib/monthly-deal";
import {
  SITE_DESCRIPTION,
  SITE_SHARE_DESCRIPTION,
  SITE_SHARE_TITLE,
  SITE_TITLE,
  productShareMetadata,
  shareMetadata,
} from "@/app/lib/share";
import { SITE_URL } from "@/app/lib/site";

// What search engines read: titles and descriptions that say what the shop sells, in plain words,
// and every page in the sitemap with its own title and address.

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

/** Letters a search engine reads as noise: the upside-down mark's glyphs. */
const UPSIDE_DOWN = /[ꓘ∀]/;

test("the home page's search title and description say what is sold, in plain letters", () => {
  assert.doesNotMatch(SITE_TITLE, UPSIDE_DOWN);
  assert.match(SITE_TITLE, /tees and hoodies/i);
  assert.match(SITE_TITLE, /\bAI\b/);
  assert.match(SITE_TITLE, /Apes On Keys/);
  assert.ok(SITE_TITLE.length <= 60, `title is ${SITE_TITLE.length} characters`);
  assert.doesNotMatch(SITE_DESCRIPTION, UPSIDE_DOWN);
  assert.match(SITE_DESCRIPTION, /tees and hoodies/i);
  assert.ok(SITE_DESCRIPTION.length <= 160, `description is ${SITE_DESCRIPTION.length} characters`);
  assert.doesNotMatch(`${SITE_TITLE} ${SITE_DESCRIPTION}`, /!|best|ultimate|funny/i);
});

test("a shared home page link keeps the brand's upside-down mark; search doesn't see it", () => {
  const home = shareMetadata({
    path: "/",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    shareTitle: SITE_SHARE_TITLE,
    shareDescription: SITE_SHARE_DESCRIPTION,
  });
  assert.equal(home.title, SITE_TITLE);
  assert.equal((home.alternates as { canonical: string }).canonical, `${SITE_URL}/`);
  assert.equal((home.openGraph as { title: string }).title, "ꓘO-∀ - A-OK Merch");
  assert.equal((home.twitter as { title: string }).title, "ꓘO-∀ - A-OK Merch");
  assert.match(read("app/page.tsx"), /title: SITE_TITLE,\s+description: SITE_DESCRIPTION,\s+shareTitle: SITE_SHARE_TITLE,/);
  // The site-wide fallback: plain for search, the mark on cards.
  const layout = read("app/layout.tsx");
  assert.match(layout, /^\s+title: SITE_TITLE,\n\s+description: SITE_DESCRIPTION,/m);
  assert.match(layout, /openGraph: \{\n\s+title: SITE_SHARE_TITLE,/);
});

test("the shop page's title says what is sold", () => {
  assert.match(read("app/products/page.tsx"), /title: "AI T-Shirts and Hoodies · A-OK",/);
});

test("the gift guide speaks the words gift buyers search for", () => {
  assert.equal(GIFT_GUIDE_TITLE, "Gifts for AI and ML Engineers: Tees and Hoodies · A-OK");
  assert.ok(GIFT_GUIDE_TITLE.length <= 60);
  assert.match(GIFT_GUIDE_DESCRIPTION, /^Gift ideas for someone who works in AI: /);
  assert.ok(GIFT_GUIDE_DESCRIPTION.length <= 160);
  const titles = GIFT_GUIDE_GROUPS.map((group) => group.title);
  assert.ok(titles.includes("For an ML engineer who trains models"));
  assert.ok(titles.includes("For an AI engineer who builds agents"));
  assert.ok(titles.includes("For a researcher who reads every paper"));
  assert.ok(titles.includes("For someone who thinks about AI safety"));
  const page = read("app/gift-guide/page.tsx");
  // The same words a visitor reads, with "data scientists" leading to that page (app/gifts-for-data-scientists).
  assert.match(
    page,
    /For AI engineers, machine learning engineers,\{" "\}\s+<Link href="\/gifts-for-data-scientists">data scientists<\/Link> and researchers/
  );
  assert.match(page, /<li>\{deliveryTime\(\)\}<\/li>/);
  assert.match(page, /<Link href="\/team-orders">Team orders<\/Link> ship to one address\./);
  // The heading people see stays as it was.
  assert.match(page, /For someone\s+<br \/>\s+<span className="text-primary">in AI\.<\/span>/);
});

test("the Infinite Monkeys Tee's search title names the theorem people search for", () => {
  // Archived (off sale) since 10 December 2026; its record, search title included, is kept for its return.
  const product = getProductByHandle("a-ok-infinite-monkeys-tee", { includeArchived: true });
  assert.ok(product);
  assert.equal(product.seo?.title, "A-OK Infinite Monkeys Tee | Infinite Monkey Theorem Shirt");
  assert.equal(productShareMetadata(product).title, "A-OK Infinite Monkeys Tee | Infinite Monkey Theorem Shirt");
});

test("the monthly deal's page has its own title and address, built from the deal", () => {
  assert.equal(monthlyDealName("A-OK DAY 2 MONKEY HOODIE"), "Day 2 Monkey Hoodie");
  assert.equal(MONTHLY_DEAL_TITLE, `Monthly deal: ${monthlyDealName(MONTHLY_DEAL.title)} · A-OK`);
  assert.ok(MONTHLY_DEAL_DESCRIPTION.includes(monthlyDealName(MONTHLY_DEAL.title)));
  // No price comparison in search: no dollar figure, no "down from", "was", "off" or "save".
  assert.doesNotMatch(MONTHLY_DEAL_DESCRIPTION, /\$/);
  assert.ok(!MONTHLY_DEAL_DESCRIPTION.includes(String(MONTHLY_DEAL.originalPrice)));
  assert.doesNotMatch(MONTHLY_DEAL_DESCRIPTION, /down from|\bwas\b|\boff\b|\bsave/i);
  for (const color of MONTHLY_DEAL.colors) assert.ok(MONTHLY_DEAL_DESCRIPTION.includes(color), color);
  assert.ok(MONTHLY_DEAL_TITLE.length <= 60);
  const layout = read("app/monthly-deals/layout.tsx");
  assert.match(layout, /path: "\/monthly-deals",\s+title: MONTHLY_DEAL_TITLE,\s+description: MONTHLY_DEAL_DESCRIPTION,/);
  // Its thank-you page is one buyer's order: out of search.
  assert.match(read("app/monthly-deals/success/layout.tsx"), /robots: \{ index: false/);
});

test("the policy pages have their own address; design explorations and the gallery stay out of search", () => {
  for (const name of ["terms", "returns", "privacy"]) {
    assert.match(read(`app/${name}/page.tsx`), new RegExp(`shareMetadata\\(\\{\\s+path: '/${name}',`), name);
  }
  const concepts = read("app/concepts/page.tsx");
  assert.match(concepts, /path: "\/concepts",/);
  assert.match(concepts, /robots: \{ index: false, follow: true \}/);
  const gallery = read("app/gallery/layout.tsx");
  assert.match(gallery, /path: "\/gallery",/);
  assert.match(gallery, /robots: \{ index: false, follow: true \}/);
});

test("the sitemap lists the pages meant for search, and none kept out of it", () => {
  const urls = sitemap().map((entry) => entry.url);
  for (const page of ["/", "/products", "/gift-guide", "/llm-shirts", "/team-orders", "/agents", "/returns", "/terms", "/privacy"]) {
    assert.ok(urls.includes(`${SITE_URL}${page}`), page);
  }
  // The monthly deal stays out too: its hoodie has no maker or delivery time on record.
  for (const page of ["/gallery", "/concepts", "/monthly-deals", "/monthly-deals/success", "/test-discount"]) {
    assert.ok(!urls.includes(`${SITE_URL}${page}`), page);
  }
  assert.equal(new Set(urls).size, urls.length, "an address appears twice");
});
