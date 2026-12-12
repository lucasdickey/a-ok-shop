import type { MetadataRoute } from "next";
import { getAllProducts } from "@/app/lib/catalog";
import { getChaosMonkeys } from "@/app/lib/chaos-monkeys";
import { SITE_URL } from "@/app/lib/site";
import { TOPIC_PAGES } from "@/app/lib/topic-pages";
import { CATEGORY_FILTERS, categorySearchPage } from "@/app/products/categories";

/*
 * The day the gift guide's and the six topic pages' own words last changed: on 12 December 2026 their
 * titles, headings and search snippets came to say "t-shirts", "gifts" and "joke" (pull request #233).
 * A newer date tells search engines to read a page again. Move it to the day of any later rewording
 * of those pages. It is a fixed day on purpose: the build time would say every page changed on every
 * deploy, and search engines learn to ignore a date like that.
 */
export const TOPIC_PAGES_REWORDED = "2026-12-12";

export default function sitemap(): MetadataRoute.Sitemap {
  const latestMonkey = getChaosMonkeys()[0]?.date;
  const reworded = { lastModified: TOPIC_PAGES_REWORDED };
  const pages: MetadataRoute.Sitemap = [
    { url: `${SITE_URL}/` },
    { url: `${SITE_URL}/products` },
    // Category lists with their own search title (the hoodies list); the others are the shop page.
    ...CATEGORY_FILTERS.flatMap(({ category }) => categorySearchPage(category) ?? []).map((page) => ({ url: `${SITE_URL}${page.path}` })),
    { url: `${SITE_URL}/gift-guide`, ...reworded },
    { url: `${SITE_URL}/llm-shirts`, ...reworded },
    { url: `${SITE_URL}/ai-agent-shirts`, ...reworded },
    { url: `${SITE_URL}/gifts-for-data-scientists`, ...reworded },
    ...TOPIC_PAGES.map((page) => ({ url: `${SITE_URL}${page.path}`, ...reworded })),
    { url: `${SITE_URL}/team-orders` },
    { url: `${SITE_URL}/agents` },
    { url: `${SITE_URL}/chaos-monkeys`, lastModified: latestMonkey },
    { url: `${SITE_URL}/game` },
    { url: `${SITE_URL}/press` },
    { url: `${SITE_URL}/shipping` },
    { url: `${SITE_URL}/returns` },
    { url: `${SITE_URL}/terms` },
    { url: `${SITE_URL}/privacy` },
  ];
  const products = getAllProducts().map((product) => ({
    url: `${SITE_URL}/products/${product.handle}`,
    lastModified: product.updatedAt || product.createdAt,
  }));
  return [...pages, ...products];
}
