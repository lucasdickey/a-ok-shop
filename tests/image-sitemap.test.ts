import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { getAllProducts, getProductByHandle } from "@/app/lib/catalog";
import { IMAGE_SITEMAP_PATH, imageSitemapXml, productImageEntries } from "@/app/lib/image-sitemap";
import { productShareMetadata, shareMetadata, SITE_NAME } from "@/app/lib/share";
import { SITE_URL } from "@/app/lib/site";
import { SITE_DISPLAY_NAME } from "@/app/lib/site-jsonld";
import { wallpaperImageEntries } from "@/app/lib/wallpapers";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import { GET } from "@/app/sitemap-images.xml/route";

/*
 * Two ways the shop gets found. Share cards name the site A-OK, the same name the home page's data
 * gives Google, so every page sends one name. And an image sitemap lists each on-sale product page
 * with the photos it shows, so Google Images can find the designs.
 */

const root = process.cwd();
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

type RawProduct = { handle: string; archived?: boolean; tags?: string[] };
const rawProducts = (
  JSON.parse(read("product-catalog.json")) as { products: { edges: Array<{ node: RawProduct }> } }
).products.edges.map(({ node }) => node);

test("every share card names the site A-OK, as the home page's data does", () => {
  assert.equal(SITE_NAME, "A-OK");
  assert.equal(SITE_NAME, SITE_DISPLAY_NAME);
  const page = shareMetadata({ path: "/press", title: "Press", description: "Press kit" });
  assert.equal((page.openGraph as { siteName?: string }).siteName, "A-OK");
  const product = getAllProducts()[0];
  assert.equal((productShareMetadata(product).openGraph as { siteName?: string }).siteName, "A-OK");
  // The root layout's card, the fallback for every page, uses the same name, not a typed-out domain.
  const layout = read("app/layout.tsx");
  assert.match(layout, /siteName: SITE_NAME/);
  assert.doesNotMatch(layout, /siteName: "a-ok\.ai"/);
});

test("the image sitemap lists exactly the main sitemap's product pages", () => {
  const entries = productImageEntries();
  const productPages = sitemap()
    .map((entry) => entry.url)
    .filter((url) => url.startsWith(`${SITE_URL}/products/`));
  assert.deepEqual(entries.map((entry) => entry.url).sort(), productPages.sort());
  assert.ok(entries.length > 30, "the shop's products are listed");
});

test("off-sale and agent-only products stay out of the image sitemap", () => {
  const listed = new Set(productImageEntries().map((entry) => entry.url));
  const archived = rawProducts.filter((product) => product.archived);
  const agentOnly = rawProducts.filter((product) => !product.archived && product.tags?.includes("agent-only"));
  assert.ok(archived.length > 0 && agentOnly.length > 0, "the catalog has both kinds to test against");
  for (const product of [...archived, ...agentOnly]) {
    assert.ok(!listed.has(`${SITE_URL}/products/${product.handle}`), `${product.handle} is left out`);
  }
});

test("each page lists the photos its product page shows, as full addresses of files the site serves", () => {
  for (const entry of productImageEntries()) {
    const handle = entry.url.slice(`${SITE_URL}/products/`.length);
    const product = getProductByHandle(handle);
    assert.ok(product, `${handle} is on sale`);
    const shown = product.images.edges.map(({ node }) => node.url);
    assert.equal(entry.images.length, new Set(shown).size, `${handle}: one entry per photo`);
    assert.ok(entry.images.length <= 1000, "Google takes up to 1,000 images a page");
    for (const image of entry.images) {
      assert.match(image, /^https:\/\//, `${image} is a full address`);
      if (image.startsWith(`${SITE_URL}/`)) {
        const file = path.join(root, "public", decodeURI(image.slice(SITE_URL.length)));
        assert.ok(existsSync(file), `${image} exists in public/`);
      }
    }
  }
});

test("the XML declares Google's image namespace and escapes addresses", () => {
  const xml = imageSitemapXml([{ url: `${SITE_URL}/products/x?a=1&b=2`, images: [`${SITE_URL}/i.png?w=1&h=2`] }]);
  assert.match(xml, /^<\?xml version="1.0" encoding="UTF-8"\?>/);
  assert.match(xml, /xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9"/);
  assert.match(xml, /xmlns:image="http:\/\/www\.google\.com\/schemas\/sitemap-image\/1\.1"/);
  assert.match(xml, /<loc>[^<]*x\?a=1&amp;b=2<\/loc>/);
  assert.match(xml, /<image:image><image:loc>[^<]*i\.png\?w=1&amp;h=2<\/image:loc><\/image:image>/);
  assert.doesNotMatch(xml, /&(?!amp;|lt;|gt;|quot;|apos;)/);
  // Retired tags stay out.
  assert.doesNotMatch(xml, /image:(caption|title|geo_location|license)/);
});

test("the route serves the image sitemap as XML, and robots.txt lists it beside the main sitemap", async () => {
  const response = GET();
  assert.match(response.headers.get("Content-Type") ?? "", /application\/xml/);
  const xml = await response.text();
  const first = productImageEntries()[0];
  assert.ok(xml.includes(`<loc>${first.url}</loc>`));
  // The product pages, and the free wallpapers page (tests/wallpapers.test.ts).
  assert.equal((xml.match(/<url>/g) ?? []).length, productImageEntries().length + wallpaperImageEntries().length);
  assert.deepEqual(robots().sitemap, [`${SITE_URL}/sitemap.xml`, `${SITE_URL}${IMAGE_SITEMAP_PATH}`]);
});
