import { CLOTHING_SIZES } from "@/app/lib/sizes";

/**
 * The current monthly deal. The page shows it and the checkout route prices it from
 * here, so the price a shopper pays never comes from the browser.
 */
export const MONTHLY_DEAL = {
  id: "monthly-deal-2025-01",
  month: "2025-01",
  title: "A-OK DAY 2 MONKEY HOODIE",
  description: "Simplified. Streamlined. Still A Little Scary. A hoodie designed to reflect the clean, evolving interfaces of modern LLMs with a focus on comfort and style. New look. Same depth. Fully backward compatible.",
  price: 50.0,
  originalPrice: 75.0,
  images: [
    "/images/monthly-deals/hoodie-lids-front-modeled.png",
    "/images/monthly-deals/pullover-hoodie.png",
    "/images/monthly-deals/hoodie-worn.jpg",
  ],
  sizes: [...CLOTHING_SIZES],
  colors: ["Black", "Navy", "Heather Grey"],
  features: [
    "Cozy fleece interior",
    "Simplified A-OK mascot on front",
    "Classic hoodie fit",
    "Designed for prompt engineers & digital therapists",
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

/** The deal's name in plain case: "A-OK DAY 2 MONKEY HOODIE" -> "Day 2 Monkey Hoodie". */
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

/** "$50", or "$12.50" when there are cents. */
function dollars(amount: number): string {
  return Number.isInteger(amount) ? `$${amount}` : `$${amount.toFixed(2)}`;
}

/** The deal page's search title and description (app/monthly-deals/layout.tsx), built from the deal itself. */
export const MONTHLY_DEAL_TITLE = `Monthly deal: ${monthlyDealName()} · A-OK`;
export const MONTHLY_DEAL_DESCRIPTION =
  `The A-OK ${monthlyDealName()} at ${dollars(MONTHLY_DEAL.price)}, down from ${dollars(MONTHLY_DEAL.originalPrice)}. ` +
  `In ${listColors(MONTHLY_DEAL.colors)}.`;
