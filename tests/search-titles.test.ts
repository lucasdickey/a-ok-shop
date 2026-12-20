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
import { isFairMade } from "@/app/lib/fair-made";
import { CATEGORY_FILTERS, SHOP_PAGE_TITLE, categoryPageTitle, categorySearchPage } from "@/app/products/categories";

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
  assert.equal(SHOP_PAGE_TITLE, "AI T-Shirts and Hoodies · A-OK");
  assert.equal(categoryPageTitle(""), SHOP_PAGE_TITLE);
  assert.match(read("app/products/page.tsx"), /path: "\/products",\s+title: categoryPageTitle\(category\),/);
});

test("each category list names itself in the browser tab, on a fresh load and on a switch in place", () => {
  // A fresh load of /products?category=hats said "AI T-Shirts and Hoodies", and a switch from Hoodies to Hats kept
  // the Hoodies title (20 Dec 2026): the chips change the address without loading a page.
  const lists = CATEGORY_FILTERS.filter((filter) => filter.category);
  const titles = lists.map((filter) => categoryPageTitle(filter.category));
  assert.equal(new Set([SHOP_PAGE_TITLE, ...titles]).size, lists.length + 1, `every list its own title: ${titles.join(" | ")}`);
  for (const [index, title] of Array.from(titles.entries())) {
    assert.ok(title.length <= 60, `${title} is ${title.length} characters`);
    assert.match(title, / · A-OK$/);
    assert.doesNotMatch(title, /!|best\b|ultimate|funny/i);
    assert.equal(categoryPageTitle(lists[index].category.toUpperCase()), title, "an address in capitals gets the same title");
  }
  assert.equal(categoryPageTitle("t-shirts"), "T-Shirts for People in AI · A-OK");
  assert.equal(categoryPageTitle("hats"), "Hats for People in AI · A-OK");
  // A list with its own search page keeps that title; an old link's category without a chip gets the shop's.
  assert.equal(categoryPageTitle("hoodies"), categorySearchPage("hoodies")?.title);
  assert.equal(categoryPageTitle("stickers"), SHOP_PAGE_TITLE);
  // The server sends it on a fresh load (above); the browser sets it whenever the category in the address changes.
  assert.match(
    read("app/products/ProductBrowser.tsx"),
    /useEffect\(\(\) => \{\s+document\.title = categoryPageTitle\(category\);\s+\}, \[category\]\);/
  );
});

test("the gift guide speaks the words gift buyers search for", () => {
  assert.equal(GIFT_GUIDE_TITLE, "Gifts for AI and ML Engineers: Joke T-Shirts, Hoodies · A-OK");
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
  // The heading people see says "gifts", the word gift buyers search for.
  assert.match(page, /Gifts for someone\s+<br \/>\s+<span className="text-primary">in AI\.<\/span>/);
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

// Search Console's first days (9-10 December 2026): people look for the shop as "a ok", "aok shop" and
// "a-okay", and the home page sat on page 2-3 for its own name.
test("the home page's title, description and first plain line spell out the A-OK shop's name", () => {
  assert.match(SITE_TITLE, /^A-OK Shop by Apes On Keys/);
  assert.match(SITE_DESCRIPTION, /^The A-OK shop by Apes On Keys: /);
  const home = read("app/page.tsx");
  assert.match(home, /A-OK is the Apes On Keys shop\. Tees and hoodies with jokes for people who build with AI\./);
  assert.ok(home.indexOf("A-OK is the Apes On Keys shop.") < home.indexOf("For the confidently incorrect."));
});

test("the hoodies list has its own search title, address and intro line; other categories stay the shop page", () => {
  const hoodies = categorySearchPage("hoodies");
  assert.ok(hoodies);
  assert.equal(hoodies.path, "/products?category=hoodies");
  assert.equal(hoodies.title, "Hoodies and Sweatshirts for People in AI · A-OK");
  assert.ok(hoodies.title.length <= 60, `title is ${hoodies.title.length} characters`);
  assert.ok(hoodies.description.length <= 160, `description is ${hoodies.description.length} characters`);
  assert.doesNotMatch(`${hoodies.title} ${hoodies.description}`, /!|best\b|ultimate|funny/i);
  assert.deepEqual(categorySearchPage("Hoodies"), hoodies, "an address in capitals gets the same page");
  for (const other of ["", "t-shirts", "hats", "unknown"]) assert.equal(categorySearchPage(other), null, other);

  const metadata = shareMetadata(hoodies);
  assert.equal((metadata.alternates as { canonical: string }).canonical, `${SITE_URL}/products?category=hoodies`);
  const filter = CATEGORY_FILTERS.find((item) => item.category === "hoodies");
  assert.equal(filter?.search?.intro, "Hoodies and sweatshirts for people who work in AI.");
  assert.match(read("app/products/page.tsx"), /categorySearchPage\(category\) \?\? \{\s+path: "\/products",/);
  assert.match(read("app/products/ProductBrowser.tsx"), /\{filter\?\.search && <p [^>]*>\{filter\.search\.intro\}<\/p>\}/);

  const urls = sitemap().map((entry) => entry.url);
  assert.ok(urls.includes(`${SITE_URL}/products?category=hoodies`));
  assert.ok(!urls.some((url) => url.includes("category=t-shirts") || url.includes("category=hats")));
});

test("the three tees that reach page 1 say what they are, for whom, and who makes the shirt", () => {
  const tees = {
    "a-ok-world-model-tee": "World Model T-Shirt for People Who Build AI | A-OK",
    "a-ok-long-context-tee": "Long Context T-Shirt for People Who Work With LLMs | A-OK",
    "a-ok-long-running-tee": "Long-Running Agent T-Shirt for AI Engineers | A-OK",
  };
  for (const [handle, title] of Object.entries(tees)) {
    const product = getProductByHandle(handle);
    assert.ok(product, handle);
    assert.equal(product.seo?.title, title);
    const description = product.seo?.description ?? "";
    assert.ok(description.length <= 155, `${handle} description is ${description.length} characters`);
    assert.match(description, /fair-made Bella \+ Canvas 3001/i, handle);
    // "Fair-made" only where the shop's own maker check passes.
    assert.ok(isFairMade(product), `${handle} is fair-made`);
    assert.doesNotMatch(`${title} ${description}`, /!|best\b|ultimate|funny/i);
  }
});
