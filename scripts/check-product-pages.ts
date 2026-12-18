/*
 * What Google reads before any script runs: fetches every product page on sale, the shop's list and the
 * home page from a running copy of the site, and checks the HTML the server sends holds what search
 * needs. Each product page: its title, its plain main address, its product data (name and address),
 * its heading, price and description, and the script that keeps the page on screen if a script file
 * fails (app/lib/keep-server-page.ts). The shop's list links every product on sale, and the home page
 * the featured ones, by their plain address.
 *
 *   npm run build && npm start            then, in another terminal:
 *   npm run check:product-pages           or: npm run check:product-pages -- http://localhost:3100
 *
 * Exits 1 on any miss. Uses no packages: Node's own fetch and the catalog.
 */
import { getAllProducts, getFeaturedProducts, type SimpleProduct } from "@/app/lib/catalog";
import { productShareMetadata } from "@/app/lib/share";
import { buildProductJsonLd } from "@/app/lib/agent-docs";
import { SITE_URL } from "@/app/lib/site";
import { KEEP_SERVER_PAGE_SCRIPT } from "@/app/lib/keep-server-page";

const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");

/** Text as the browser shows it: the few entities React writes. */
const decode = (html: string) =>
  html
    .replace(/<[^>]+>/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .trim();

async function fetchHtml(path: string): Promise<{ status: number; html: string }> {
  const response = await fetch(base + path, { redirect: "manual" });
  return { status: response.status, html: await response.text() };
}

/** Plain product addresses a page links: /products/<handle>, with nothing after the handle. */
function plainProductLinks(html: string): { plain: Set<string>; other: string[] } {
  const hrefs = Array.from(html.matchAll(/<a\b[^>]*\bhref="(\/products\/[^"#]+)"/g), (match) => match[1]);
  return {
    plain: new Set(hrefs.filter((href) => !href.includes("?")).map((href) => href.slice("/products/".length))),
    other: hrefs.filter((href) => href.includes("?")),
  };
}

function checkProductPage(product: SimpleProduct, status: number, html: string): string[] {
  const misses: string[] = [];
  const head = html.slice(0, html.indexOf("</head>"));
  const title = String(productShareMetadata(product).title);
  const address = `${SITE_URL}/products/${product.handle}`;
  const expectedData = buildProductJsonLd(product);

  if (status !== 200) misses.push(`answered ${status}`);
  if (decode(head.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "") !== title) misses.push(`title is not "${title}"`);
  if (!head.includes(`<link rel="canonical" href="${address}"/>`)) misses.push(`main address is not ${address}`);
  // React writes an inline script's text as it is.
  if (!head.includes(`<script>${KEEP_SERVER_PAGE_SCRIPT}</script>`)) misses.push("no keep-page script in the head");

  const data = Array.from(html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g), (match) => {
    try {
      return JSON.parse(match[1]) as { "@type"?: string; name?: string; url?: string };
    } catch {
      return {};
    }
  }).find((item) => item["@type"] === "Product" || item["@type"] === "ProductGroup");
  if (!data) misses.push("no product data");
  else {
    if (data["@type"] !== expectedData["@type"]) misses.push(`product data is ${data["@type"]}, not ${expectedData["@type"]}`);
    if (data.name !== product.title) misses.push(`product data names "${data.name}"`);
    if (data.url !== address) misses.push(`product data's address is ${data.url}`);
  }

  const heading = decode(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/)?.[1] ?? "");
  if (heading !== product.title) misses.push(`heading is "${heading}"`);
  // The page's text, without tags or the empty comments React puts between text pieces ("$<!-- -->30.00").
  const text = decode(html).replace(/\s+/g, " ");
  const price = `$${Number(product.priceRange.minVariantPrice.amount).toFixed(2)}`;
  if (!text.includes(price)) misses.push(`no price ${price}`);
  if (!text.includes("Description / the fine print")) misses.push("no description section");
  const firstWords = product.description.split(/\s+/).slice(0, 6).join(" ");
  if (firstWords && !text.includes(firstWords)) misses.push(`description's first words missing: "${firstWords}"`);
  return misses;
}

async function main() {
  const products = getAllProducts();
  const failures: string[] = [];

  for (const product of products) {
    const { status, html } = await fetchHtml(`/products/${product.handle}`);
    const misses = checkProductPage(product, status, html);
    console.log(`${misses.length ? "MISS" : "ok  "} /products/${product.handle}${misses.length ? `: ${misses.join("; ")}` : ""}`);
    if (misses.length) failures.push(product.handle);
  }

  const lists: Array<[string, string[]]> = [
    ["/products", products.map((product) => product.handle)],
    ["/", getFeaturedProducts().map((product) => product.handle)],
  ];
  for (const [path, expected] of lists) {
    const { status, html } = await fetchHtml(path);
    const { plain, other } = plainProductLinks(html);
    const missing = expected.filter((handle) => !plain.has(handle));
    const ok = status === 200 && missing.length === 0 && other.length === 0;
    console.log(
      `${ok ? "ok  " : "MISS"} ${path} links ${plain.size} products by plain address` +
        (missing.length ? `; not linked: ${missing.join(", ")}` : "") +
        (other.length ? `; other product addresses: ${other.slice(0, 5).join(", ")}` : "")
    );
    if (!ok) failures.push(path);
  }

  console.log(`\n${products.length} product pages and ${lists.length} list pages checked at ${base}: ${failures.length ? `${failures.length} with a miss` : "all hold"}.`);
  if (failures.length) process.exit(1);
}

main().catch((error) => {
  console.error(`Couldn't check ${base}: ${error instanceof Error ? error.message : error}. Is the site running (npm run build && npm start)?`);
  process.exit(1);
});
