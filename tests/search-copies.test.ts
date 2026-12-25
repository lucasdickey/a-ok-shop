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
 * lets every crawler but Google's read them: a page it blocks can't be read, so its "don't list" header
 * would go unseen. Google's crawler alone is kept off the .md copies, so its crawl goes to the real
 * pages; that waited until Google listed none of them (app/robots.ts).
 */

const root = process.cwd();

test("a product's .md copy and llms.txt tell search engines not to list them", async () => {
  const handle = getAllProducts()[0].handle;
  const copy = await productMarkdownRoute.GET(new Request(`https://a-ok.ai/products/${handle}.md`), { params: Promise.resolve({ handle }) });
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

type RobotsGroup = { userAgent?: string | string[]; allow?: string | string[]; disallow?: string | string[] };

const groups = (): RobotsGroup[] => {
  const rules = robots().rules;
  return Array.isArray(rules) ? rules : [rules];
};
const list = (value: string | string[] | undefined): string[] => (value === undefined ? [] : [value].flat());
const groupFor = (userAgent: string): RobotsGroup => {
  const group = groups().find((g) => list(g.userAgent).includes(userAgent));
  assert.ok(group, `robots.txt has no group for ${userAgent}`);
  return group;
};

// Google's reading of a robots.txt rule: "*" is any run of characters, a final "$" is the end of the
// address. Of the rules that match, the longest wins, and allow wins a tie (Google's robots.txt docs).
const ruleMatches = (rule: string, address: string): boolean => {
  const anchored = rule.endsWith("$");
  const body = (anchored ? rule.slice(0, -1) : rule)
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${body}${anchored ? "$" : ""}`).test(address);
};
const blocks = (group: RobotsGroup, address: string): boolean => {
  const longest = (rules: string[]) => Math.max(-1, ...rules.filter((rule) => ruleMatches(rule, address)).map((rule) => rule.length));
  return longest(list(group.disallow)) > longest(list(group.allow));
};

const handles = getAllProducts().map((product) => product.handle);
const textCopies = [
  "/index.md",
  "/agents.md",
  "/chaos-monkeys.md",
  ...handles.map((handle) => `/products/${handle}.md`),
  ...handles.map((handle) => `/md/products/${handle}`),
  `/products/${handles[0]}.md?utm_source=x`,
];

test("robots.txt keeps Google's crawler, and no other, off the .md copies", () => {
  const google = groupFor("Googlebot");
  const everyone = groupFor("*");
  for (const copy of textCopies) {
    assert.ok(blocks(google, copy), `robots.txt lets Google's crawler read ${copy}`);
    assert.ok(!blocks(everyone, copy), `robots.txt blocks ${copy} for every crawler`);
  }
  for (const page of ["/llms.txt", "/design-concepts/27-club-receipt.html"]) {
    assert.ok(!blocks(google, page) && !blocks(everyone, page), `robots.txt blocks ${page}`);
  }
  for (const { url } of sitemap()) {
    assert.doesNotMatch(url, /\.md$|\/design-concepts\//, `sitemap lists ${url}`);
  }
});

test("Google's crawler may still read every page in the sitemap and every product page", () => {
  const google = groupFor("Googlebot");
  const pages = [...sitemap().map(({ url }) => new URL(url).pathname), ...handles.map((handle) => `/products/${handle}`)];
  for (const page of pages) {
    assert.ok(!blocks(google, page), `robots.txt keeps Google's crawler off ${page}`);
  }
});

test("Google's group repeats every rule of the group for everyone, and no other crawler has a group of its own", () => {
  // A crawler with a group of its own reads only that group, so a rule for everyone that Google's group
  // lacks would not hold for Google.
  assert.deepEqual(groups().map((group) => group.userAgent), ["*", "Googlebot"]);
  const everyone = groupFor("*");
  const google = groupFor("Googlebot");
  assert.deepEqual(list(google.allow), list(everyone.allow));
  for (const rule of list(everyone.disallow)) {
    assert.ok(list(google.disallow).includes(rule), `Google's group lacks "Disallow: ${rule}"`);
  }
  for (const page of ["/_vercel/insights/view", "/_vercel/insights/script.js"]) {
    assert.ok(blocks(everyone, page) && blocks(google, page), `robots.txt lets crawlers fetch ${page}`);
  }
});
