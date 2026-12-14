import { AGENT_ONLY_TAG, findCatalogVariant, getAllProducts, type SimpleProduct } from "@/app/lib/catalog";
import { MAKERS } from "@/app/lib/product-questions";
import { garmentOf, type GarmentKey } from "@/app/lib/size-charts";
import { isClothing } from "@/app/lib/sizes";

/*
 * The owner's rule: no merchandise from sweatshops. The shop can stand behind a product only when
 * the garment it is printed on comes from a maker that an independent labour group lists (MAKERS in
 * app/lib/product-questions.ts, the same record the product page's "Who makes it?" answer reads).
 *
 * Today that is the Bella + Canvas 3001 tee and 3501 long-sleeve tee, the Gildan 18500 hoodie, the Gildan
 * 18000 crewneck, the Stanley/Stella Chaser hoodie and the Comfort Colors cap (a Gildan brand). The all-over prints, the
 * Cotton Heritage sweatshirt and an older product whose garment no record names are on no list,
 * so they stay on sale but no topic page features them (sectionsFromGroups in app/lib/gift-guide.ts).
 * The monthly deal isn't a catalog product, so this check never sees it; its blank is the Gildan 18500
 * (MONTHLY_DEAL_PRINTFUL in app/lib/monthly-deal.ts).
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

/** "a, b and c" */
function listWords(words: readonly string[]): string {
  return words.length <= 1 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

/**
 * One plain line on how many pieces on sale are fair-made, naming their makers by labour group, for the
 * home page and the press page. Counted from the catalog with isFairMade, so it never says "all" while a
 * piece on sale fails the check, and names only makers the shop's record lists. Null when none passes.
 */
export function fairMadeLine(all: readonly SimpleProduct[] = getAllProducts()): string | null {
  const onSale = all.filter((product) => product.variants.edges.some(({ node }) => node.availableForSale));
  const fairMade = onSale.filter((product) => isFairMade(product, all));
  const named = fairMakersWords(fairMade, all);
  if (named === null) return null;
  const share = fairMade.length === onSale.length ? `All ${onSale.length}` : `${fairMade.length} of the ${onSale.length}`;
  return `${share} pieces on sale are printed or embroidered on garments from makers on an independent labour group's list: ${named}.`;
}

/**
 * The makers of these products' garments, by labour group, the group and maker with the most pieces first:
 * "Bella + Canvas, Gildan and Comfort Colors (Fair Labor Association), and Stanley/Stella (Fair Wear)".
 * Products that aren't fair-made are skipped. Null when none is.
 */
export function fairMakersWords(
  products: readonly SimpleProduct[],
  all: readonly SimpleProduct[] = getAllProducts()
): string | null {
  const fairMade = products.filter((product) => isFairMade(product, all));
  if (fairMade.length === 0) return null;

  // Each labour group with its makers, the group and maker with the most pieces first.
  const counts = new Map<string, { group: string; pieces: number; makers: Map<string, number> }>();
  for (const product of fairMade) {
    const { maker, group } = MAKERS[garmentFor(product, all)!]!;
    const entry = counts.get(group) ?? { group, pieces: 0, makers: new Map<string, number>() };
    entry.pieces += 1;
    entry.makers.set(maker, (entry.makers.get(maker) ?? 0) + 1);
    counts.set(group, entry);
  }
  const groups = Array.from(counts.values())
    .sort((a, b) => b.pieces - a.pieces)
    .map(({ group, makers }) => {
      const names = Array.from(makers).sort((a, b) => b[1] - a[1]).map(([maker]) => maker);
      return `${listWords(names)} (${group})`;
    });
  return groups.length <= 1 ? groups.join("") : `${groups.slice(0, -1).join(", ")}, and ${groups.at(-1)}`;
}
