import type { MetadataRoute } from "next";
import { getAllProducts } from "@/app/lib/catalog";
import { getChaosMonkeys } from "@/app/lib/chaos-monkeys";
import { SITE_URL } from "@/app/lib/site";
import { TOPIC_PAGES } from "@/app/lib/topic-pages";
import { CATEGORY_FILTERS, categorySearchPage } from "@/app/products/categories";

export default function sitemap(): MetadataRoute.Sitemap {
  const latestMonkey = getChaosMonkeys()[0]?.date;
  const pages: MetadataRoute.Sitemap = [
    { url: `${SITE_URL}/` },
    { url: `${SITE_URL}/products` },
    // Category lists with their own search title (the hoodies list); the others are the shop page.
    ...CATEGORY_FILTERS.flatMap(({ category }) => categorySearchPage(category) ?? []).map((page) => ({ url: `${SITE_URL}${page.path}` })),
    { url: `${SITE_URL}/gift-guide` },
    { url: `${SITE_URL}/llm-shirts` },
    { url: `${SITE_URL}/ai-agent-shirts` },
    { url: `${SITE_URL}/gifts-for-data-scientists` },
    ...TOPIC_PAGES.map((page) => ({ url: `${SITE_URL}${page.path}` })),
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
