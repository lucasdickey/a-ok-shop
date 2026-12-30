/**
 * Old product addresses the catalog no longer knows, each with the page that takes its place: the closest
 * product on sale, or the kind of item it was. These products left the catalog altogether in September 2026,
 * and links to some still stand. A product taken off sale stays in the catalog as archived and needs no line
 * here: its page moves by itself (offSaleProductPath in app/products/categories.ts).
 */
const GONE_PRODUCTS: ReadonlyMap<string, `/products/${string}` | `/products?category=${string}`> = new Map([
  // Both are embroidered A-OK caps.
  ["ape-logo-embroidered", "/products/a-ok-cap"],
  // A hoodie, whatever its name says.
  ["a-okool-as-a-cucumber-tee", "/products?category=hoodies"],
  ["business-logic-crew-neck-sweatshirt", "/products?category=hoodies"],
  ["a-ok-basic-ape", "/products?category=t-shirts"],
  ["a-ok-hype-weight-overload", "/products?category=t-shirts"],
  ["a-ok-microdose-monkey-tee", "/products?category=t-shirts"],
  ["a-ok-neural-zoo-tee", "/products?category=t-shirts"],
  ["a-ok-nextjs-is-nice-space-ape", "/products?category=t-shirts"],
  ["a-ok-we-got-the-keys", "/products?category=t-shirts"],
  ["make-america-go-a-ok", "/products?category=t-shirts"],
]);

/** The old handles above. */
export const GONE_PRODUCT_HANDLES: readonly string[] = Array.from(GONE_PRODUCTS.keys());

/** Where an old product address goes, in any capitals, or null for one that never was a product's. */
export function goneProductPath(handle: string): string | null {
  return GONE_PRODUCTS.get(handle.toLowerCase()) ?? null;
}
