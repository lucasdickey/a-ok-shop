import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildProductJsonLd, productJsonLdOffers, productMarkdownUrl, productUrl } from "@/app/lib/agent-docs";
import { getAllProducts } from "@/app/lib/catalog";
import { productShareMetadata, shareMetadata } from "@/app/lib/share";
import { SITE_URL } from "@/app/lib/site";
import { GIFT_GUIDE_PATH } from "@/app/lib/gift-guide";
import { LLM_SHIRTS_PATH } from "@/app/lib/llm-shirts";
import { AGENT_SHIRTS_PATH } from "@/app/lib/agent-shirts";
import { DATA_SCIENTISTS_PATH } from "@/app/lib/data-scientist-gifts";
import { TOPIC_PAGES, topicPageMetadata } from "@/app/lib/topic-pages";
import { CATEGORY_FILTERS, categorySearchPage } from "@/app/products/categories";
import sitemap from "@/app/sitemap";

/**
 * One web address per page. Shop links add ?color= (which photo shows) and ?src= (which page sent
 * the visitor), so Google meets one product at many addresses. Each page must name the same plain
 * address as its main one (canonical) whatever tags the visit came with, or search results split.
 * Google's own check on 12 Dec 2026 found a ?color= product address indexed as its own page; its
 * last crawl (2 Dec) predated the canonical tag (8 Dec). These tests keep the tag from slipping.
 */

const read = (path: string) => readFileSync(path, "utf8");
const canonicalOf = (metadata: { alternates?: unknown }) => (metadata.alternates as { canonical: string }).canonical;

test("the product page builds its main address from the product alone, never from a link's tags", () => {
  const page = read("app/products/[handle]/page.tsx");
  const metadataFunction = page.match(/export async function generateMetadata\(([^)]*)\)[\s\S]*?\n\}/);
  assert.ok(metadataFunction, "generateMetadata not found on the product page");
  const [whole, args] = metadataFunction;
  // A tagged visit (?color=White&src=llm-shirts) arrives as searchParams: the metadata never reads them.
  assert.doesNotMatch(args, /searchParams/);
  assert.doesNotMatch(whole, /searchParams|color|src/);
  // It adds the Markdown copy beside the canonical, keeping the canonical in place.
  assert.match(whole, /const metadata = productShareMetadata\(product\);/);
  assert.match(whole, /alternates: \{ \.\.\.metadata\.alternates, types: \{ "text\/markdown": productMarkdownUrl\(product\.handle\) \} \}/);
});

test("every product names its plain address as main, in its tags, its card and its product data", () => {
  for (const product of getAllProducts()) {
    const plain = `${SITE_URL}/products/${product.handle}`;
    const metadata = productShareMetadata(product);
    // What the page serves: the share tags plus the Markdown copy, as generateMetadata merges them.
    const served = { ...metadata, alternates: { ...metadata.alternates, types: { "text/markdown": productMarkdownUrl(product.handle) } } };
    assert.equal(canonicalOf(served), plain, product.handle);
    assert.equal((served.openGraph as { url: string }).url, plain, product.handle);

    const data = buildProductJsonLd(product);
    assert.equal(data.url, plain, `${product.handle}: product data url`);
    // A single Product's offer is the plain address. A ProductGroup's variant offer is the address that picks its
    // colour and size, as Google asks of variants on one page and as the feed links it; never a visit tag.
    for (const offer of productJsonLdOffers(data)) {
      if (data["@type"] === "Product") assert.equal(offer.url, plain, `${product.handle}: offer url`);
      else assert.match(offer.url, new RegExp(`^${plain.replace(/[.?]/g, "\\$&")}\\?color=[^&]+&size=[^&]+$`), `${product.handle}: offer url`);
    }
    assert.equal(productUrl(product.handle), plain);
  }
});

test("the sitemap lists each product once, at its plain address", () => {
  const productEntries = sitemap()
    .map((entry) => entry.url)
    .filter((url) => url.startsWith(`${SITE_URL}/products/`));
  assert.deepEqual(productEntries.toSorted(), getAllProducts().map((product) => productUrl(product.handle)).toSorted());
  for (const url of productEntries) assert.ok(!url.includes("?"), `${url} carries a query`);
});

test("the gift guide, topic pages, home page and lists name fixed plain addresses", () => {
  const fixed: Array<[string, string]> = [
    ["app/gift-guide/page.tsx", GIFT_GUIDE_PATH],
    ["app/llm-shirts/page.tsx", LLM_SHIRTS_PATH],
    ["app/ai-agent-shirts/page.tsx", AGENT_SHIRTS_PATH],
    ["app/gifts-for-data-scientists/page.tsx", DATA_SCIENTISTS_PATH],
  ];
  for (const [file, path] of fixed) {
    assert.doesNotMatch(path, /\?/);
    // Static metadata, built once from the page's own path, so no visit's tags can reach it.
    assert.match(read(file), /export const metadata = shareMetadata\(\{\s+path: [A-Z_]+_PATH,/, file);
    assert.doesNotMatch(read(file), /generateMetadata/, file);
  }
  for (const page of TOPIC_PAGES) {
    assert.equal(canonicalOf(topicPageMetadata(page)), `${SITE_URL}${page.path}`);
    assert.match(read(`app${page.path}/page.tsx`), /export const metadata = topicPageMetadata\(/);
  }
  assert.match(read("app/page.tsx"), /export const metadata = shareMetadata\(\{\s+path: "\/",/);

  // The shop list: /products, or a category with its own search page (the hoodies list) at its one address.
  assert.equal(canonicalOf(shareMetadata({ path: "/products", title: "t", description: "d" })), `${SITE_URL}/products`);
  for (const { category } of CATEGORY_FILTERS) {
    const page = categorySearchPage(category);
    if (page) assert.equal(page.path, `/products?category=${category}`);
  }
  assert.match(read("app/products/page.tsx"), /categorySearchPage\(category\) \?\? \{\s+path: "\/products",/);
});
