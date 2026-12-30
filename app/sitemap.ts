import { createHash } from "node:crypto";
import type { MetadataRoute } from "next";
import { BUILDERS_PAGE_PATH } from "@/app/lib/agent-builders-page";
import { AGENT_SHIRTS_PATH, agentShirtsSections } from "@/app/lib/agent-shirts";
import { getAllProducts } from "@/app/lib/catalog";
import { getChaosMonkeys } from "@/app/lib/chaos-monkeys";
import { DATA_SCIENTISTS_PATH, dataScientistsSections } from "@/app/lib/data-scientist-gifts";
import { GIFT_GUIDE_PATH, giftGuideSections, type GiftGuideSection } from "@/app/lib/gift-guide";
import { LLM_SHIRTS_PATH, llmShirtsSections } from "@/app/lib/llm-shirts";
import { productChangedDay } from "@/app/lib/product-changes";
import { SITE_URL } from "@/app/lib/site";
import { TOPIC_PAGES, topicPageSections } from "@/app/lib/topic-pages";
import { WALLPAPERS_CHANGED, WALLPAPERS_PATH } from "@/app/lib/wallpapers";
import { CATEGORY_FILTERS, categorySearchPage } from "@/app/products/categories";

/*
 * The day the gift guide's and the six topic pages' own words last changed: on 12 December 2026 their
 * titles, headings and search snippets came to say "t-shirts", "gifts" and "joke" (pull request #233).
 * A newer date tells search engines to read a page again. Move it to the day of any later rewording
 * of those pages. It is a fixed day on purpose: the build time would say every page changed on every
 * deploy, and search engines learn to ignore a date like that. Each page's list of products is dated
 * apart (LIST_CHANGED below), and a newer product moves its pages too (listPageLastModified).
 */
export const TOPIC_PAGES_REWORDED = "2026-12-12";

/**
 * The day every product page's search data last changed: on 30 December 2026 each garment's description
 * came to say where it is made. On 27 December the sizes that ship to the US
 * only (XS in most colours) stopped naming Canada. On 16 December each page with Google feed
 * items began listing them as its colour and size variants, with the feed's ids and links. On 14 December
 * the offers' shipping options took their current form (#288, #298) and each product kept one plain
 * address (#302). Before
 * that, from 8 December, every offer gained its return policy and shipping options, and on 11 December
 * their delivery times (#214). A product's own catalog date mostly predates all of it (50 of 55 on
 * 15 December), so without this day the sitemap told search engines those pages hadn't changed since
 * October or November, and Google kept judging them by older reads. Move it to the day any later
 * change to the product pages' search data (buildProductJsonLd in app/lib/agent-docs.ts) goes live,
 * and only then: a fixed day, never the build time, as for TOPIC_PAGES_REWORDED above.
 */
export const PRODUCT_SEARCH_DATA_CHANGED = "2026-12-30";

/**
 * A product page's date: the day its own catalog record last changed (productChangedDay, stored in
 * app/data/product-changes.json, as the catalog's updatedAt never moves), or PRODUCT_SEARCH_DATA_CHANGED
 * where that is newer. A product with no stored day falls back to its catalog dates.
 */
export function productLastModified(product: { handle?: string; updatedAt?: string; createdAt?: string }): string {
  const own = (product.handle && productChangedDay(product.handle)) || product.updatedAt || product.createdAt || "";
  const day = dayOf(own);
  return day && day > PRODUCT_SEARCH_DATA_CHANGED ? own : PRODUCT_SEARCH_DATA_CHANGED;
}

/**
 * The gift guide and the six topic pages, each with the very function its page draws its products
 * with, so the sitemap reads what the page shows and the two can't drift apart.
 */
export const LIST_PAGES: ReadonlyArray<{ path: string; sections: () => GiftGuideSection[] }> = [
  { path: GIFT_GUIDE_PATH, sections: () => giftGuideSections() },
  { path: LLM_SHIRTS_PATH, sections: () => llmShirtsSections() },
  { path: AGENT_SHIRTS_PATH, sections: () => agentShirtsSections() },
  { path: DATA_SCIENTISTS_PATH, sections: () => dataScientistsSections() },
  ...TOPIC_PAGES.map((page) => ({ path: page.path, sections: () => topicPageSections(page) })),
];

/**
 * The day each page's list last changed, beside a fingerprint of that list (listFingerprint): its
 * groups, the products in them in order, the line on each joke and each shipping note. A product
 * swapped in or out, taken off sale or reworded changes the fingerprint, and the sitemap test then
 * fails with the new one: set it here, with the day the change goes live, and the page's date moves.
 * A stored day, never the clock: a product taken off sale ("archived" in the catalog) carries no date
 * of its own, and a product swapped in keeps its older one, so only this day can say the list changed.
 */
export const LIST_CHANGED: Readonly<Record<string, { day: string; fingerprint: string }>> = {
  // The next drop came in: the Refusal tee and Bubble hoodie on the gift guide, and the Refusal,
  // Distilled, Backprop and Bubble designs on the five topic pages below.
  // Then the Sovereign tee came off the gift guide, archived.
  "/gift-guide": { day: "2026-12-29", fingerprint: "cc35ec955655" },
  "/llm-shirts": { day: "2026-12-29", fingerprint: "adfba5744f7d" },
  // Then the Off By One tee took the March of the Agents tee's place in "Many agents at once", and its line was reworded.
  // Then the Escape Key hoodie moved to the front of "While the agent works".
  "/ai-agent-shirts": { day: "2026-12-29", fingerprint: "9ef8c6894584" },
  // Then the Backprop tee's Bone went off sale (too slow even to the US), so its "Bone ships to the US
  // only" note left these two.
  "/gifts-for-data-scientists": { day: "2026-12-29", fingerprint: "00b152f6122d" },
  "/machine-learning-shirts": { day: "2026-12-29", fingerprint: "5846687d3d01" },
  // The Black Box tee took the All Angles tee's place in "Looking inside".
  "/ai-researcher-shirts": { day: "2026-12-30", fingerprint: "25dcac7c6353" },
  // The Off By One tee took the Pinned tee's place in "Keeping it running", and "Where the code runs"
  // was put in a new order. Then the Sovereign tee left it, archived.
  "/software-engineer-shirts": { day: "2026-12-29", fingerprint: "3e88e07fc3f1" },
};

/** A short fingerprint of what a page's sections show, from the page's own words and the products' handles. */
export function listFingerprint(sections: readonly GiftGuideSection[]): string {
  const shown = sections.map((section) => ({
    id: section.id,
    title: section.title,
    intro: section.intro,
    items: section.items.map((item) => [item.product.handle, item.joke, item.shippingNote]),
  }));
  return createHash("sha256").update(JSON.stringify(shown)).digest("hex").slice(0, 12);
}

/** A stored date or timestamp as its day (UTC), "2026-12-09"; null for one that doesn't read as a date. */
function dayOf(date: string): string | null {
  const time = Date.parse(date);
  return Number.isNaN(time) ? null : new Date(time).toISOString().slice(0, 10);
}

/**
 * A list page's date: the newest of its wording (TOPIC_PAGES_REWORDED), its list (LIST_CHANGED) and
 * the products it lists, each by its catalog updatedAt, or createdAt. Those are the days a product came
 * in, and never move after, so a newly listed product moves the page, but a later edit to a listed
 * product, like a new title or photo, doesn't. That is not the day the product's own entry below uses
 * (productLastModified: the day its record last changed, from app/data/product-changes.json).
 */
export function listPageLastModified(path: string, sections: readonly GiftGuideSection[]): string {
  const days = [TOPIC_PAGES_REWORDED, LIST_CHANGED[path]?.day ?? TOPIC_PAGES_REWORDED];
  for (const section of sections) {
    for (const { product } of section.items) {
      const day = dayOf(product.updatedAt || product.createdAt);
      if (day) days.push(day);
    }
  }
  return days.reduce((newest, day) => (day > newest ? day : newest));
}

export default function sitemap(): MetadataRoute.Sitemap {
  const latestMonkey = getChaosMonkeys()[0]?.date;
  const pages: MetadataRoute.Sitemap = [
    { url: `${SITE_URL}/` },
    { url: `${SITE_URL}/products` },
    // Category lists with their own search title (the hoodies list); the others are the shop page.
    ...CATEGORY_FILTERS.flatMap(({ category }) => categorySearchPage(category) ?? []).map((page) => ({ url: `${SITE_URL}${page.path}` })),
    ...LIST_PAGES.map((page) => ({ url: `${SITE_URL}${page.path}`, lastModified: listPageLastModified(page.path, page.sections()) })),
    { url: `${SITE_URL}/team-orders` },
    { url: `${SITE_URL}/agents` },
    { url: `${SITE_URL}${BUILDERS_PAGE_PATH}` },
    { url: `${SITE_URL}/chaos-monkeys`, lastModified: latestMonkey },
    { url: `${SITE_URL}/game` },
    { url: `${SITE_URL}/press` },
    { url: `${SITE_URL}${WALLPAPERS_PATH}`, lastModified: WALLPAPERS_CHANGED.day },
    { url: `${SITE_URL}/contact` },
    { url: `${SITE_URL}/shipping` },
    { url: `${SITE_URL}/returns` },
    { url: `${SITE_URL}/terms` },
    { url: `${SITE_URL}/privacy` },
  ];
  const products = getAllProducts().map((product) => ({
    url: `${SITE_URL}/products/${product.handle}`,
    lastModified: productLastModified(product),
  }));
  return [...pages, ...products];
}
