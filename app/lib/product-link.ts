/**
 * A product link's two addresses (app/components/product/ProductLink.tsx).
 *
 * `href` is what the page writes: the product's own address, with nothing after it. Search engines
 * follow it, so they find one steady address per product. A color in it gave them a new address for
 * the same product on each visit (tiles pick their color at random), and on 11 December 2026 Google had
 * never fetched 14 product pages. A page's visit tag (?src=gift-guide) in it did the same: on
 * 14 December Google had products filed under ?src=press, ?src=team and ?src=gift-guide. A page's
 * tag is now kept for the visit by the page's tracker when a link is clicked (app/lib/source-tag.ts).
 *
 * `clickHref` is where a plain click goes: the same page, opened on the color the link shows.
 */
export function productLinkHrefs(handle: string, color?: string | null): { href: string; clickHref: string } {
  const plain = `/products/${encodeURIComponent(handle)}`;
  return { href: plain, clickHref: color ? `${plain}?color=${encodeURIComponent(color)}` : plain };
}

/**
 * Where a product page's address goes when it names a color the product doesn't sell (one taken off
 * sale, or never sold): the same address without `color`, every other part kept, so a post's tag
 * (?src=x01, utm_*) and a team check (?src=team-check) still count. Null when the address names no
 * color, or one on sale, and the page shows as it is. Its canonical address is the plain one either
 * way (app/lib/share.ts); the move tells search engines to drop the off-sale color's address for good.
 */
export function offSaleColorRedirect(
  handle: string,
  searchParams: Record<string, string | string[] | undefined>,
  colorsOnSale: readonly string[]
): string | null {
  const color = searchParams.color;
  if (color === undefined || (typeof color === "string" && colorsOnSale.includes(color))) return null;
  const kept = new URLSearchParams();
  for (const [name, value] of Object.entries(searchParams)) {
    if (name === "color" || value === undefined) continue;
    for (const one of Array.isArray(value) ? value : [value]) kept.append(name, one);
  }
  const query = kept.toString();
  const plain = `/products/${encodeURIComponent(handle)}`;
  return query ? `${plain}?${query}` : plain;
}
