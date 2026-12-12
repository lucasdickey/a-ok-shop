import { withSourceTag } from "@/app/lib/source-tag";

/**
 * A product link's two addresses (app/components/product/ProductLink.tsx).
 *
 * `href` is what the page writes: the product's own address, plus a page's visit tag (?src=) where it
 * has one. Search engines follow it, so they find one steady address per product. A color in it gave
 * them a new address for the same product on each visit (tiles pick their color at random), and on
 * 11 December 2026 Google had never fetched 14 product pages.
 *
 * `clickHref` is where a plain click goes: the same page, opened on the color the link shows.
 */
export function productLinkHrefs(
  handle: string,
  color?: string | null,
  sourceTag?: string
): { href: string; clickHref: string } {
  const plain = `/products/${encodeURIComponent(handle)}`;
  const shown = color ? `${plain}?color=${encodeURIComponent(color)}` : plain;
  return {
    href: sourceTag ? withSourceTag(plain, sourceTag) : plain,
    clickHref: sourceTag ? withSourceTag(shown, sourceTag) : shown,
  };
}
