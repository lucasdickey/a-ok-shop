import { AGENT_ONLY_TAG, designOf, isSameId, type SimpleProduct } from "./catalog";
import { sizesOnSale } from "./sizes";
import type { GoesWithCard, GoesWithReason, GoesWithReasonKind } from "./goes-with-card";

export { describeReason, type GoesWithCard, type GoesWithReason, type GoesWithReasonKind } from "./goes-with-card";

/*
 * "Goes with" picks: a few other products that suit the one a shopper is looking at, or what is
 * already in their cart. Chosen by rules from the catalog's own fields, not a hand-kept list of pairs,
 * so new products join on their own. The shop has no sales history, so nothing here claims that other
 * people bought these together. In order of strength:
 *
 *   1. Same series: titles that share a series name ("HALLUCINATION CLUB v0.0 — …", "… v1.0 — …").
 *   2. Same design on the other garment: the Drift Tee and the Drift Hoodie.
 *   3. Same theme: tags and title words the two share, weighted by how rare each is in the
 *      catalog. Words most products carry ("AI satire", "Apes on Keys") say nothing and are
 *      ignored, and so are tags that name a garment ("red hoodie" describes the ape's outfit).
 *   4. Shared colours, then the same kind of garment (hoodies and sweatshirts count as one):
 *      used only to make up the minimum of two picks.
 *
 * Off-sale, archived and agent-only products are never picked, a product never picks itself, and
 * one design shows once. Ties go to the closer colour match, then the newer product, then the handle,
 * so the same catalog always gives the same picks. A product in SUGGESTED_LAST comes after the other
 * picks of the same strength.
 */

export const MAX_PRODUCT_PICKS = 4;
export const MAX_CART_PICKS = 2;
/** Fewer than this, and colour matches fill in. */
const MIN_PICKS = 2;
/**
 * Products suggested last: after every other pick of the same strength (series, theme, colour…).
 * Still picked when there is room.
 */
export const SUGGESTED_LAST: ReadonlySet<string> = new Set([
  "a-ok-serverless-tee",
  "a-ok-transformer-unit-exploded-view-tee",
]);
/** A word on more than this share of the catalog tells two products apart from nothing. */
const COMMON_SHARE = 0.25;
/** Below this, a shared theme is too thin to call one (one fairly rare word is about 2 to 3). */
const MIN_THEME_SCORE = 2;

const GARMENT_WORDS = ["tee", "tees", "t-shirt", "t-shirts", "tshirt", "shirt", "shirts", "hoodie", "hoodies", "sweatshirt", "sweatshirts", "crewneck", "sticker", "stickers"];
const FILLER_WORDS = new Set(["the", "and", "for", "with", "from", "into", "edition", "a-ok", "all-over", "print"]);

const TIER = { series: 3, "other-garment": 2, theme: 1, colour: 0, garment: -1 } as const;
/** Reasons that only make up the minimum number of picks. */
const FILLERS: ReadonlyArray<GoesWithReasonKind> = ["colour", "garment"];

const optionOf = (
  variant: { selectedOptions?: Array<{ name: string; value: string }> },
  name: string
): string | undefined => variant.selectedOptions?.find((option) => option.name.toLowerCase() === name)?.value;

/** On sale to people: not archived, not agent-only, and with at least one variant for sale. */
export function isPickable(product: SimpleProduct): boolean {
  return (
    !product.archived &&
    product.availableForSale &&
    !product.tags.some((tag) => tag.toLowerCase() === AGENT_ONLY_TAG) &&
    product.variants.edges.some((edge) => edge.node.availableForSale)
  );
}

/** The kind of garment, from the product's own type: "tee", "hoodie", "sweatshirt", or the type itself. */
export function garmentOf(product: { productType: string }): string {
  const type = product.productType.toLowerCase();
  if (type.includes("sweatshirt") || type.includes("crewneck")) return "sweatshirt";
  if (type.includes("hoodie")) return "hoodie";
  if (type.includes("shirt") || type.includes("tee")) return "tee";
  return type;
}

// Hoodies and sweatshirts are both the warm layer over a tee.
const familyOf = (product: { productType: string }) => {
  const garment = garmentOf(product);
  return garment === "hoodie" || garment === "sweatshirt" ? "layer" : garment;
};

/**
 * The series a title belongs to: the words before a version ("v1.0") or a dash that sets off an
 * edition name. "HALLUCINATION CLUB v0.0 — Inference Error Edition" → "hallucination club".
 * The brand name in front ("A-OK") is not a series. Null when the title names none.
 */
export function seriesOf(product: { title: string }): string | null {
  const title = product.title.toLowerCase().replace(/^a-ok\s*(?:[-—–]\s*)?/, "").trim();
  const match = title.match(/^(.+?)\s+(?:v\d+(?:\.\d+)*\b|[—–]\s|-\s)/);
  const series = match?.[1].trim();
  return series && series.length >= 3 ? series : null;
}

/** Colours with a variant for sale; a product without a colour option has none. */
export function colorsOf(product: SimpleProduct): string[] {
  const listed = product.options?.find((option) => option.name.toLowerCase() === "color")?.values ?? [];
  const forSale = new Set(
    product.variants.edges
      .filter((edge) => edge.node.availableForSale)
      .map((edge) => optionOf(edge.node, "color"))
      .filter((color): color is string => Boolean(color))
  );
  return forSale.size > 0 ? listed.filter((color) => forSale.has(color)) : [];
}

// Colours two garments can share; an all-over print has no garment colour.
const matchableColors = (product: SimpleProduct) => colorsOf(product).filter((color) => color.toLowerCase() !== "all-over");

const namesGarment = (text: string) => text.split(/[\s—–]+/).some((word) => GARMENT_WORDS.includes(word));

/** Whole tags, and the words in tags and in the design's name, lower-cased. */
function themeTokens(product: SimpleProduct): Set<string> {
  const tokens = new Set<string>();
  const addWords = (text: string) => {
    for (const word of text.split(/[^a-z0-9-]+/)) {
      if (word.length >= 3 && !FILLER_WORDS.has(word) && !GARMENT_WORDS.includes(word)) tokens.add(word);
    }
  };
  for (const raw of product.tags) {
    const tag = raw.toLowerCase().trim();
    if (!tag || namesGarment(tag)) continue;
    tokens.add(`#${tag}`);
    addWords(tag);
  }
  addWords(designOf(product).replace(/^a-ok\s*(?:[-—–]\s*)?/, ""));
  return tokens;
}

type Scored = {
  product: SimpleProduct;
  reason: GoesWithReason;
  tier: number;
  theme: number;
  colour: number;
};

/** How well `candidate` goes with `base`, or null when it doesn't. */
function scorePair(
  base: SimpleProduct,
  candidate: SimpleProduct,
  weights: Map<string, number>,
  tokens: (product: SimpleProduct) => Set<string>
): Scored | null {
  if (isSameId(base.id, candidate.id) || base.handle === candidate.handle) return null;

  const baseTokens = tokens(base);
  let theme = 0;
  let bestTag: { token: string; weight: number } | null = null;
  for (const token of Array.from(tokens(candidate))) {
    if (!baseTokens.has(token)) continue;
    const weight = weights.get(token) ?? 0;
    theme += weight;
    if (token.startsWith("#") && weight > 0 && (!bestTag || weight > bestTag.weight)) {
      bestTag = { token, weight };
    }
  }
  // Show the tag as the candidate spells it ("AI agents", not "ai agents").
  const tagText = bestTag && candidate.tags.find((tag) => `#${tag.toLowerCase().trim()}` === bestTag?.token)?.trim();

  const baseColors = matchableColors(base);
  const candidateColors = matchableColors(candidate);
  const shared = candidateColors.filter((color) => baseColors.includes(color));
  const colour = shared.length / Math.max(1, baseColors.length, candidateColors.length);

  const series = seriesOf(base);
  let reason: GoesWithReason | null = null;
  if (series && series === seriesOf(candidate) && designOf(base) !== designOf(candidate)) {
    reason = { kind: "series" };
  } else if (designOf(base) === designOf(candidate) && garmentOf(base) !== garmentOf(candidate)) {
    reason = { kind: "other-garment", garment: garmentOf(candidate) };
  } else if (theme >= MIN_THEME_SCORE) {
    reason = tagText ? { kind: "theme", tag: tagText } : { kind: "theme" };
  } else if (shared.length > 0) {
    reason = { kind: "colour", colour: shared[0] };
  } else if (familyOf(base) === familyOf(candidate)) {
    reason = { kind: "garment", garment: garmentOf(candidate) };
    // The theme score is zero here; use it to put the very same garment ahead of its family.
    if (garmentOf(base) === garmentOf(candidate)) theme += 1;
  }
  return reason ? { product: candidate, reason, tier: TIER[reason.kind], theme, colour } : null;
}

const suggestedLast = (product: SimpleProduct) => Number(SUGGESTED_LAST.has(product.handle));
const created = (product: SimpleProduct) => Date.parse(product.createdAt) || 0;

function byStrength(a: Scored, b: Scored): number {
  return (
    b.tier - a.tier ||
    suggestedLast(a.product) - suggestedLast(b.product) ||
    b.theme - a.theme ||
    b.colour - a.colour ||
    created(b.product) - created(a.product) ||
    (a.product.handle < b.product.handle ? -1 : a.product.handle > b.product.handle ? 1 : 0)
  );
}

/** Rarity weights for theme tokens across the pickable catalog: rarer shared words count for more. */
function themeWeights(pool: SimpleProduct[], tokens: (product: SimpleProduct) => Set<string>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const product of pool) {
    tokens(product).forEach((token) => counts.set(token, (counts.get(token) ?? 0) + 1));
  }
  const weights = new Map<string, number>();
  counts.forEach((count, token) => {
    // A token on one product can't be shared; one on most products says nothing.
    if (count >= 2 && count <= Math.max(2, pool.length * COMMON_SHARE)) {
      weights.set(token, Math.log(pool.length / count));
    }
  });
  return weights;
}

/** Strongest first, one per design; colour and garment matches only make up the minimum. */
function choose(scored: Scored[], max: number): Scored[] {
  const chosen: Scored[] = [];
  const designs = new Set<string>();
  for (const pick of [...scored].sort(byStrength)) {
    if (chosen.length >= max) break;
    if (FILLERS.includes(pick.reason.kind) && chosen.length >= MIN_PICKS) break;
    const design = designOf(pick.product);
    if (designs.has(design)) continue;
    designs.add(design);
    chosen.push(pick);
  }
  return chosen;
}

function prepare(catalog: SimpleProduct[]) {
  const pool = catalog.filter(isPickable);
  const cache = new Map<string, Set<string>>();
  const tokens = (product: SimpleProduct) => {
    let set = cache.get(product.handle);
    if (!set) cache.set(product.handle, (set = themeTokens(product)));
    return set;
  };
  return { pool, tokens, weights: themeWeights(pool, tokens) };
}

/** Up to four products that go with `product`, strongest first. */
export function pickGoesWith(
  product: SimpleProduct,
  catalog: SimpleProduct[],
  max: number = MAX_PRODUCT_PICKS
): Array<{ product: SimpleProduct; reason: GoesWithReason }> {
  const { pool, tokens, weights } = prepare(catalog);
  const scored = pool
    .map((candidate) => scorePair(product, candidate, weights, tokens))
    .filter((pick): pick is Scored => pick !== null);
  return choose(scored, max).map(({ product: picked, reason }) => ({ product: picked, reason }));
}

/**
 * Up to two products that go with what is in the cart, none of them already in it. Each candidate
 * counts by its best match with any one cart product.
 */
export function pickGoesWithCart(
  inCart: SimpleProduct[],
  catalog: SimpleProduct[],
  max: number = MAX_CART_PICKS
): Array<{ product: SimpleProduct; reason: GoesWithReason }> {
  if (inCart.length === 0) return [];
  const { pool, tokens, weights } = prepare(catalog);
  const isInCart = (candidate: SimpleProduct) =>
    inCart.some((item) => isSameId(item.id, candidate.id) || item.handle === candidate.handle);
  const best = new Map<string, Scored>();
  for (const base of inCart) {
    for (const candidate of pool) {
      if (isInCart(candidate)) continue;
      const pick = scorePair(base, candidate, weights, tokens);
      const current = best.get(candidate.handle);
      if (pick && (!current || byStrength(pick, current) < 0)) best.set(candidate.handle, pick);
    }
  }
  return choose(Array.from(best.values()), max).map(({ product, reason }) => ({ product, reason }));
}

/** What the page needs to show a pick. Variants are included only for the cart, which adds picks. */
export function toGoesWithCard(
  product: SimpleProduct,
  reason: GoesWithReason,
  { withVariants = false }: { withVariants?: boolean } = {}
): GoesWithCard {
  const colors = colorsOf(product);
  const images = product.images.edges
    .map((edge) => edge.node)
    .filter((image) => !image.presentation)
    .map((image) => ({ url: image.url, alt: image.altText || product.title, color: image.color }));
  return {
    handle: product.handle,
    title: product.title,
    price: parseFloat(product.priceRange.minVariantPrice.amount),
    reason,
    images,
    colors,
    // Sizes on sale in any color; the cart narrows them to the pick's color (sizesInColor).
    sizes: sizesOnSale(product),
    ...(withVariants
      ? {
          variants: product.variants.edges
            .filter((edge) => edge.node.availableForSale)
            .map((edge) => ({
              id: edge.node.id,
              color: optionOf(edge.node, "color"),
              size: optionOf(edge.node, "size"),
            })),
        }
      : {}),
  };
}
