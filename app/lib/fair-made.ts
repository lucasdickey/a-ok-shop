import { AGENT_ONLY_TAG, findCatalogVariant, getAllProducts, type SimpleProduct } from "@/app/lib/catalog";
import { LABOUR_GROUPS, MAKERS, type LabourGroup } from "@/app/lib/product-questions";
import { garmentOf, type GarmentKey } from "@/app/lib/size-charts";
import { isClothing } from "@/app/lib/sizes";
import { shipsNothing } from "@/app/lib/shipping";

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
export function listWords(words: readonly string[]): string {
  return words.length <= 1 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

/**
 * The pieces on sale, and the fair-made ones among them. A download (shipsNothing) isn't a piece: nothing
 * is made, so no maker can be named, and it is left out of both counts.
 */
function fairMadeOnSale(all: readonly SimpleProduct[]): { onSale: SimpleProduct[]; fairMade: SimpleProduct[] } {
  const onSale = all.filter((product) => !shipsNothing(product) && product.variants.edges.some(({ node }) => node.availableForSale));
  return { onSale, fairMade: onSale.filter((product) => isFairMade(product, all)) };
}

/**
 * One plain line on how many pieces on sale are fair-made, naming their makers by labour group, for the
 * home page and the press page. Counted from the catalog with isFairMade, so it never says "all" while a
 * piece on sale fails the check, and names only makers the shop's record lists. Null when none passes.
 */
export function fairMadeLine(all: readonly SimpleProduct[] = getAllProducts()): string | null {
  const { onSale, fairMade } = fairMadeOnSale(all);
  const named = fairMakersWords(fairMade, all);
  if (named === null) return null;
  const share = fairMade.length === onSale.length ? `All ${onSale.length}` : `${fairMade.length} of the ${onSale.length}`;
  const lists = fairMakerGroups(fairMade, all).length === 1 ? "an independent labour group's list" : "independent labour groups' lists";
  return `${share} pieces on sale are printed or embroidered on garments from makers on ${lists}: ${named}.`;
}

/** One labour group and the makers of these products' garments it lists, as MAKERS records them. */
type FairMakerGroup = { group: LabourGroup; makers: Array<{ maker: string; brandOf?: string }> };

/**
 * The makers of these products' garments, by labour group, the group and maker with the most pieces first.
 * Products that aren't fair-made are skipped.
 */
function fairMakerGroups(products: readonly SimpleProduct[], all: readonly SimpleProduct[]): FairMakerGroup[] {
  const counts = new Map<LabourGroup, { pieces: number; makers: Map<string, { brandOf?: string; pieces: number }> }>();
  for (const product of products.filter((p) => isFairMade(p, all))) {
    const { maker, group, brandOf } = MAKERS[garmentFor(product, all)!]!;
    const entry = counts.get(group) ?? { pieces: 0, makers: new Map() };
    entry.pieces += 1;
    entry.makers.set(maker, { brandOf, pieces: (entry.makers.get(maker)?.pieces ?? 0) + 1 });
    counts.set(group, entry);
  }
  return Array.from(counts)
    .sort((a, b) => b[1].pieces - a[1].pieces)
    .map(([group, { makers }]) => ({
      group,
      makers: Array.from(makers)
        .sort((a, b) => b[1].pieces - a[1].pieces)
        .map(([maker, { brandOf }]) => (brandOf ? { maker, brandOf } : { maker })),
    }));
}

/**
 * The makers of these products' garments, by labour group, the group and maker with the most pieces first, each
 * named as the group lists it, in the same words as the press page's Plain facts (fairMakersFact): a member
 * company as a member, and a maker the group lists as another's brand as that brand, never as a member.
 * "Bella + Canvas and Gildan, member companies of the Fair Labor Association, and Comfort Colors, a Gildan brand;
 * and Stanley/Stella, a member of Fair Wear". Products that aren't fair-made are skipped. Null when none is.
 */
export function fairMakersWords(
  products: readonly SimpleProduct[],
  all: readonly SimpleProduct[] = getAllProducts()
): string | null {
  const groups = fairMakerGroups(products, all).map(({ group, makers }) => {
    const { name, member, members } = LABOUR_GROUPS[group];
    const named = makers.filter((m) => !m.brandOf).map((m) => m.maker);
    // A brand whose company sells nothing here names that company as the member, as the maker's own line does.
    const brands = makers
      .filter((m) => m.brandOf)
      .map((m) => `${m.maker}, a ${m.brandOf} brand${named.includes(m.brandOf!) ? "" : ` (${m.brandOf} is ${member} of ${name})`}`);
    if (named.length === 0) return listWords(brands);
    const membership = `${listWords(named)}, ${named.length === 1 ? member : members} of ${name}`;
    return brands.length === 0 ? membership : `${membership}, and ${listWords(brands)}`;
  });
  if (groups.length === 0) return null;
  return groups.length <= 1 ? groups.join("") : `${groups.slice(0, -1).join("; ")}; and ${groups.at(-1)}`;
}

/**
 * The press page's Plain facts line on garment makers: the same makers, from the same pieces on sale, as
 * fairMadeLine names, saying what each labour group is once, and naming a maker the group lists as another's
 * brand as that brand, never as a member. "Garment makers: Bella + Canvas and Gildan are member companies of
 * the Fair Labor Association, an independent group that checks working conditions in its members' factories,
 * and Comfort Colors is a Gildan brand." While a piece on sale fails the check, it opens "Garment makers for
 * 54 of the 55 pieces on sale:". Null when no piece on sale passes.
 */
export function fairMakersFact(all: readonly SimpleProduct[] = getAllProducts()): string | null {
  const { onSale, fairMade } = fairMadeOnSale(all);
  const groups = fairMakerGroups(fairMade, all).map(({ group, makers }) => {
    const { name, member, members, about } = LABOUR_GROUPS[group];
    const brands = makers.filter((m) => m.brandOf);
    const named = makers.filter((m) => !m.brandOf).map((m) => m.maker);
    // A brand's company is named as the member even when none of its own garments is on sale.
    const companies = [...named, ...brands.map((m) => m.brandOf!).filter((c, i, list) => !named.includes(c) && list.indexOf(c) === i)];
    const membership = `${listWords(companies)} ${companies.length === 1 ? `is ${member}` : `are ${members}`} of ${name}, ${about}`;
    if (brands.length === 0) return membership;
    const brandWords = listWords(brands.map((m) => `${m.maker} is a ${m.brandOf} brand`));
    return named.length > 0 ? `${membership}, and ${brandWords}` : `${brandWords}, and ${membership}`;
  });
  if (groups.length === 0) return null;
  const lead = fairMade.length === onSale.length ? "Garment makers" : `Garment makers for ${fairMade.length} of the ${onSale.length} pieces on sale`;
  return `${lead}: ${groups.join("; ")}.`;
}
