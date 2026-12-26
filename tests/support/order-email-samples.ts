/*
 * Made-up paid orders as Stripe records them, and the order email each gets, for tests/order-email.test.ts.
 * No real person, address or order.
 */
import assert from "node:assert/strict";
import type Stripe from "stripe";
import { getProductByHandle } from "@/app/lib/catalog";
import { buyerOrderEmail } from "@/app/lib/order-email";
import { readOrderReceipt } from "@/app/lib/order-receipt";
import { summarizeOrder } from "@/app/lib/order-summary";
import { toOrder } from "@/app/lib/paid-orders";
import type { BuyerEmail } from "@/app/lib/printful-shipments";

export const DENVER = { name: "Maya Collins", address: { line1: "77 Garnet Ave", line2: null, city: "Denver", state: "CO", postal_code: "80205", country: "US" } };
export const TORONTO = { name: "Owen Reid", address: { line1: "12 Sample St", line2: "Unit 4", city: "Toronto", state: "ON", postal_code: "M5V 2T6", country: "CA" } };

/** A line as checkout writes it (app/lib/store-checkout.ts), for a product on sale. */
export function line(handle: string, color: string, size: string, quantity: number, amountTotal: number): Stripe.LineItem {
  const product = getProductByHandle(handle);
  const has = (name: string, value: string) => (option: { name: string; value: string }) => option.name.toLowerCase() === name && option.value === value;
  const variant = product?.variants.edges
    .map((edge) => edge.node)
    .find(({ selectedOptions = [] }) => selectedOptions.some(has("color", color)) && (!size || selectedOptions.some(has("size", size))));
  assert.ok(product && variant, `${handle} in ${color} ${size}`);
  return {
    id: `li_${handle}_${size}`,
    description: `${product.title} - ${[color, size].filter(Boolean).join(" / ")}`,
    quantity,
    amount_total: amountTotal,
    price: { product: { id: "prod_x", metadata: { size, color, variantId: variant.id, sku: variant.sku ?? "" } } },
  } as unknown as Stripe.LineItem;
}

/** A download's line. */
export function download(variantId: string): Stripe.LineItem {
  return {
    id: "li_download",
    description: "Download",
    quantity: 1,
    amount_total: 1000,
    price: { product: { id: "prod_y", metadata: { variantId } } },
  } as unknown as Stripe.LineItem;
}

/** A payment as Stripe records it with its charge: $39.99 and good, unless `charge` says otherwise. */
export function payment(charge: object = {}): Stripe.PaymentIntent {
  return {
    id: "pi_1",
    status: "succeeded",
    latest_charge: { amount: 3999, amount_refunded: 0, refunded: false, disputed: false, receipt_email: "x", ...charge },
  } as unknown as Stripe.PaymentIntent;
}

/** A paid order: bought by Priya, going to Maya in Denver, with the shop's shipping, unless `session` says otherwise. */
export function paidOrder(lines: Stripe.LineItem[], session: object = {}, options: { giftNote?: string } = {}) {
  const items = lines.reduce((sum, item) => sum + item.amount_total, 0);
  const shipping = items >= 5000 ? 0 : 999;
  return {
    lines,
    session: {
      id: "cs_test_a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5",
      status: "complete",
      payment_status: "paid",
      created: 1766361600,
      currency: "usd",
      livemode: true,
      metadata: { source: "a-ok-shop-catalog" },
      payment_intent: payment(),
      customer_details: { name: "Priya Shah", email: "priya@example.com" },
      collected_information: { shipping_details: DENVER },
      custom_fields: options.giftNote ? [{ key: "giftnote", type: "text", text: { value: options.giftNote } }] : [],
      amount_subtotal: items,
      amount_total: items + shipping,
      total_details: { amount_shipping: shipping, amount_tax: 0, amount_discount: 0 },
      ...session,
    } as unknown as Stripe.Checkout.Session,
  };
}

/** The order email this order gets, as the webhook makes it. */
export function orderEmailFor({ session, lines }: ReturnType<typeof paidOrder>, env: Record<string, string | undefined> = {}): BuyerEmail {
  const receipt = readOrderReceipt(summarizeOrder(session, lines));
  assert.ok(receipt);
  return buyerOrderEmail(toOrder(session, lines), receipt, env);
}
