// Kept apart from goes-with.ts so client components can use it without bundling the catalog.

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

/** The colour to show a pick in: the first preferred one the pick comes in, else the colour of its first photo. */
export function pickColor(pick: GoesWithCard, preferred: ReadonlyArray<string | null | undefined>): string | undefined {
  return (
    preferred.find((color): color is string => Boolean(color) && pick.colors.includes(color as string)) ??
    pick.images.find((image) => image.color && pick.colors.includes(image.color))?.color ??
    pick.colors[0]
  );
}

/** The pick's photo in that colour, else its first photo. */
export function pickImage(pick: GoesWithCard, color: string | undefined) {
  return pick.images.find((image) => color && image.color === color) ?? pick.images[0];
}
