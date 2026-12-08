import type { CartItemInput, ServerPricedLine } from "@/app/lib/store-checkout";
import {
  MONTHLY_DEAL,
  MONTHLY_DEAL_HANDLE,
  isMonthlyDealVariant,
  monthlyDealVariantId,
} from "@/app/lib/monthly-deal";

/*
 * The monthly deal's lines for checkout, priced on the server from app/lib/monthly-deal.ts.
 * Used by app/api/monthly-deals/create-checkout-session. Each line says what it is, so
 * checkout applies the US-only list (app/lib/us-only.ts) to it like any catalog line.
 */

export function priceMonthlyDealLines(
  items: CartItemInput[]
): { catalogItems: CartItemInput[]; dealLines: ServerPricedLine[] } | { error: string } {
  const catalogItems = items.filter((item) => !isMonthlyDealVariant(item.variantId));
  const dealLines: ServerPricedLine[] = [];
  const unitAmountCents = Math.round(MONTHLY_DEAL.price * 100);

  for (const item of items) {
    if (!isMonthlyDealVariant(item.variantId)) continue;
    const { size, color } = item;
    if (
      !size ||
      !color ||
      !MONTHLY_DEAL.sizes.includes(size) ||
      !MONTHLY_DEAL.colors.includes(color) ||
      item.variantId !== monthlyDealVariantId(size, color)
    ) {
      return { error: `${MONTHLY_DEAL.title} isn't available in that size or color` };
    }
    const image = MONTHLY_DEAL.images[0];
    dealLines.push({
      unitAmountCents,
      quantity: item.quantity,
      shipping: { handle: MONTHLY_DEAL_HANDLE, color, title: MONTHLY_DEAL.title },
      lineItem: {
        price_data: {
          currency: "usd",
          product_data: {
            name: `${MONTHLY_DEAL.title} - ${color} / ${size}`,
            images: image.startsWith("http") ? [image] : [],
            metadata: { size, color, variantId: item.variantId, sku: "" },
          },
          unit_amount: unitAmountCents,
        },
        quantity: item.quantity,
      },
    });
  }

  return { catalogItems, dealLines };
}
