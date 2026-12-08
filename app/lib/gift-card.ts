import type Stripe from "stripe";
import { findCatalogVariant, getProductByHandle, isSameId } from "@/app/lib/catalog";
import { MONTHLY_DEAL, isMonthlyDealVariant } from "@/app/lib/monthly-deal";
import { listAllLineItems } from "@/app/lib/paid-orders";
import { SITE_URL } from "@/app/lib/site";
import { giftCardPath, isOrderRef } from "@/app/lib/gift-card-link";

export { giftCardPath, isOrderRef };

/*
 * A printable "a gift is on its way" card for a paid order (app/gift/[ref]/page.tsx), for a
 * buyer whose present won't arrive by the day. Anyone holding the link can open the card, so
 * it is reached only by the order's Stripe id (a Checkout Session id, or a PaymentIntent id
 * for agent orders): long and random, never a counting number. And it shows only what the
 * person receiving the gift may see: each item's name, colour, picture and how many. Never a
 * price, size, total, or the buyer's name, email, phone or address. The card is built from the
 * shop's own catalog, field by field, so nothing else from the Stripe order can slip through.
 */

export type GiftCardItem = {
  name: string;
  color?: string;
  /** A site path or full address of the item's photo, in the ordered colour where the catalog has one. */
  image?: string;
  quantity: number;
};

export type GiftCard = { items: GiftCardItem[] };

/** The card's full address, for emails. */
export function giftCardUrl(ref: string): string {
  return `${SITE_URL}${giftCardPath(ref)}`;
}

/** What the buyer's order email says about the card, as plain text and HTML. Null for anything but an order id. */
export function giftCardEmailLine(ref: unknown): { text: string; html: string } | null {
  if (!isOrderRef(ref)) return null;
  const url = giftCardUrl(ref);
  return {
    text: `Giving it as a gift? Print a card to hand over while it's on its way. It shows what's coming, with no prices: ${url}`,
    html: `<div style="font-family: Arial, sans-serif; color: #111; line-height: 1.5;"><p>Giving it as a gift? <a href="${url}">Print a card</a> to hand over while it&#39;s on its way. It shows what&#39;s coming, with no prices.</p></div>`,
  };
}

type Line = { variantId: string; color?: string; handle?: string; quantity: number };

/** The photo for a colour, else the product's first photo. */
function pickImage(
  images: Array<{ node: { url: string; color?: string } }>,
  color: string | undefined
): string | undefined {
  const match = color ? images.find((edge) => edge.node.color === color) : undefined;
  return (match ?? images[0])?.node.url || undefined;
}

/** One card item from what the shop's own records say the line is. Null for a line the shop doesn't know. */
function toItem(line: Line): GiftCardItem | null {
  const quantity = Number.isInteger(line.quantity) && line.quantity > 0 ? line.quantity : 1;

  if (line.variantId && isMonthlyDealVariant(line.variantId)) {
    const color = MONTHLY_DEAL.colors.find((value) => value === line.color);
    return { name: MONTHLY_DEAL.title, color, image: MONTHLY_DEAL.images[0], quantity };
  }

  const found = line.variantId ? findCatalogVariant(line.variantId) : null;
  const product = found?.product ?? (line.handle ? getProductByHandle(line.handle, { includeArchived: true }) : null);
  if (!product) return null;

  const variant =
    found?.variant ?? product.variants.edges.find((edge) => isSameId(edge.node.id, line.variantId))?.node;
  // The catalog's own colour name, never free text from the order.
  const color = variant?.selectedOptions?.find((option) => option.name.toLowerCase() === "color")?.value;

  return { name: product.title, color, image: pickImage(product.images.edges, color), quantity };
}

/** Card items for the lines of a Checkout Session, from each line's catalog variant. */
export function giftCardItemsFromLineItems(lineItems: Stripe.LineItem[]): GiftCardItem[] {
  return lineItems
    .map((lineItem) => {
      const product = lineItem.price?.product;
      const metadata = product && typeof product !== "string" && !product.deleted ? product.metadata : {};
      return toItem({
        variantId: metadata.variantId ?? "",
        color: metadata.color || undefined,
        quantity: lineItem.quantity ?? 1,
      });
    })
    .filter((item): item is GiftCardItem => item !== null);
}

/** Card items for an agent order, from the items saved on its PaymentIntent. */
export function giftCardItemsFromAgentItems(rawItems: string | undefined): GiftCardItem[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawItems ?? "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed
    .map((entry) => {
      if (!entry || typeof entry !== "object") return null;
      const { handle, variantId, quantity } = entry as Record<string, unknown>;
      return toItem({
        variantId: typeof variantId === "string" ? variantId : "",
        handle: typeof handle === "string" ? handle : undefined,
        quantity: typeof quantity === "number" ? quantity : 1,
      });
    })
    .filter((item): item is GiftCardItem => item !== null);
}

type StripeReader = {
  checkout: {
    sessions: {
      retrieve: (id: string, params?: Stripe.Checkout.SessionRetrieveParams) => Promise<Stripe.Checkout.Session>;
      listLineItems: (
        id: string,
        params: Stripe.Checkout.SessionListLineItemsParams
      ) => Promise<{ data: Stripe.LineItem[]; has_more: boolean }>;
    };
  };
  paymentIntents: {
    retrieve: (id: string, params?: Stripe.PaymentIntentRetrieveParams) => Promise<Stripe.PaymentIntent>;
  };
};

/**
 * True when the money for an order went back: its payment was cancelled, or its charge was
 * refunded in full. Stripe leaves a refunded Checkout Session marked "paid", so the session alone
 * can't tell. A partly refunded order keeps its card, since some of it is still coming. When
 * Stripe didn't send the charge (it always does with the expand below), nothing is assumed.
 */
export function isRefundedOrCancelled(paymentIntent: Stripe.PaymentIntent | string | null | undefined): boolean {
  if (!paymentIntent || typeof paymentIntent === "string") return false;
  if (paymentIntent.status === "canceled") return true;
  const charge = paymentIntent.latest_charge;
  if (!charge || typeof charge === "string") return false;
  return charge.refunded === true || (charge.amount > 0 && charge.amount_refunded >= charge.amount);
}

/**
 * The card for an order reference, or null when there is no card to show: a malformed or unknown
 * reference, an order that isn't paid, one refunded in full or cancelled, or one with nothing the
 * shop recognises in it. All of these get the same "not found", so the page never tells which.
 * The payment and its charge come back in the same Stripe call, so the refund check costs nothing.
 */
export async function loadGiftCard(stripe: StripeReader, ref: unknown): Promise<GiftCard | null> {
  if (!isOrderRef(ref)) return null;
  try {
    let items: GiftCardItem[];
    if (ref.startsWith("cs_")) {
      const session = await stripe.checkout.sessions.retrieve(ref, { expand: ["payment_intent.latest_charge"] });
      if (session.status !== "complete" || session.payment_status !== "paid") return null;
      if (isRefundedOrCancelled(session.payment_intent)) return null;
      items = giftCardItemsFromLineItems(await listAllLineItems(stripe, ref));
    } else {
      const paymentIntent = await stripe.paymentIntents.retrieve(ref, { expand: ["latest_charge"] });
      // Only the shop's own agent orders are PaymentIntents without a Checkout Session.
      if (paymentIntent.status !== "succeeded" || paymentIntent.metadata?.source !== "mpp-agent") return null;
      if (isRefundedOrCancelled(paymentIntent)) return null;
      items = giftCardItemsFromAgentItems(paymentIntent.metadata?.items);
    }
    return items.length > 0 ? { items } : null;
  } catch (error) {
    // Stripe answers an unknown id with an error: the card simply isn't found.
    const code = (error as { code?: string; statusCode?: number })?.code;
    const status = (error as { statusCode?: number })?.statusCode;
    if (code === "resource_missing" || status === 404) return null;
    throw error;
  }
}
