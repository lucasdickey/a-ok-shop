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
 * `clickHref` is where a plain click goes: the same page, opened on the color the link shows and on
 * the size picked beside it, if any (a gift guide or topic page card). The page checks both against
 * what it sells.
 */
export function productLinkHrefs(
  handle: string,
  color?: string | null,
  size?: string | null
): { href: string; clickHref: string } {
  const plain = `/products/${encodeURIComponent(handle)}`;
  const shown = [
    ["color", color],
    ["size", size],
  ].flatMap(([name, value]) => (value ? [`${name}=${encodeURIComponent(value)}`] : []));
  return { href: plain, clickHref: shown.length > 0 ? `${plain}?${shown.join("&")}` : plain };
}

/**
 * Where a product page's address goes when its color or size needs mending, or null when the page
 * shows as it is (no color or size named, or each spelled as the catalog spells it).
 *
 * - A color the product doesn't sell (one taken off sale, or never sold) is left out, so search
 *   engines drop the off-sale color's address for good. A size goes with it: it was chosen for that
 *   color, and the page would open on another one with it already picked.
 * - A color or size the product sells, written in other capitals (?color=black, ?size=xs, as a link
 *   typed by hand in a post or chat often is), takes the catalog's own spelling (?color=Black,
 *   ?size=XS), so the page opens on what the link asked for.
 * - A size the product doesn't sell is left as it is; the page ignores it.
 *
 * - A product address typed in other capitals (`typedHandle` /products/A-OK-Cap, for the catalog's
 *   handle a-ok-cap) moves to the catalog's handle, with its whole query.
 *
 * Every other part is kept in place, so a post's tag (?src=x01, utm_*) and a team check
 * (?src=team-check) still count, and all the mends come in one move. Its canonical address is the
 * plain one either way (app/lib/share.ts).
 */
export function productAddressRedirect(
  handle: string,
  searchParams: Record<string, string | string[] | undefined>,
  colorsOnSale: readonly string[],
  sizesOnSale: readonly string[] = [],
  typedHandle: string = handle
): string | null {
  const mended: Record<string, string | null> = {};
  const color = searchParams.color;
  if (color !== undefined) {
    const spelled = typeof color === "string" ? catalogSpelling(color, colorsOnSale) : null;
    if (spelled !== color) mended.color = spelled;
  }
  const size = searchParams.size;
  if (mended.color === null) {
    mended.size = null;
  } else if (typeof size === "string") {
    const spelled = catalogSpelling(size, sizesOnSale);
    if (spelled !== null && spelled !== size) mended.size = spelled;
  }
  if (Object.keys(mended).length === 0 && typedHandle === handle) return null;

  const kept = new URLSearchParams();
  for (const [name, value] of Object.entries(searchParams)) {
    if (value === undefined) continue;
    if (name in mended) {
      const one = mended[name];
      if (one !== null) kept.append(name, one);
      continue;
    }
    for (const one of Array.isArray(value) ? value : [value]) kept.append(name, one);
  }
  const query = kept.toString();
  const plain = `/products/${encodeURIComponent(handle)}`;
  return query ? `${plain}?${query}` : plain;
}

/** The catalog's own spelling of a value, matched without regard to capitals; null when none matches. */
function catalogSpelling(value: string, spellings: readonly string[]): string | null {
  if (spellings.includes(value)) return value;
  const lower = value.toLowerCase();
  return spellings.find((one) => one.toLowerCase() === lower) ?? null;
}
