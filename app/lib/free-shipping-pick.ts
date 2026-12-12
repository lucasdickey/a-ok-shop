import { getAllProducts, type SimpleProduct } from "@/app/lib/catalog";
import { CAP_OFFER_HANDLE, showsCapOffer, type CapOfferProduct } from "@/app/lib/cap-offer";
import { getCapOffer } from "@/app/lib/cap-offer-server";
import { isFairMade } from "@/app/lib/fair-made";
import { showsFreeShippingPick } from "@/app/lib/free-shipping";
import { garmentOf, isPickable, pickGoesWithCart, toGoesWithCard } from "@/app/lib/goes-with";
import { pickForCountry, type GoesWithCard, type GoesWithReason } from "@/app/lib/goes-with-card";
import { FREE_SHIPPING_THRESHOLD_CENTS, normaliseCountry } from "@/app/lib/shipping";
import { sizesOnSale } from "@/app/lib/sizes";

/*
 * The cart's free-shipping pick (app/components/cart/FreeShippingPick.tsx): one item that takes a cart under
 * the free-shipping mark past it, with a one-tap add. It shows the gap closing, at the shop's own prices: no
 * discount, nothing given away. The cap has its own line (app/lib/cap-offer.ts) for the US carts it fits, so
 * this pick is for every other cart under the mark: Canada, a cart that already holds the cap.
 *
 * Only an item a shopper in that country can buy today: on sale to people, fair-made (app/lib/fair-made.ts),
 * not already in the cart, in a colour that ships there (app/lib/us-only.ts), in the sizes it is on sale in
 * (sizesOnSale), each variant at the item's one price. Of those, an item that closes the gap comes first;
 * then the lighter garment (a tee before a hoodie); then the lower price; then the closer match to the cart
 * (app/lib/goes-with.ts); then the newer product. When nothing closes the gap, the nearest price below it.
 * The cart's two "goes with your cart" picks are skipped where another item fits. The cart now shows one
 * suggestion at a time (app/lib/cart-suggestion.ts), so those picks no longer show beside this one.
 */

/** The pick as the cart shows and adds it. */
export type FreeShippingPick = GoesWithCard & {
  /** One piece, in cents: every variant offered costs this. */
  priceCents: number;
  /** True when adding it takes the cart to free shipping. */
  closesGap: boolean;
  /** True when `reason` is a real match with the cart; false for a plain add-on, whose reason isn't shown. */
  matched: boolean;
};

const centsOf = (amount: string) => Math.round(parseFloat(amount) * 100);

/** Lighter garments first: a tee, then anything else (hoodies, sweatshirts). The cap has its own line. */
function weightOf(product: SimpleProduct): number {
  return garmentOf(product) === "tee" ? 0 : 1;
}

/** The product as the pick offers it in this country, or null when nothing of it can be offered there. */
function toPick(
  product: SimpleProduct,
  country: string,
  match: { reason: GoesWithReason } | undefined,
  gapCents: number
): FreeShippingPick | null {
  const priceCents = centsOf(product.priceRange.minVariantPrice.amount);
  if (!Number.isFinite(priceCents) || priceCents <= 0) return null;
  // Only variants on sale at the one price the line shows; checkout prices each again from the catalog.
  const atPrice = new Set(
    product.variants.edges
      .filter(({ node }) => node.availableForSale && centsOf(node.price.amount) === priceCents)
      .map(({ node }) => node.id)
  );
  const card = toGoesWithCard(product, match?.reason ?? { kind: "garment", garment: garmentOf(product) }, {
    withVariants: true,
  });
  const variants = (card.variants ?? []).filter((variant) => atPrice.has(variant.id));
  const onSale = sizesOnSale(product);
  const sized: GoesWithCard = {
    ...card,
    sizes: card.sizes.filter((size) => onSale.includes(size)),
    variants: variants.filter((variant) => !variant.size || onSale.includes(variant.size)),
  };
  const local = pickForCountry(sized, country);
  if (!local || !local.variants || local.variants.length === 0) return null;
  // Colours left with no variant to add are dropped, so the pick never shows one it can't add.
  const colors =
    local.colors.length > 0 ? local.colors.filter((color) => local.variants!.some((variant) => variant.color === color)) : [];
  if (local.colors.length > 0 && colors.length === 0) return null;
  if (local.sizes.length > 0 && !local.variants.some((variant) => variant.size && local.sizes.includes(variant.size))) return null;
  return { ...local, colors, priceCents, closesGap: priceCents >= gapCents, matched: Boolean(match) };
}

/**
 * The one item to suggest for this cart, or null: none for an empty cart, one that already ships free, a
 * visitor outside the US and Canada or of unknown country, or a US cart the cap's own line covers.
 * `inCart` is the cart's catalog products; `subtotalCents` its subtotal, as the cart's gap line reads it.
 */
export function pickFreeShippingAddOn(input: {
  inCart: readonly SimpleProduct[];
  subtotalCents: number;
  country: string | null | undefined;
  catalog?: readonly SimpleProduct[];
  /** The cap offer as the cart loads it; null when the cap isn't on sale. */
  capOffer?: CapOfferProduct | null;
}): FreeShippingPick | null {
  const { inCart, subtotalCents } = input;
  const country = normaliseCountry(input.country);
  if (!country || !showsFreeShippingPick({ express: false, country, subtotalCents, lineCount: inCart.length })) return null;

  const cap = input.capOffer === undefined ? getCapOffer() : input.capOffer;
  const handles = inCart.map((product) => product.handle);
  if (
    cap &&
    showsCapOffer({ country, subtotalCents, lines: handles.map((handle) => ({ handle })), capPriceCents: cap.priceCents })
  ) {
    return null;
  }

  const catalog = [...(input.catalog ?? getAllProducts())];
  const gapCents = FREE_SHIPPING_THRESHOLD_CENTS - subtotalCents;

  // How well each product goes with the cart, best first; the first two are the cart's own picks.
  const matches = pickGoesWithCart([...inCart], catalog, catalog.length);
  const matchRank = new Map(matches.map((match, index) => [match.product.handle, index]));
  const shownAbove = new Set(pickGoesWithCart([...inCart], catalog).map((match) => match.product.handle));

  const order = new Map(catalog.map((product, index) => [product.handle, index]));
  const candidates: Array<{ pick: FreeShippingPick; product: SimpleProduct }> = [];
  for (const product of catalog) {
    if (product.handle === CAP_OFFER_HANDLE || handles.includes(product.handle)) continue;
    if (!isPickable(product) || !isFairMade(product, catalog)) continue;
    const match = matches.find((entry) => entry.product.handle === product.handle);
    const pick = toPick(product, country, match, gapCents);
    if (pick) candidates.push({ pick, product });
  }

  const rank = (handle: string) => matchRank.get(handle) ?? Number.MAX_SAFE_INTEGER;
  candidates.sort(
    (a, b) =>
      Number(b.pick.closesGap) - Number(a.pick.closesGap) ||
      // Nothing closes the gap: the nearest price below it.
      (a.pick.closesGap ? 0 : b.pick.priceCents - a.pick.priceCents) ||
      weightOf(a.product) - weightOf(b.product) ||
      a.pick.priceCents - b.pick.priceCents ||
      rank(a.pick.handle) - rank(b.pick.handle) ||
      (order.get(a.pick.handle) ?? 0) - (order.get(b.pick.handle) ?? 0)
  );

  const fresh = candidates.find(({ pick }) => !shownAbove.has(pick.handle));
  return (fresh ?? candidates[0])?.pick ?? null;
}
