import { designOf, findCatalogVariant, getAllProducts, getProductByHandle, type SimpleProduct } from "./catalog";
import { colorsOf, pickGoesWithCart, toGoesWithCard, type GoesWithCard } from "./goes-with";
import { MONTHLY_DEAL, isMonthlyDealVariant } from "./monthly-deal";
import { isUsOnly } from "./us-only";
import type { OrderLine } from "./gift-card";

/*
 * "Goes with" picks for the thank-you pages (app/components/OrderPicks.tsx): a few products that
 * suit what a buyer has just paid for, by the same rules as the cart's picks (app/lib/goes-with.ts),
 * none of them already in the order. Nothing here is a discount or an offer; each pick is a link
 * to its product page.
 *
 * Delivery must take two weeks or less, so an order shipping anywhere but the US gets no pick the
 * shop can't send there in time (app/lib/us-only.ts), and never one of those colours. When Stripe
 * has no country for the order, the same holds: a pick is never one the buyer can't get.
 */

export const MIN_ORDER_PICKS = 2;
export const MAX_ORDER_PICKS = 4;

/**
 * The catalog products an order holds, once each. A monthly deal line counts as the catalog
 * product with the same design (the deal is a hoodie the catalog also sells), when there is one.
 */
export function orderedProducts(lines: readonly OrderLine[], catalog: SimpleProduct[] = getAllProducts()): SimpleProduct[] {
  const bought: SimpleProduct[] = [];
  const add = (product: SimpleProduct | null | undefined) => {
    if (product && !bought.some((known) => known.handle === product.handle)) bought.push(product);
  };
  for (const line of lines) {
    if (line.variantId && isMonthlyDealVariant(line.variantId)) {
      add(catalog.find((product) => designOf(product) === designOf(MONTHLY_DEAL)));
      continue;
    }
    const handle = (line.variantId && findCatalogVariant(line.variantId)?.product.handle) || line.handle;
    if (!handle) continue;
    add(catalog.find((product) => product.handle === handle) ?? getProductByHandle(handle, { includeArchived: true }));
  }
  return bought;
}

/** True when the product, in at least one colour it sells, can be sent outside the US in time. */
function shipsBeyondUs(product: SimpleProduct): boolean {
  if (isUsOnly(product.handle)) return false;
  const colors = colorsOf(product);
  return colors.length === 0 || colors.some((color) => !isUsOnly(product.handle, color));
}

/** The card without the colours (and their photos) that can't reach the buyer in time. */
function withoutUsOnlyColors(card: GoesWithCard): GoesWithCard {
  const slow = (color: string | undefined) => Boolean(color) && isUsOnly(card.handle, color);
  if (!card.colors.some(slow)) return card;
  const images = card.images.filter((image) => !slow(image.color));
  return {
    ...card,
    colors: card.colors.filter((color) => !slow(color)),
    images: images.length > 0 ? images : card.images.filter((image) => !image.color),
  };
}

/**
 * A pick labelled by colour ("Also in Beige") must be for sale in that colour, or the label names a
 * colour the buyer can't get. When that colour was taken off as US-only, name another colour the
 * pick shares with the order that is still for sale; with none, the pick only matched on a colour
 * the buyer can't have, so it goes.
 */
function labelOnlyColorsForSale(card: GoesWithCard, bought: SimpleProduct[]): GoesWithCard | null {
  if (card.reason.kind !== "colour" || card.colors.includes(card.reason.colour)) return card;
  const boughtColors = new Set(bought.flatMap(colorsOf));
  const shared = card.colors.find((color) => color.toLowerCase() !== "all-over" && boughtColors.has(color));
  return shared ? { ...card, reason: { kind: "colour", colour: shared } } : null;
}

/**
 * Two to four picks for an order shipping to `country` (a two-letter code, or null when unknown),
 * strongest first; none when the rules find fewer than two. Cards carry no variants: a pick is
 * opened on its own page, not added from here.
 */
export function pickForOrder(
  bought: SimpleProduct[],
  country: string | null,
  catalog: SimpleProduct[] = getAllProducts()
): GoesWithCard[] {
  if (bought.length === 0) return [];
  const toUs = country?.toUpperCase() === "US";
  const candidates = toUs ? catalog : catalog.filter(shipsBeyondUs);
  const picks = pickGoesWithCart(bought, candidates, MAX_ORDER_PICKS).flatMap(({ product, reason }) => {
    const card = toGoesWithCard(product, reason);
    if (toUs) return [card];
    const labelled = labelOnlyColorsForSale(withoutUsOnlyColors(card), bought);
    return labelled ? [labelled] : [];
  });
  return picks.length >= MIN_ORDER_PICKS ? picks : [];
}
