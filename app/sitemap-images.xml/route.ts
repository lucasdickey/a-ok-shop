import { imageSitemapXml, productImageEntries } from "@/app/lib/image-sitemap";
import { wallpaperImageEntries } from "@/app/lib/wallpapers";

// /sitemap-images.xml: product pages with their photos, and the free wallpapers page with its wallpapers,
// for Google Images. Built from the bundled catalog.
export const dynamic = "force-static";

export function GET() {
  return new Response(imageSitemapXml([...productImageEntries(), ...wallpaperImageEntries()]), {
    headers: { "Content-Type": "application/xml; charset=utf-8" },
  });
}
