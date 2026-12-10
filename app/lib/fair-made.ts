import { findCatalogVariant, getAllProducts, type SimpleProduct } from "@/app/lib/catalog";
import { MAKERS } from "@/app/lib/product-questions";
import { garmentOf, type GarmentKey } from "@/app/lib/size-charts";

/*
 * The owner's rule: no merchandise from sweatshops. The shop can stand behind a product only when
 * the garment it is printed on comes from a maker that an independent labour group lists (MAKERS in
 * app/lib/product-questions.ts, the same record the product page's "Who makes it?" answer reads).
 *
 * Today that is the Bella + Canvas 3001 tee, the Gildan 18500 hoodie, the Stanley/Stella Chaser
 * hoodie and the Comfort Colors cap (a Gildan brand). The all-over prints, the Cotton Heritage
 * sweatshirts, the older products whose garment no record names, and the monthly deal are on no list,
 * so they stay on sale but no topic page features them (sectionsFromGroups in app/lib/gift-guide.ts).
 */

/** The garment a product is printed on, worked out as its product page does, or null when no record says. */
export function garmentFor(product: SimpleProduct, all: readonly SimpleProduct[] = getAllProducts()): GarmentKey | null {
  return garmentOf(product, all, (p) => findCatalogVariant(p.variants.edges[0]?.node.id ?? "")?.product.printful?.placement);
}

/** True when the product's garment maker is on an independent labour group's list. */
export function isFairMade(product: SimpleProduct, all: readonly SimpleProduct[] = getAllProducts()): boolean {
  const garment = garmentFor(product, all);
  return garment !== null && MAKERS[garment] !== undefined;
}
