import { imageSitemapXml, productImageEntries } from "@/app/lib/image-sitemap";

// /sitemap-images.xml: product pages with their photos, for Google Images. Built from the bundled catalog.
export const dynamic = "force-static";

export function GET() {
  return new Response(imageSitemapXml(productImageEntries()), {
    headers: { "Content-Type": "application/xml; charset=utf-8" },
  });
}
