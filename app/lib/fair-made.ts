import { AGENT_ONLY_TAG, findCatalogVariant, getAllProducts, type SimpleProduct } from "@/app/lib/catalog";
import { MAKERS } from "@/app/lib/product-questions";
import { garmentOf, type GarmentKey } from "@/app/lib/size-charts";
import { isClothing } from "@/app/lib/sizes";

/*
 * The owner's rule: no merchandise from sweatshops. The shop can stand behind a product only when
 * the garment it is printed on comes from a maker that an independent labour group lists (MAKERS in
 * app/lib/product-questions.ts, the same record the product page's "Who makes it?" answer reads).
 *
 * Today that is the Bella + Canvas 3001 tee, the Gildan 18500 hoodie, the Stanley/Stella Chaser
 * hoodie and the Comfort Colors cap (a Gildan brand). The all-over prints, the Cotton Heritage
 * sweatshirts, the older products whose garment no record names, and the monthly deal are on no list,
 * so they stay on sale but no topic page features them (sectionsFromGroups in app/lib/gift-guide.ts).
 *
 * The same goes for every list that offers the shop to shopping agents: the product feed, the ACP and
 * MPP catalogs and the in-browser agent's search (listedForAgents below). A product off the lists keeps
 * its page, and an agent that already names it can still read it and buy it.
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

/**
 * The products a feed or agent catalog lists: the fair-made ones. An agent-only item that is no garment (today
 * the machine-payable sticker) has no maker for the rule to read, so it keeps its place. An agent-only tee,
 * hoodie, sweatshirt or any product a garment record names goes through the maker check like the rest.
 */
export function listedForAgents<T extends SimpleProduct>(products: readonly T[], all: readonly SimpleProduct[] = getAllProducts()): T[] {
  const agentOnlyNonGarment = (product: SimpleProduct) =>
    product.tags.some((tag) => tag.toLowerCase() === AGENT_ONLY_TAG) &&
    !isClothing(product.productType, product.tags) &&
    garmentFor(product, all) === null;
  return products.filter((product) => agentOnlyNonGarment(product) || isFairMade(product, all));
}
