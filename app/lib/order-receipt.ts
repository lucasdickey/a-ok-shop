/*
 * What a paid order holds, for the shop's thank-you page (app/checkout/success/page.tsx) and the buyer's
 * order email (app/lib/order-email.ts): each item with its color, size, how many and price, then shipping
 * and the total. It reads the answer of the order lookup (app/lib/order-summary.ts), which carries nothing
 * about the buyer, and checks every field, so an odd answer shows no list rather than a wrong one. Also the
 * emails both thank-you pages promise.
 *
 * Kept free of catalog imports so the browser can read it.
 */

import { SET_PERCENT_OFF } from "@/app/lib/sets";

export type OrderReceiptLine = {
  name: string;
  /** "Red, size M", or "" for an item with neither. */
  detail: string;
  quantity: number;
  /** For all of this line's pieces, after any discount, in cents. */
  amountTotal: number;
};

/** The order's items and amounts, in cents of US dollars. */
export type OrderReceipt = {
  lines: OrderReceiptLine[];
  shipping: number;
  /** Whether that shipping is express, which has its own delivery time. */
  express: boolean;
  /** What a discount code took off; the lines' prices already count it. */
  discount: number;
  /** Whether some items were priced in pairs, for less each; the lines' prices already count it. */
  pairPrices: boolean;
  /** The tax in the total: Stripe counts each line's in its price, so it is no line of its own. */
  tax: number;
  total: number;
};

const isCents = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;

const isText = (value: unknown): value is string => typeof value === "string" && value.length > 0;

function readLine(value: unknown): OrderReceiptLine | null {
  const { name, color, size, quantity, amountTotal } = (value ?? {}) as Record<string, unknown>;
  if (!isText(name) || !isCents(quantity) || quantity < 1 || !isCents(amountTotal)) return null;
  const detail = [isText(color) ? color : "", isText(size) ? `size ${size}` : ""].filter(Boolean).join(", ");
  return { name, detail, quantity, amountTotal };
}

/** The receipt in a lookup answer's order, or null when any part of it is missing, odd or not in US dollars. */
export function readOrderReceipt(order: unknown): OrderReceipt | null {
  const { lines, currency, amountShipping, amountDiscount, amountTax, amountTotal, express, pairPrices } = (order ?? {}) as Record<string, unknown>;
  if (currency !== "usd" || !Array.isArray(lines) || lines.length === 0) return null;
  if (![amountShipping, amountDiscount, amountTax, amountTotal].every(isCents)) return null;
  const read = lines.map(readLine);
  if (!read.every((line): line is OrderReceiptLine => line !== null)) return null;
  return {
    lines: read,
    shipping: amountShipping as number,
    express: express === true,
    discount: amountDiscount as number,
    pairPrices: pairPrices === true,
    tax: amountTax as number,
    total: amountTotal as number,
  };
}

/** "$30.00" */
export function receiptMoney(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

/** The shipping line under the items: "Shipping" or "Express shipping", and its price or "Free". */
export function shippingRow(receipt: OrderReceipt): { label: string; amount: string } {
  return {
    label: receipt.express ? "Express shipping" : "Shipping",
    amount: receipt.shipping > 0 ? receiptMoney(receipt.shipping) : "Free",
  };
}

/** An item as one line of an email: "1 × A-OK Sovereign Tee, Red, size M: $30.00". */
export function receiptLineText(line: OrderReceiptLine): string {
  return `${line.quantity} × ${[line.name, line.detail].filter(Boolean).join(", ")}: ${receiptMoney(line.amountTotal)}`;
}

/** What stands beside the total. */
export const TOTAL_LABEL = "Total, in US dollars";

/**
 * What to know about the amounts: why two of one tee cost less than twice a third, a code's saving, and the
 * tax, each only when there is one.
 */
export function receiptNotes(receipt: OrderReceipt): string[] {
  return [
    ...(receipt.pairPrices
      ? [`Tees bought in pairs, or a tee with the cap, cost ${SET_PERCENT_OFF}% less each. That's already in the prices above.`]
      : []),
    ...(receipt.discount > 0 ? [`Your code saved you ${receiptMoney(receipt.discount)}, already taken off the prices above.`] : []),
    ...(receipt.tax > 0 ? [`The total includes ${receiptMoney(receipt.tax)} tax.`] : []),
  ];
}

/** The buyer's order email (app/lib/order-email.ts). */
export const ORDER_EMAIL_STEP = "We email you this order, with the address it's going to";

/**
 * The payment receipt, which Stripe sends under the account's public name. The shop asks Stripe for one, but
 * nobody has seen one arrive, so this explains it and promises none. An order a code brought to $0 has no
 * payment, so no receipt: give its total, and this gives null.
 */
export function receiptEmailStep(totalCents: number | null): string | null {
  if (totalCents === 0) return null;
  return "If you get a receipt from The APES ON KEYS Collective, that's us. Stripe, which takes our payments, sends it";
}

/** Where this device keeps the orders whose thank-you page it has opened. */
const OPENED_ORDERS_KEY = "a-ok-opened-orders";
const OPENED_ORDERS_KEPT = 20;

/**
 * True the first time this device opens an order's thank-you page, and remembers it. That is when the cart
 * is emptied: buyers come back to look up what they ordered, and that mustn't empty a cart filled since.
 * A browser that refuses to store data, or whose store is full, can't remember, so each opening counts as
 * the first: better an emptied cart than one that still holds what was just paid for.
 */
export function firstOpening(orderId: string, storage: () => Pick<Storage, "getItem" | "setItem"> | null): boolean {
  try {
    const opened = (storage()?.getItem(OPENED_ORDERS_KEY) ?? "").split(" ").filter(Boolean);
    if (opened.includes(orderId)) return false;
    storage()?.setItem(OPENED_ORDERS_KEY, [...opened, orderId].slice(-OPENED_ORDERS_KEPT).join(" "));
  } catch {
    // Not remembered.
  }
  return true;
}

/** The email each package gets when Printful ships it (app/lib/printful-shipments.ts). */
export const SHIPPED_EMAIL_STEP = "When it ships, we email you the tracking details";
