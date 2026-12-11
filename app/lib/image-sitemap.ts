import { getAllProducts } from "@/app/lib/catalog";
import { absoluteUrl, SITE_URL } from "@/app/lib/site";

/*
 * The image sitemap (/sitemap-images.xml): each product page on sale with the photos it shows, so
 * Google Images can find the designs. Google takes a separate image sitemap as readily as image tags
 * in the main one, and this Next.js version's sitemap.ts can't write image tags, so it is its own file,
 * listed in robots.txt beside /sitemap.xml.
 *
 * Google's image sitemap guide: one <url> per page, its photos as <image:image><image:loc>, up to
 * 1,000 a page; caption, title, geo location and licence tags are retired, so they stay out.
 * The pages are the main sitemap's product pages (getAllProducts: no off-sale or agent-only product,
 * whose pages redirect or aren't listed), and the photos are those the product page shows.
 */

export const IMAGE_SITEMAP_PATH = "/sitemap-images.xml";
const MAX_IMAGES_PER_PAGE = 1000;

export type ImageSitemapEntry = { url: string; images: string[] };

/** Each on-sale product page with the full addresses of its photos, in the page's order, no repeats. */
export function productImageEntries(): ImageSitemapEntry[] {
  return getAllProducts()
    .map((product) => ({
      url: `${SITE_URL}/products/${product.handle}`,
      images: Array.from(new Set(product.images.edges.map(({ node }) => absoluteUrl(node.url)))).slice(
        0,
        MAX_IMAGES_PER_PAGE,
      ),
    }))
    .filter((entry) => entry.images.length > 0);
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** The image sitemap's XML for the given pages. */
export function imageSitemapXml(entries: ImageSitemapEntry[]): string {
  const urls = entries.map((entry) => {
    const images = entry.images
      .map((image) => `<image:image><image:loc>${escapeXml(image)}</image:loc></image:image>`)
      .join("\n");
    return `<url>\n<loc>${escapeXml(entry.url)}</loc>\n${images}\n</url>`;
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">',
    ...urls,
    "</urlset>",
    "",
  ].join("\n");
}
