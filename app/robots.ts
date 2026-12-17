import type { MetadataRoute } from "next";
import { IMAGE_SITEMAP_PATH } from "@/app/lib/image-sitemap";
import { SITE_URL } from "@/app/lib/site";

// Everyone, AI agents included, may read the shop. Order pages and test tools stay out of indexes.
// /_vercel/insights/ is Vercel's visit counter (its script and the address it reports a visit to), not
// a page: Google fetched it as one (crawl report, 17 December 2026), so crawlers are kept off it. One
// group for everyone, so Google can't drift from the others: a crawler with a group of its own reads
// only that one, and a rule added here later would miss it.
// The .md copies and llms.txt stay open, on purpose: they send "X-Robots-Tag: noindex" (agent-docs.ts),
// and a page robots.txt blocks can't be read, so a search engine that listed one before that header
// would keep it listed (tests/search-copies.test.ts).
// Two sitemaps: the pages, and the product pages' photos for Google Images.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/checkout/", "/test-discount", "/ingest/", "/_vercel/insights/"] }],
    sitemap: [`${SITE_URL}/sitemap.xml`, `${SITE_URL}${IMAGE_SITEMAP_PATH}`],
  };
}
