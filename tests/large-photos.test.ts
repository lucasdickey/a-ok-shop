import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Metadata } from "next";
import { giftCardBusyMetadata, giftCardMetadata, giftCardNotFoundMetadata } from "@/app/gift/[ref]/share";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import { getAllProducts } from "@/app/lib/catalog";
import { productShareMetadata, shareMetadata } from "@/app/lib/share";
import { TOPIC_PAGES, topicPageMetadata } from "@/app/lib/topic-pages";

/*
 * Every page meant to be found tells Google that it may show the page's photos large ("max-image-preview:large",
 * set once in shareMetadata, app/lib/share.ts). A page kept out of search keeps its own rule, word for word.
 * A new page counts as meant to be found, and fails here until it uses shareMetadata or joins KEPT_OUT.
 */

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const LARGE: Metadata["robots"] = { "max-image-preview": "large" };

/** The pages kept out of search, each with the file that says so and its rule there. */
const KEPT_OUT: Readonly<Record<string, { file: string; rule: string }>> = {
  "/checkout/gift-card": { file: "app/checkout/gift-card/page.tsx", rule: "{ index: false, follow: false }" },
  "/concepts": { file: "app/concepts/page.tsx", rule: "{ index: false, follow: true }" },
  "/gallery": { file: "app/gallery/layout.tsx", rule: "{ index: false, follow: true }" },
  "/monthly-deals/success": { file: "app/monthly-deals/success/layout.tsx", rule: "{ index: false, follow: false }" },
  "/newsletter/unsubscribe": { file: "app/newsletter/unsubscribe/page.tsx", rule: "{ index: false, follow: false }" },
};
/** Its heads are built in app/gift/[ref]/share.ts, read below as they are. */
const GIFT_NOTE = "/gift/[ref]";
/** Kept out by robots.txt alone: neither has a search rule of its own. */
const BLOCKED = ["/checkout/success", "/test-discount"];

const appFiles = (readdirSync(path.join(root, "app"), { recursive: true }) as string[]).map((file) => file.split(path.sep).join("/"));
const PAGE_FILE = /(^|\/)page\.(tsx|ts|jsx|js)$/;
/** Every page's address, as its folder names it: "/", "/products/[handle]". */
const pages = appFiles.filter((file) => PAGE_FILE.test(file)).map((file) => `/${file.replace(PAGE_FILE, "")}`);
const isKeptOut = (page: string) => page in KEPT_OUT || page === GIFT_NOTE || BLOCKED.includes(page);

/** The file that builds a page's head: the page's own, else its folder's layout. */
function headFile(page: string): string {
  const folder = `app${page === "/" ? "" : page}`;
  const files = [`${folder}/page.tsx`, `${folder}/layout.tsx`].filter((file) => appFiles.includes(file.slice("app/".length)));
  const file = files.find((name) => /export (const metadata|async function generateMetadata)\b/.test(read(name)));
  assert.ok(file, `${page} has no head of its own: build it with shareMetadata, or list the page in KEPT_OUT`);
  return file;
}

test("the shared head lets Google show photos large, on product and topic pages too", () => {
  assert.deepEqual(shareMetadata({ path: "/", title: "t", description: "d" }).robots, LARGE);
  for (const product of getAllProducts()) assert.deepEqual(productShareMetadata(product).robots, LARGE, product.handle);
  for (const page of TOPIC_PAGES) assert.deepEqual(topicPageMetadata(page).robots, LARGE, page.path);
});

test("every page meant to be found uses the shared head, and sets no search rule of its own", () => {
  const found = pages.filter((page) => !isKeptOut(page));
  assert.ok(found.includes("/") && found.includes("/products/[handle]"), found.join(" "));
  for (const page of found) {
    const source = read(headFile(page));
    assert.match(
      source,
      /export const metadata(: Metadata)? = (shareMetadata|topicPageMetadata)\(|return shareMetadata\(|= productShareMetadata\(product\);\s+return \{\s+\.\.\.metadata,/,
      page
    );
    assert.doesNotMatch(source, /\brobots\b|noindex/i, page);
  }
});

test("the pages kept out of search keep their own rule, and none is in the sitemap", () => {
  for (const [page, { file, rule }] of Object.entries(KEPT_OUT)) {
    assert.ok(pages.includes(page), `${page} is gone: take it off KEPT_OUT`);
    const source = read(file);
    assert.ok(source.includes(`\n  robots: ${rule},\n`), `${file} no longer says ${rule}`);
    // Set after the shared head, or the shared rule would replace it and let the page into search.
    assert.ok(source.indexOf("robots:") > source.indexOf("...shareMetadata("), `${file} sets its rule before the shared head`);
  }
  for (const head of [giftCardMetadata, giftCardNotFoundMetadata, giftCardBusyMetadata]) {
    assert.deepEqual(head.robots, { index: false, follow: false });
  }
  const listed = sitemap().map((entry) => new URL(entry.url).pathname);
  for (const page of [...Object.keys(KEPT_OUT), ...BLOCKED]) assert.ok(!listed.includes(page), page);
  assert.ok(!listed.some((address) => address.startsWith("/gift/")));
});

test("pages kept out by robots.txt alone don't get the rule", () => {
  // The root layout's head reaches the "not found" page, the thank-you page and the test page.
  assert.doesNotMatch(read("app/layout.tsx"), /robots:|\.\.\.shareMetadata/);
  const blocked = [robots().rules].flat().map((group) => [group.disallow ?? []].flat());
  for (const page of BLOCKED) {
    assert.ok(pages.includes(page), `${page} is gone: take it off BLOCKED`);
    assert.doesNotMatch(read(`app${page}/page.tsx`), /export (const metadata|async function generateMetadata)\b/, page);
    if (appFiles.includes(`${page.slice(1)}/layout.tsx`)) assert.doesNotMatch(read(`app${page}/layout.tsx`), /\brobots\b|shareMetadata|generateMetadata/i, page);
    for (const rules of blocked) assert.ok(rules.some((rule) => page.startsWith(rule)), `robots.txt lets crawlers fetch ${page}`);
  }
});
