import { AGENTS_DELIVERY_LINES } from "@/app/lib/agents-page";
import { getAllProducts, type SimpleProduct } from "@/app/lib/catalog";
import { NO_DELIVERY_TIME } from "@/app/lib/christmas-delivery";
import { formatCents } from "@/app/lib/free-shipping";
import { giftGuideShippingNote } from "@/app/lib/gift-guide";
import { FLAT_SHIPPING_CENTS, FREE_SHIPPING_THRESHOLD_CENTS, SHIPPING_REGION } from "@/app/lib/shipping";
import { openEuropeCountries } from "@/app/lib/europe";
import { europeAlsoLines } from "@/app/lib/delivery-time";
import { CLOTHING_SIZES, getClothingSizes, isClothing, sizesInColor } from "@/app/lib/sizes";
import { MAX_QUANTITY_PER_ITEM } from "@/app/lib/store-checkout";
import { isUsOnly } from "@/app/lib/us-only";

/*
 * Team orders (/team-orders): for someone buying shirts for a whole team, a lab or an offsite.
 * It says how to put several designs, colors and sizes in one cart, as the cart works today, and
 * promises nothing more: there is no team price, invoice, custom print or split shipping, and the
 * page says so plainly rather than leave a buyer to assume one. Tees in pairs do cost less, as in
 * any order, so the page gives that price too, in the shop's own sentence (agentSetLine,
 * app/lib/sets-server.ts).
 *
 * Every fact comes from the rule checkout itself uses: the most of one line (MAX_QUANTITY_PER_ITEM,
 * app/lib/store-checkout.ts), the sizes each color is sold in (getClothingSizes and sizesInColor,
 * app/lib/sizes.ts), the colors that ship to the US only (app/lib/us-only.ts, through the gift
 * guide's note), free shipping and the flat rate (app/lib/shipping.ts), and the delivery times the
 * thank-you page states (AGENTS_DELIVERY_LINES, kept in step with it by a test).
 *
 * A click on a product link keeps the visit tag TEAM_ORDERS_SOURCE_TAG (the link's address stays
 * plain), one of the shop's own tags
 * (IN_SHOP_SOURCE_TAGS in app/lib/source-tag.ts), so an order that started here shows
 * "Came from: team" in the owner's order email, and never takes a post's or ad's credit.
 */

/** The visit tag a click on the page's product links keeps. */
export const TEAM_ORDERS_SOURCE_TAG = "team";

/** The page's address. */
export const TEAM_ORDERS_PATH = "/team-orders";

/** Search title and description (about 60 and 160 characters show in results). */
export const TEAM_ORDERS_TITLE = "Team orders: tees for the whole team · A-OK";
export const TEAM_ORDERS_DESCRIPTION =
  "Buying tees or hoodies for a team? One cart takes several designs, colors and sizes, with one checkout and one address. Printed when you order.";

/** The most of one design, in one color and size, that one order takes. */
export const TEAM_LINE_LIMIT = MAX_QUANTITY_PER_ITEM;

/** How a team order goes, step by step, as the product page, the cart and checkout work today. */
export const TEAM_ORDER_STEPS: readonly string[] = [
  "Open a design, pick a color and a size, set how many, and add it to the cart.",
  "For another size or color of the same design, change the picker and add again. Each design, color and size is its own line in the cart, so a second size never merges into the first.",
  `In the cart, change any line with + and −, up to ${TEAM_LINE_LIMIT} of each line. For more than ${TEAM_LINE_LIMIT} of one design in one color and size, place a second order.`,
  "Check out once. You pay once, and the whole order goes to the one address you enter on the checkout page.",
  // Once a European country is open (app/lib/europe.ts) the cart also checks the country picked.
  openEuropeCountries().length === 0
    ? "If anything in the cart ships to US addresses only, so does the whole order. The cart says so before you check out."
    : "If anything in the cart can't go to the country you ship to, the cart says so before you check out.",
];

/** What the shop doesn't do for a team, said once, so nobody orders expecting it. */
export const TEAM_ORDER_LIMITS =
  "Prices are the shop's usual ones. There's no team price, no invoice, no custom print and no shipping to several addresses in one order.";

/** Shipping costs and places, from the shop's shipping settings, and any open European country (europe.ts). */
export function teamShippingLine(): string {
  const europe = europeAlsoLines();
  return `We ship to ${SHIPPING_REGION}. Shipping is free on orders from ${formatCents(
    FREE_SHIPPING_THRESHOLD_CENTS
  )}, and a flat ${formatCents(FLAT_SHIPPING_CENTS)} below that, once for the whole order.${europe ? ` ${europe}` : ""}`;
}

/** When an order arrives: the thank-you page's words, as the "Send your agent" page uses them. */
export const TEAM_DELIVERY_LINES = AGENTS_DELIVERY_LINES;

export type TeamPick = {
  handle: string;
  /** The joke, plainly, from the product's own description. One sentence or two, no selling. */
  joke: string;
};

/**
 * Designs that suit a team: each sold in at least four colors, so people can wear the same design
 * in a color of their own. Only handles live here: names, prices, colors and sizes come from the
 * catalog, and a product taken off sale drops out by itself.
 */
export const TEAM_PICKS: readonly TeamPick[] = [
  {
    handle: "a-ok-sharded-tee",
    joke: "The ape, split across three graphics cards because he's too big for one, drawn as an assembly diagram. Fine in three.",
  },
  {
    handle: "a-ok-local-minimum-tee",
    joke: "The ape found a comfortable dip in the loss curve and stopped looking, with a deeper one right next door.",
  },
  {
    handle: "a-ok-refusal-tee",
    joke: "Models are trained to turn some requests down. The pixel-art ape stands inside a shield, and the question marks bounce off it.",
  },
  {
    handle: "a-ok-insert-token-tee",
    joke: "Arcades ran on tokens long before language models did. The ape waits at the continue screen, on your budget.",
  },
  {
    handle: "a-ok-deepfake-hoodie",
    joke: "The ape holds up a flawless mask of his own face. A hoodie, for the cold office.",
  },
];

/** The fewest colors a pick is sold in. */
export const TEAM_PICK_MIN_COLORS = 4;

/** The colors a product sells, as its Color option lists them. */
function colorsOf(product: Pick<SimpleProduct, "options">): string[] {
  return product.options?.find((option) => option.name.toLowerCase() === "color")?.values ?? [];
}

/** "A, B and C" */
function listNames(names: readonly string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** "XS–2XL" for a run of the shop's sizes in order, else the sizes listed: "S, M and XL". */
export function sizeRange(sizes: readonly string[]): string {
  const start = CLOTHING_SIZES.indexOf(sizes[0]);
  const isRun =
    sizes.length > 2 && start >= 0 && sizes.every((size, index) => CLOTHING_SIZES[start + index] === size);
  return isRun ? `${sizes[0]}–${sizes[sizes.length - 1]}` : listNames(sizes);
}

/** Each variant's color, size and whether it is on sale, as sizesInColor reads them. */
function sizedVariants(product: SimpleProduct) {
  const option = (node: SimpleProduct["variants"]["edges"][number]["node"], name: string) =>
    node.selectedOptions?.find((entry) => entry.name.toLowerCase() === name)?.value;
  return product.variants.edges.map(({ node }) => ({
    color: option(node, "color"),
    size: option(node, "size"),
    available: node.availableForSale,
  }));
}

/**
 * The sizes a garment is sold in, by color, as checkout checks them (resolveVariant in
 * app/lib/store-checkout.ts): its blank's sizes less any off sale in that color. Colors sold in
 * the same sizes share a line: "XS–2XL in Red, Blue and Navy; S–2XL in White". Null for a product
 * that takes no size.
 */
export function teamSizesLine(product: SimpleProduct): string | null {
  if (!isClothing(product.productType, product.tags)) return null;
  const sized = sizedVariants(product);
  const colors = colorsOf(product);
  if (colors.length === 0) return `Sizes ${sizeRange(sizesInColor(getClothingSizes(product), sized))}.`;

  const byRange = new Map<string, string[]>();
  for (const color of colors) {
    const sizes = sizesInColor(getClothingSizes(product), sized, color);
    if (sizes.length === 0) continue;
    const range = sizeRange(sizes);
    byRange.set(range, [...(byRange.get(range) ?? []), color]);
  }
  const parts = Array.from(byRange, ([range, names]) => `${range} in ${listNames(names)}`);
  return parts.length > 0 ? `Sizes ${parts.join("; ")}.` : null;
}

export type TeamItem = {
  product: SimpleProduct;
  joke: string;
  colors: string[];
  /** The color the card shows and links to: on sale in all the design's sizes, and no other card's. */
  color: string | undefined;
  sizes: string | null;
  /** A plain line on US-only shipping, from app/lib/us-only.ts, or null when every color reaches Canada too. */
  shippingNote: string | null;
};

/**
 * The color a card shows, so the cards back up "a color of their own" rather than all wear the
 * first one. In the order of the product's own color list, the first color that has a photo, is on
 * sale in every size the design is sold in, ships to Canada too, and no earlier card shows. Each
 * condition gives way, last first, when no color meets them all; undefined for a product with no
 * color photos, whose card then shows its first photo.
 */
export function teamCardColor(product: SimpleProduct, taken: ReadonlySet<string>): string | undefined {
  const photos = new Set(product.images.edges.map((edge) => edge.node.color).filter(Boolean));
  const sized = sizedVariants(product);
  const blank = getClothingSizes(product);
  const sizeCount = (color: string) => sizesInColor(blank, sized, color).length;
  const shown = colorsOf(product).filter((color) => photos.has(color) && sizeCount(color) > 0);
  const most = Math.max(0, ...shown.map(sizeCount));
  const rules: Array<(color: string) => boolean> = [
    (color) => !taken.has(color),
    (color) => !isUsOnly(product.handle, color),
    (color) => sizeCount(color) === most,
  ];
  for (let kept = rules.length; kept >= 0; kept--) {
    const pick = shown.find((color) => rules.slice(0, kept).every((rule) => rule(color)));
    if (pick) return pick;
  }
  return undefined;
}

/**
 * The picks as they stand in the catalog today: on sale, with a delivery time on record (none
 * from NO_DELIVERY_TIME), in the page's order, each card in a color of its own.
 */
export function teamItems(products: readonly SimpleProduct[] = getAllProducts()): TeamItem[] {
  const byHandle = new Map(products.map((product) => [product.handle, product]));
  const taken = new Set<string>();
  return TEAM_PICKS.filter((pick) => !NO_DELIVERY_TIME.has(pick.handle))
    .map((pick) => ({ pick, product: byHandle.get(pick.handle) }))
    .filter((entry): entry is { pick: TeamPick; product: SimpleProduct } => Boolean(entry.product))
    .map(({ pick, product }) => {
      const color = teamCardColor(product, taken);
      if (color) taken.add(color);
      return {
        product,
        joke: pick.joke,
        colors: colorsOf(product),
        color,
        sizes: teamSizesLine(product),
        shippingNote: giftGuideShippingNote(product),
      };
    });
}
