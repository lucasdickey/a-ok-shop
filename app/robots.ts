import type { MetadataRoute } from "next";
import { IMAGE_SITEMAP_PATH } from "@/app/lib/image-sitemap";
import { SITE_URL } from "@/app/lib/site";

// Everyone, AI agents included, may read the shop. Order pages and test tools stay out of indexes.
// /_vercel/insights/ is Vercel's visit counter (its script and the address it reports a visit to), not
// a page: Google fetched it as one (crawl report, 17 December 2026), so crawlers are kept off it.
const DISALLOWED_FOR_ALL = ["/checkout/", "/test-discount", "/ingest/", "/_vercel/insights/"];

// Google's crawler alone is kept off the plain-text copies for AI agents (/index.md, /agents.md,
// /chaos-monkeys.md, /products/<handle>.md and /md/products/<handle>, which the product copies are
// served from), so its crawl goes to the real pages, where shoppers can buy. Google reads "*" as any
// run of characters and a final "$" as the end of the address; "/*.md?" covers a copy with a query.
// The copies also send "X-Robots-Tag: noindex" (agent-docs.ts). The block waited until Google listed
// none of them (Search Console, 18 December 2026): a page robots.txt blocks can't be read, so a copy
// Google had listed would have stayed listed. Every other crawler, AI agents and Bing included, still
// reads them, and llms.txt stays open to all.
// A crawler with a group of its own reads only that group, so Google's repeats every rule for everyone
// (tests/search-copies.test.ts keeps the two in step).
const GOOGLE_ONLY_DISALLOWED = ["/*.md$", "/*.md?", "/md/"];

// Two sitemaps: the pages, and the product pages' photos for Google Images.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: "*", allow: "/", disallow: DISALLOWED_FOR_ALL },
      { userAgent: "Googlebot", allow: "/", disallow: [...DISALLOWED_FOR_ALL, ...GOOGLE_ONLY_DISALLOWED] },
    ],
    sitemap: [`${SITE_URL}/sitemap.xml`, `${SITE_URL}${IMAGE_SITEMAP_PATH}`],
  };
}
