import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import catalogData from "../product-catalog.json";
import { getAllProducts, type Product, type SimpleProduct } from "@/app/lib/catalog";
import { buildLlmsTxt, productMarkdownUrl, productUrl } from "@/app/lib/agent-docs";
import { isFairMade } from "@/app/lib/fair-made";
import { isClothing, sizesOnSale } from "@/app/lib/sizes";
import { deliveryTime, expressDeliveryTime } from "@/app/lib/delivery-time";
import { REPORT_PROBLEM_DAYS } from "@/app/lib/returns";
import { SITE_URL } from "@/app/lib/site";
import * as llmsRoute from "@/app/llms.txt/route";

/*
 * /llms.txt (https://llmstxt.org) is what AI assistants and shopping agents read to learn what the shop
 * sells. It must offer only what checkout sells: products on sale (not archived), fair-made (the owner's
 * no-sweatshop rule), each in the sizes sizesOnSale gives, and never an off-sale product.
 */

const text = buildLlmsTxt();
const live = getAllProducts();
const byHandle = new Map(live.map((product) => [product.handle, product]));

/** Every product line, with the handle its markdown link names. */
const productLines = text
  .split("\n")
  .map((line) => ({ line, handle: line.match(/^- \[.+\]\(https?:\/\/[^)]+\/products\/([^)]+)\.md\):/)?.[1] }))
  .filter((entry): entry is { line: string; handle: string } => Boolean(entry.handle));

const onSale = (product: SimpleProduct) => product.variants.edges.some(({ node }) => node.availableForSale);

test("llms.txt lists products", () => {
  assert.ok(productLines.length > 0, "no product lines found");
});

test("every product listed is live, on sale and fair-made", () => {
  for (const { handle } of productLines) {
    const product = byHandle.get(handle);
    assert.ok(product, `${handle} is listed but isn't a live product`);
    assert.ok(onSale(product), `${handle} is listed but no variant is on sale`);
    assert.ok(isFairMade(product), `${handle} is listed but isn't fair-made`);
  }
});

test("every live, on-sale, fair-made product is listed once", () => {
  const listed = productLines.map(({ handle }) => handle);
  assert.equal(new Set(listed).size, listed.length, "a product is listed twice");
  for (const product of live.filter((p) => onSale(p) && isFairMade(p))) {
    assert.ok(listed.includes(product.handle), `${product.handle} is on sale and fair-made but missing`);
  }
});

test("each product line names exactly the sizes on sale, and its web page", () => {
  for (const { line, handle } of productLines) {
    const product = byHandle.get(handle)!;
    const sizes = sizesOnSale(product);
    const named = line.match(/; sizes ([^;(]+?)(?: \(|;)/)?.[1]?.split(", ") ?? [];
    if (isClothing(product.productType, product.tags)) {
      assert.deepEqual(named, sizes, `${handle}: ${line}`);
    } else {
      assert.equal(named.length, 0, `${handle} takes no size: ${line}`);
    }
    assert.ok(line.includes(`web page ${productUrl(handle)}`), `${handle}: ${line}`);
    assert.ok(line.includes(`(${productMarkdownUrl(handle)})`), `${handle}: ${line}`);
  }
});

test("a size off sale is left out: the Virtual Machine tee, sold only in White, has no XS", () => {
  const entry = productLines.find(({ handle }) => handle === "a-ok-virtual-machine-tee");
  assert.ok(entry, "the Virtual Machine tee is listed");
  assert.match(entry.line, /; sizes S, M, L, XL, 2XL;/);
  assert.doesNotMatch(entry.line, /XS/);
});

test("no off-sale (archived) or unlisted product is named", () => {
  const all = (catalogData as unknown as { products: { edges: Array<{ node: Product }> } }).products.edges.map((e) => e.node);
  const archived = all.filter((product) => product.archived);
  assert.ok(archived.length > 0, "the catalog has archived products to check against");
  const liveTitles = new Set(live.map((product) => product.title));
  for (const product of archived) {
    assert.doesNotMatch(text, new RegExp(`/products/${product.handle}(\\.md|[\\s;)]|$)`), `${product.handle} is off sale`);
    if (!liveTitles.has(product.title)) assert.ok(!text.includes(product.title), `${product.title} is off sale`);
  }
  for (const product of live.filter((p) => !isFairMade(p))) {
    assert.ok(!text.includes(`(${productMarkdownUrl(product.handle)})`), `${product.handle} isn't fair-made`);
  }
});

test("delivery, shipping and returns read as the site's own pages state them", () => {
  assert.ok(text.includes(deliveryTime()), "standard delivery, as on the shipping page and gift guide");
  assert.ok(text.includes(expressDeliveryTime()), "express delivery, as on the shipping page and Terms");
  assert.ok(text.includes("Shipping is free from $50.00, and $9.99 below that."));
  // The returns line follows the Return Policy page: any day limit it states is that page's figure.
  const days = text.match(/within (\d+) days of delivery/)?.[1];
  if (days) assert.equal(Number(days), REPORT_PROBLEM_DAYS, "the returns window matches the Return Policy page");
  assert.ok(text.includes(`](${SITE_URL}/returns)`), "links the Return Policy page");
  assert.match(text, /ship to the US and Canada/);
  assert.match(text, /maker on an independent labour group's list: .*Fair Labor Association/);
  // Comfort Colors is named as a Gildan brand, as the press page's Plain facts says, never grouped with the members.
  assert.match(text, /member companies of the Fair Labor Association, and Comfort Colors, a Gildan brand/);
});

test("it links the agent catalog feeds and the press page, each a route on the site", () => {
  for (const path of ["/api/catalog", "/api/acp/catalog", "/api/mpp/catalog", "/press", "/shipping"]) {
    assert.ok(text.includes(`](${SITE_URL}${path})`), `links ${path}`);
    const dir = path.startsWith("/api/") ? `app${path}/route.ts` : `app${path}/page.tsx`;
    assert.ok(existsSync(dir), `${dir} exists`);
  }
});

test("the route is built once per deploy and served as markdown", async () => {
  assert.equal(llmsRoute.dynamic, "force-static");
  const response = llmsRoute.GET();
  assert.equal(response.headers.get("content-type"), "text/markdown; charset=utf-8");
  assert.equal(await response.text(), text);
});
