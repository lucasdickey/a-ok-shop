import type { MetadataRoute } from "next";
import { IMAGE_SITEMAP_PATH } from "@/app/lib/image-sitemap";
import { SITE_URL } from "@/app/lib/site";

// Everyone, AI agents included, may read the shop. Order pages and test tools stay out of indexes.
// Two sitemaps: the pages, and the product pages' photos for Google Images.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/checkout/", "/test-discount", "/ingest/"] }],
    sitemap: [`${SITE_URL}/sitemap.xml`, `${SITE_URL}${IMAGE_SITEMAP_PATH}`],
  };
}
