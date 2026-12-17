import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { getAllProducts } from "@/app/lib/catalog";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import * as productMarkdownRoute from "@/app/md/products/[handle]/route";
import * as llmsRoute from "@/app/llms.txt/route";

/*
 * Search engines should send shoppers to the real pages, where they can buy. The plain-text copies for
 * AI agents (llms.txt, /products/<handle>.md and the other .md pages) and the storefront design drafts
 * in /design-concepts are not for shoppers, so they tell search engines not to list them. robots.txt
 * still lets crawlers in: a page it blocks can't be read, so its "don't list" header would go unseen.
 */

const root = process.cwd();

test("a product's .md copy and llms.txt tell search engines not to list them", async () => {
  const handle = getAllProducts()[0].handle;
  const copy = productMarkdownRoute.GET(new Request(`https://a-ok.ai/products/${handle}.md`), { params: { handle } });
  assert.equal(copy.status, 200);
  assert.equal(copy.headers.get("x-robots-tag"), "noindex");
  assert.equal(copy.headers.get("content-type"), "text/markdown; charset=utf-8");
  assert.equal(llmsRoute.GET().headers.get("x-robots-tag"), "noindex");
});

test("the design drafts tell search engines not to list them", async () => {
  const config = createRequire(import.meta.url)(path.join(root, "next.config.js")) as {
    headers: () => Promise<{ source: string; headers: { key: string; value: string }[] }[]>;
  };
  const rule = (await config.headers()).find((r) => r.source === "/design-concepts/:path*");
  assert.ok(rule, "no header rule for /design-concepts");
  assert.deepEqual(rule.headers, [{ key: "X-Robots-Tag", value: "noindex" }]);
});

test("robots.txt lets crawlers read them, and the sitemap lists neither", () => {
  const rules = robots().rules;
  const disallowed = (Array.isArray(rules) ? rules : [rules]).flatMap((rule) => rule.disallow ?? []);
  for (const page of ["/products/x.md", "/llms.txt", "/design-concepts/27-club-receipt.html"]) {
    assert.ok(!disallowed.some((prefix) => page.startsWith(prefix)), `robots.txt blocks ${page}`);
  }
  for (const { url } of sitemap()) {
    assert.doesNotMatch(url, /\.md$|\/design-concepts\//, `sitemap lists ${url}`);
  }
});

test("robots.txt keeps crawlers off Vercel's visit counter, in the one group every crawler, Google too, reads", () => {
  const rules = robots().rules;
  const groups = Array.isArray(rules) ? rules : [rules];
  assert.deepEqual(groups.map((group) => group.userAgent), ["*"]);
  const disallowed = groups.flatMap((group) => group.disallow ?? []);
  for (const page of ["/_vercel/insights/view", "/_vercel/insights/script.js"]) {
    assert.ok(disallowed.some((prefix) => page.startsWith(prefix)), `robots.txt lets crawlers fetch ${page}`);
  }
});
