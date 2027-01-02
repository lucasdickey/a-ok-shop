// Kept apart from goes-with.ts so client components can use it without bundling the catalog.

import { normaliseCountry } from "@/app/lib/shipping";
import { isUsOnly } from "@/app/lib/us-only";

export type GoesWithReason =
  | { kind: "series" }
  | { kind: "other-garment"; garment: string }
  | { kind: "theme"; tag?: string }
  | { kind: "colour"; colour: string }
  | { kind: "garment"; garment: string };

export type GoesWithReasonKind = GoesWithReason["kind"];

/** What the product page and cart need to show a pick, and for the cart to add it. */
export type GoesWithCard = {
  handle: string;
  title: string;
  price: number;
  reason: GoesWithReason;
  /** Garment photos, each with the colour it shows where it has one. */
  images: Array<{ url: string; alt: string; color?: string }>;
  /** Colours with a variant for sale, in the catalog's order. Empty when the product has no colour option. */
  colors: string[];
  /** Sizes to choose from; empty when the product takes no size. */
  sizes: string[];
  /** Variants for sale, for adding a pick to the cart (only sent to the cart). */
  variants?: Array<{ id: string; color?: string; size?: string }>;
};

/** Short, plain reason shown on a pick. */
export function describeReason(reason: GoesWithReason): string {
  switch (reason.kind) {
    case "series":
      return "Same series";
    case "other-garment":
      return `Same design, as a ${reason.garment}`;
    case "theme":
      return reason.tag ? `Also ${reason.tag}` : "Same theme";
    case "colour":
      return `Also in ${reason.colour}`;
    case "garment":
      return `Also a ${reason.garment}`;
  }
}

/**
 * The colour to show a pick in. A pick labelled by colour ("Also in Black") shows that colour, so the
 * photo and link match the label; else the first preferred one the pick comes in, else the colour of
 * its first photo. Only colours the pick is for sale in count, so a colour a buyer can't get never shows.
 */
export function pickColor(pick: GoesWithCard, preferred: ReadonlyArray<string | null | undefined>): string | undefined {
  const labelled = pick.reason.kind === "colour" ? [pick.reason.colour] : [];
  return (
    [...labelled, ...preferred].find((color): color is string => Boolean(color) && pick.colors.includes(color as string)) ??
    pick.images.find((image) => image.color && pick.colors.includes(image.color))?.color ??
    pick.colors[0]
  );
}

/**
 * A pick labelled by colour ("Also in White"), labelled by the shopper's own colour instead when it sells in that
 * one too, so the label, photo, link and cart line all show the colour they chose. `own` is the colour picked on the
 * product page, or the cart's colours in the order they were added: the first one the pick sells in counts, as in
 * pickColor. A colour that doesn't ship to this visitor is passed over (app/lib/us-only.ts), and with none left the
 * label stays. Goes before pickForCountry, which drops a pick labelled by a colour it can't send there.
 */
export function pickInOwnColor(
  pick: GoesWithCard,
  own: ReadonlyArray<string | null | undefined>,
  country: string | null | undefined
): GoesWithCard {
  if (pick.reason.kind !== "colour") return pick;
  const toUs = normaliseCountry(country) === "US";
  const colour = own.find(
    (color): color is string => Boolean(color) && pick.colors.includes(color as string) && (toUs || !isUsOnly(pick.handle, color))
  );
  return colour ? { ...pick, reason: { kind: "colour", colour } } : pick;
}

/**
 * A pick as a visitor from this country may buy it. A visitor not known to be in the US (Canada, or a
 * country not yet read) isn't offered colours that ship to the US only (app/lib/us-only.ts), the same
 * rule the cart's cap offer follows. A pick left with no colour, or labelled by a colour it lost, is
 * dropped (null). US visitors get the pick as it is.
 */
export function pickForCountry(pick: GoesWithCard, country: string | null | undefined): GoesWithCard | null {
  if (normaliseCountry(country) === "US") return pick;
  if (isUsOnly(pick.handle)) return null;
  const allowed = (color: string | undefined) => !color || !isUsOnly(pick.handle, color);
  if (pick.reason.kind === "colour" && !allowed(pick.reason.colour)) return null;
  const colors = pick.colors.filter(allowed);
  if (pick.colors.length > 0 && colors.length === 0) return null;
  if (colors.length === pick.colors.length) return pick;
  return { ...pick, colors, variants: pick.variants?.filter((variant) => allowed(variant.color)) };
}

/**
 * Whether the cart says "Ships to the US only." on a pick before it is added: for its colour, or for the size
 * chosen so far (such as XS in most colours). A US visitor isn't told about the size, which reaches them like any other.
 */
export function pickIsUsOnly(
  pick: Pick<GoesWithCard, "handle">,
  color: string | undefined,
  size: string,
  country: string | null | undefined
): boolean {
  return isUsOnly(pick.handle, color, normaliseCountry(country) === "US" ? undefined : size);
}

/** A pick's product page, in the colour it shows. The address carries nothing else: no order, no session. */
export function pickPageHref(pick: Pick<GoesWithCard, "handle">, color: string | undefined): string {
  const path = `/products/${encodeURIComponent(pick.handle)}`;
  return color ? `${path}?color=${encodeURIComponent(color)}` : path;
}

/** The pick's photo in that colour, else its first photo. */
export function pickImage(pick: GoesWithCard, color: string | undefined) {
  return pick.images.find((image) => color && image.color === color) ?? pick.images[0];
}

/**
 * The cart line a pick makes: the same line the product page would make, so checkout treats it the
 * same way, handle included so the cart's shipping note (app/lib/us-only.ts) sees what it is.
 */
export function pickCartLine(
  pick: Pick<GoesWithCard, "handle" | "title" | "price">,
  variantId: string,
  options: { size?: string; color?: string; imageUrl?: string } = {}
) {
  const { size, color, imageUrl } = options;
  return {
    id: [variantId, size, color].filter(Boolean).join(":"),
    title: pick.title + (size ? ` - ${size}` : "") + (color ? ` - ${color}` : ""),
    price: pick.price,
    quantity: 1,
    image: imageUrl || "/product-placeholder.jpg",
    variantId,
    handle: pick.handle,
    size,
    color,
  };
}

/**
 * Cart lines with each one's product handle as the server knows it from the variant, for lines
 * saved without one (or with a stale one). Returns the same array when nothing changes.
 */
export function withHandles<T extends { variantId: string; handle?: string }>(
  lines: T[],
  handles: Readonly<Record<string, string>> | undefined
): T[] {
  if (!handles) return lines;
  let changed = false;
  const next = lines.map((line) => {
    const handle = Object.prototype.hasOwnProperty.call(handles, line.variantId) ? handles[line.variantId] : undefined;
    if (!handle || handle === line.handle) return line;
    changed = true;
    return { ...line, handle };
  });
  return changed ? next : lines;
}

/**
 * The sizes to preset a pick's size picker with, best first: the shopper's own sizes from their cart.
 * With one size in the cart, that size. With several, the one the cart holds most of (counting
 * quantity), a tie going to the line added last; then the others the same way. The pick takes the
 * first one it sells in its colour, so it comes ready to add however many lines the cart holds.
 */
export function cartSizePreferences(
  cart: ReadonlyArray<{ size?: string | null; quantity?: number }>
): string[] {
  const count = new Map<string, number>();
  const last = new Map<string, number>();
  cart.forEach((line, index) => {
    if (!line.size) return;
    count.set(line.size, (count.get(line.size) ?? 0) + Math.max(1, line.quantity ?? 1));
    last.set(line.size, index);
  });
  return Array.from(count.keys()).sort(
    (a, b) => (count.get(b) ?? 0) - (count.get(a) ?? 0) || (last.get(b) ?? 0) - (last.get(a) ?? 0)
  );
}

/** A pick's preset size: the first of the cart's sizes (cartSizePreferences) that it sells in its colour. */
export function presetPickSize(sold: readonly string[], cartSizes: readonly string[]): string {
  return cartSizes.find((size) => sold.includes(size)) ?? "";
}
