// `curl -L a-ok.ai`: terminals get the shop as plain text at /, everyone else the home page as before
// (middleware.ts, app/catalog.txt/route.ts, buildTerminalCatalog in app/lib/agent-docs.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NextRequest } from "next/server";
import { config, isTerminalRequest, middleware } from "@/middleware";
import { GET } from "@/app/catalog.txt/route";
import { buildTerminalCatalog, describeProduct, productUrl, TERMINAL_SOURCE_TAG } from "@/app/lib/agent-docs";
import { BUILDERS_PAGE_URL, TERMINAL_TRY, testItem } from "@/app/lib/agent-builders-page";
import { getAgentProducts, getAllProducts } from "@/app/lib/catalog";
import { isFairMade } from "@/app/lib/fair-made";
import { CLOTHING_SIZES } from "@/app/lib/sizes";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const TERMINALS = ["curl/8.5.0", "Wget/1.21.4", "HTTPie/3.2.2", "xh/0.22.0", "curl/7.81.0"];

const NOT_TERMINALS = [
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0",
  "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
  "Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
  "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)",
  "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
  "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)",
  "python-requests/2.32.3",
  "Lynx/2.9.0dev.12 libwww-FM/2.14",
  "Mozilla/5.0 curl/8.5.0",
  "",
];

function homeRequest(userAgent: string | null, accept = "*/*"): NextRequest {
  const headers = new Headers({ accept });
  if (userAgent !== null) headers.set("user-agent", userAgent);
  return new NextRequest("https://a-ok.ai/", { headers });
}

const rewriteOf = (response: Response) => response.headers.get("x-middleware-rewrite");

test("middleware runs on the home page address only", () => {
  assert.equal(config.matcher, "/");
});

test("curl, Wget, HTTPie and xh at / are sent to the plain-text catalog", () => {
  for (const ua of TERMINALS) {
    const rewrite = rewriteOf(middleware(homeRequest(ua)));
    assert.ok(rewrite, `${ua} should get the text`);
    assert.equal(new URL(rewrite).pathname, "/catalog.txt", ua);
  }
});

test("browsers, Googlebot, other crawlers and unknown clients get the home page as before", () => {
  for (const ua of NOT_TERMINALS) {
    const response = middleware(homeRequest(ua));
    assert.equal(rewriteOf(response), null, `${ua || "(empty)"} should get the page`);
    assert.equal(response.headers.get("x-middleware-next"), "1");
  }
  const noAgent = middleware(homeRequest(null));
  assert.equal(rewriteOf(noAgent), null);
});

test("a terminal that asks for HTML gets the page", () => {
  assert.equal(rewriteOf(middleware(homeRequest("curl/8.5.0", "text/html"))), null);
  assert.equal(rewriteOf(middleware(homeRequest("Wget/1.21.4", "text/html,application/xhtml+xml"))), null);
  assert.equal(isTerminalRequest("curl/8.5.0", null), true);
  assert.equal(isTerminalRequest("curl/8.5.0", "text/plain"), true);
});

test("a curl request gets text and a browser request gets the page, end to end through the route", async () => {
  // The terminal's request: rewritten, then answered by the route the rewrite names.
  const curl = middleware(homeRequest("curl/8.5.0"));
  assert.equal(new URL(rewriteOf(curl)!).pathname, "/catalog.txt");
  const text = GET();
  assert.equal(text.headers.get("content-type"), "text/plain; charset=utf-8");
  const body = await text.text();
  assert.match(body, /^A-OK \(Apes On Keys\)\n/);
  assert.doesNotMatch(body, /<html|<!DOCTYPE/i);
  // The browser's: passed through untouched to the home page (app/page.tsx).
  const browser = middleware(homeRequest(NOT_TERMINALS[0], "text/html,application/xhtml+xml,*/*;q=0.8"));
  assert.equal(rewriteOf(browser), null);
  assert.equal(browser.headers.get("x-middleware-next"), "1");
});

test("the text is never cached for someone else, and search engines don't list it", () => {
  const { headers } = GET();
  assert.equal(headers.get("cache-control"), "no-store");
  assert.equal(headers.get("vary"), "User-Agent, Accept");
  assert.equal(headers.get("x-robots-tag"), "noindex");
});

test("the catalog lists every product on sale with its price, sizes on sale and tagged page", () => {
  const text = buildTerminalCatalog();
  const listed = getAllProducts().filter(
    (product) => isFairMade(product) && product.variants.edges.some(({ node }) => node.availableForSale)
  );
  assert.ok(listed.length > 0);
  for (const product of listed) {
    const { price, sizes } = describeProduct(product);
    const line = text.split("\n").find((l) => l.startsWith(`  ${product.title} `));
    assert.ok(line, `${product.title} is listed`);
    assert.ok(line.includes(`$${price.toFixed(2)}`), `${product.title} price`);
    // Every size printed is one the product sells (sizesOnSale), and the first and last are its own.
    if (sizes.length > 0) {
      const printed = line.trim().split(/\s{2,}/).pop()!;
      const range = printed.match(/^([A-Z0-9]+)-([A-Z0-9]+)$/);
      if (range) {
        const order = CLOTHING_SIZES as readonly string[];
        assert.deepEqual(order.slice(order.indexOf(range[1]), order.indexOf(range[2]) + 1), sizes, product.title);
      } else {
        assert.deepEqual(printed.split(", "), sizes, product.title);
      }
    }
    assert.ok(text.includes(`    ${productUrl(product.handle)}?src=${TERMINAL_SOURCE_TAG}\n`), `${product.title} link`);
  }
});

test("agent-only items are not listed as products; the sticker is offered through the builders' page", () => {
  const text = buildTerminalCatalog();
  for (const product of getAgentProducts().filter((p) => !getAllProducts().some((q) => q.id === p.id))) {
    assert.ok(!text.includes(`/products/${product.handle}`), `${product.handle} has no product link`);
  }
  assert.ok(text.includes(`A ${testItem().price} sticker is sold to agents only`));
  assert.ok(text.includes(BUILDERS_PAGE_URL));
});

test("lines fit a terminal: 76 columns except product addresses", () => {
  for (const line of buildTerminalCatalog().split("\n")) {
    if (/^ {4}https:\/\//.test(line)) continue;
    assert.ok(line.length <= 76, `too long: ${line}`);
  }
});

test("the agent builders' page and the README give the same command", () => {
  assert.equal(TERMINAL_TRY, "curl -L a-ok.ai");
  const page = readFileSync(path.join(root, "app/agents/developers/page.tsx"), "utf8");
  assert.ok(page.includes("<code>{TERMINAL_TRY}</code>"));
  const readme = readFileSync(path.join(root, "README.md"), "utf8");
  assert.ok(readme.includes(`\`${TERMINAL_TRY}\``));
});
