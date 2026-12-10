import { AGENT_ONLY_TAG, findCatalogVariant, getAllProducts, type SimpleProduct } from "@/app/lib/catalog";
import { MAKERS } from "@/app/lib/product-questions";
import { garmentOf, type GarmentKey } from "@/app/lib/size-charts";
import { isClothing } from "@/app/lib/sizes";

/*
 * The owner's rule: no merchandise from sweatshops. The shop can stand behind a product only when
 * the garment it is printed on comes from a maker that an independent labour group lists (MAKERS in
 * app/lib/product-questions.ts, the same record the product page's "Who makes it?" answer reads).
 *
 * Today that is the Bella + Canvas 3001 tee and 3501 long-sleeve tee, the Gildan 18500 hoodie, the Stanley/Stella Chaser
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
 * The products a feed or agent catalog lists: the fair-made ones. An agent-only digital item (tagged "digital",
 * today the machine-payable sticker) is a download: nothing is made, so there is no maker for the rule to read,
 * and it keeps its place. Any other item, agent-only or not, goes through the maker check: an agent-only tee,
 * hoodie or sweatshirt, a product a garment record names, and a physical item no record names (say a future
 * beanie), which stays off the lists until a record shows a listed maker.
 */
export function listedForAgents<T extends SimpleProduct>(products: readonly T[], all: readonly SimpleProduct[] = getAllProducts()): T[] {
  const hasTag = (product: SimpleProduct, wanted: string) => product.tags.some((tag) => tag.toLowerCase() === wanted);
  const agentOnlyDownload = (product: SimpleProduct) =>
    hasTag(product, AGENT_ONLY_TAG) &&
    hasTag(product, "digital") &&
    !isClothing(product.productType, product.tags) &&
    garmentFor(product, all) === null;
  return products.filter((product) => agentOnlyDownload(product) || isFairMade(product, all));
}
