import type { PrintfulDesign } from "@/app/lib/catalog";
import { CLOTHING_SIZES } from "@/app/lib/sizes";
import type { GarmentKey } from "@/app/lib/size-charts";

/**
 * Where the deal is printed. It is the catalog's Day 2 Monkey hoodie (same-vibes-but-more): the same art and
 * photos, on the same blank, the Gildan 18500 (Printful product 146), with the same front file for every colour
 * (the print-files archive's record merch/legacy-same-vibes-but-more). Printful variant ids by deal colour and
 * size: Black and Navy as the catalog's other 18500 hoodies sell them; Heather Grey as Printful's Sport Grey,
 * the 18500's heather grey (read from Printful's public catalog on 14 December 2026, as for the Drip hoodie's
 * Gray). The 18500 has no XS, so the deal isn't sold in XS.
 */
export const MONTHLY_DEAL_PRINTFUL: { design: PrintfulDesign; variants: Readonly<Record<string, Readonly<Record<string, number>>>> } = {
  design: {
    placement: "front",
    files: {
      Black: "merch/legacy-same-vibes-but-more/same-vibes-but-more-print.png",
      Navy: "merch/legacy-same-vibes-but-more/same-vibes-but-more-print.png",
      "Heather Grey": "merch/legacy-same-vibes-but-more/same-vibes-but-more-print.png",
    },
  },
  variants: {
    Black: { S: 5530, M: 5531, L: 5532, XL: 5533, "2XL": 5534 },
    Navy: { S: 5594, M: 5595, L: 5596, XL: 5597, "2XL": 5598 },
    "Heather Grey": { S: 5610, M: 5611, L: 5612, XL: 5613, "2XL": 5614 },
  },
};

/** The deal's blank, for its size chart: the Gildan 18500 that MONTHLY_DEAL_PRINTFUL sends. */
const MONTHLY_DEAL_GARMENT: GarmentKey = "gildan18500";

/**
 * The current monthly deal. The page shows it and the checkout route prices it from
 * here, so the price a shopper pays never comes from the browser.
 */
export const MONTHLY_DEAL = {
  id: "monthly-deal-2025-01",
  month: "2025-01",
  title: "A-OK Day 2 Monkey Hoodie",
  description: "The A-OK ape redrawn as a simple round badge: cap, headphones, wide eyes and open mouth in red, black and cream. A new interface on the same weights, and he looks slightly shocked to be self-aware.",
  price: 50.0,
  originalPrice: 75.0,
  // Only photos of a colour the deal sells, all in photoColor. The catalog's Day 2 Monkey hoodie (same art and blank)
  // has one: Black, front. Its other photos, and the deal's own older ones, show Beige (Sand), which the deal doesn't
  // sell. No photo of Navy or Heather Grey exists yet; the page says "Shown in Black" when one of those is picked.
  images: ["/images/products/same-vibes-but-more-black-alone.webp"],
  photoColor: "Black",
  garment: MONTHLY_DEAL_GARMENT,
  // The sizes its blank is made in (MONTHLY_DEAL_PRINTFUL): S-2XL, as the Gildan 18500 has no XS.
  sizes: CLOTHING_SIZES.filter((size) => size !== "XS"),
  colors: ["Black", "Navy", "Heather Grey"],
  features: [
    "Cozy fleece interior",
    "Simplified A-OK mascot on front",
    "Classic hoodie fit",
    "Printed for your order on a Gildan 18500 hoodie",
    "Imported.",
  ],
};

/**
 * The deal's name in the US-only list (app/lib/us-only.ts) and on its cart lines. It isn't a
 * catalog product, so this is not a catalog handle and must never become one.
 */
export const MONTHLY_DEAL_HANDLE = "monthly-deal";

/** The cart's variant id for one size and color of the deal. */
export function monthlyDealVariantId(size: string, color: string): string {
  return `${MONTHLY_DEAL.id}-${size}-${color}`;
}

/** True when a cart line is the monthly deal rather than a catalog product. */
export function isMonthlyDealVariant(variantId: string): boolean {
  return variantId.startsWith(`${MONTHLY_DEAL.id}-`);
}

/**
 * The product a cart line is, for the cart's shipping note: the deal's own name for a deal
 * line (saved with or without a handle), otherwise the handle the line carries.
 */
export function cartLineHandle(line: { variantId?: string; handle?: string }): string | undefined {
  if (line.variantId && isMonthlyDealVariant(line.variantId)) return MONTHLY_DEAL_HANDLE;
  return line.handle;
}

/** The deal's name without the brand: "A-OK Day 2 Monkey Hoodie" -> "Day 2 Monkey Hoodie". */
export function monthlyDealName(title: string = MONTHLY_DEAL.title): string {
  return title
    .replace(/^A-OK\s+/i, "")
    .toLowerCase()
    .replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

function listColors(colors: readonly string[]): string {
  if (colors.length <= 1) return colors.join("");
  return `${colors.slice(0, -1).join(", ")} or ${colors[colors.length - 1]}`;
}

/**
 * The deal page's search title and description (app/monthly-deals/layout.tsx), built from the deal itself.
 * No price comparison: the page stays out of the sitemap (app/sitemap.ts), and its search text doesn't push a discount.
 */
export const MONTHLY_DEAL_TITLE = `The deal: ${monthlyDealName()} · A-OK`;
export const MONTHLY_DEAL_DESCRIPTION = `The A-OK ${monthlyDealName()}. In ${listColors(MONTHLY_DEAL.colors)}.`;
