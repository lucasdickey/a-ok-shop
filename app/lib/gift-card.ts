import type Stripe from "stripe";
import { findCatalogVariant, getProductByHandle, isSameId } from "@/app/lib/catalog";
import { MONTHLY_DEAL, isMonthlyDealVariant } from "@/app/lib/monthly-deal";
import { listAllLineItems } from "@/app/lib/paid-orders";
import { SITE_URL } from "@/app/lib/site";
import { giftCardPath, isOrderRef } from "@/app/lib/gift-card-link";
import { giftMessageFromSession } from "@/app/lib/gift-message";
import { agentItemsFromMetadata } from "@/app/lib/mpp-items-metadata";
import { shipsNothing } from "@/app/lib/shipping";
import type { PaymentProblem } from "@/app/lib/printful";

export { giftCardPath, isOrderRef };

/*
 * A printable "a gift is on its way" card for a paid order (app/gift/[ref]/page.tsx), for a
 * buyer whose present won't arrive by the day. Anyone holding the link can open the card, so
 * it is reached only by the order's Stripe id (a Checkout Session id, or a PaymentIntent id
 * for agent orders): long and random, never a counting number. And it shows only what the
 * person receiving the gift may see: each item's name, colour, picture and how many, and the
 * buyer's own gift note when they wrote one at checkout (app/lib/gift-message.ts). Never a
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

export type GiftCard = {
  items: GiftCardItem[];
  /** The buyer's gift note, cleaned to plain text; absent when they left it empty. */
  message?: string;
};

/** The card's full address, for emails. */
export function giftCardUrl(ref: string): string {
  return `${SITE_URL}${giftCardPath(ref)}`;
}

/** What the buyer's order email says about the card, as plain text and HTML. Null for anything but an order id. */
export function giftCardEmailLine(ref: unknown): { text: string; html: string } | null {
  if (!isOrderRef(ref)) return null;
  const url = giftCardUrl(ref);
  return {
    text: `Giving it as a gift? Print a gift note to hand over while it's on its way. It shows what's coming, with no prices: ${url}`,
    html: `<div style="font-family: Arial, sans-serif; color: #111; line-height: 1.5;"><p>Giving it as a gift? <a href="${url}">Print a gift note</a> to hand over while it&#39;s on its way. It shows what&#39;s coming, with no prices.</p></div>`,
  };
}

/** One line of a paid order, as the shop's own records name it: never a price, size or buyer detail. */
export type OrderLine = { variantId: string; color?: string; handle?: string; quantity: number };

type Line = OrderLine;

/** The photo for a colour, else the product's first photo. */
function pickImage(
  images: Array<{ node: { url: string; color?: string } }>,
  color: string | undefined
): string | undefined {
  const match = color ? images.find((edge) => edge.node.color === color) : undefined;
  return (match ?? images[0])?.node.url || undefined;
}

/** One card item from what the shop's own records say the line is. Null for a line the shop doesn't know, or a download. */
function toItem(line: Line): GiftCardItem | null {
  const quantity = Number.isInteger(line.quantity) && line.quantity > 0 ? line.quantity : 1;

  if (line.variantId && isMonthlyDealVariant(line.variantId)) {
    const color = MONTHLY_DEAL.colors.find((value) => value === line.color);
    return { name: MONTHLY_DEAL.title, color, image: MONTHLY_DEAL.images[0], quantity };
  }

  const found = line.variantId ? findCatalogVariant(line.variantId) : null;
  const product = found?.product ?? (line.handle ? getProductByHandle(line.handle, { includeArchived: true }) : null);
  if (!product) return null;
  // A download isn't on its way (the buyer has it once they pay), so the note, which lists what's coming, leaves it out.
  if (shipsNothing(product)) return null;

  const variant =
    found?.variant ?? product.variants.edges.find((edge) => isSameId(edge.node.id, line.variantId))?.node;
  // The catalog's own colour name, never free text from the order.
  const color = variant?.selectedOptions?.find((option) => option.name.toLowerCase() === "color")?.value;

  return { name: product.title, color, image: pickImage(product.images.edges, color), quantity };
}

const knownItems = (lines: Line[]) => lines.map(toItem).filter((item): item is GiftCardItem => item !== null);

/** The lines of a Checkout Session: each one's catalog variant and colour, from its Stripe product. */
function linesFromLineItems(lineItems: Stripe.LineItem[]): Line[] {
  return lineItems.map((lineItem) => {
    const product = lineItem.price?.product;
    const metadata = product && typeof product !== "string" && !product.deleted ? product.metadata : {};
    return {
      variantId: metadata.variantId ?? "",
      color: metadata.color || undefined,
      quantity: lineItem.quantity ?? 1,
    };
  });
}

/** The lines of an agent order, from the items saved on its PaymentIntent (app/lib/mpp-items-metadata.ts). */
function linesFromAgentItems(metadata: Stripe.Metadata | null | undefined): Line[] {
  return agentItemsFromMetadata(metadata)
    .map((entry): Line | null => {
      if (!entry || typeof entry !== "object") return null;
      const { handle, variantId, quantity } = entry as Record<string, unknown>;
      return {
        variantId: typeof variantId === "string" ? variantId : "",
        handle: typeof handle === "string" ? handle : undefined,
        quantity: typeof quantity === "number" ? quantity : 1,
      };
    })
    .filter((line): line is Line => line !== null);
}

/** Card items for the lines of a Checkout Session, from each line's catalog variant. */
export function giftCardItemsFromLineItems(lineItems: Stripe.LineItem[]): GiftCardItem[] {
  return knownItems(linesFromLineItems(lineItems));
}

/** Card items for an agent order, from the items saved on its PaymentIntent's metadata. */
export function giftCardItemsFromAgentItems(metadata: Stripe.Metadata | null | undefined): GiftCardItem[] {
  return knownItems(linesFromAgentItems(metadata));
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

/** What stands in the way of making a paid order, as far as its payment shows (read it with `latest_charge` expanded). */
export function problemOf(payment: Stripe.PaymentIntent | string | null): PaymentProblem | null {
  if (isRefundedOrCancelled(payment)) return { kind: "refunded" };
  const charge = payment && typeof payment !== "string" ? payment.latest_charge : null;
  if (!charge || typeof charge === "string") return null;
  if (charge.disputed) return { kind: "disputed" };
  if (charge.amount_refunded > 0) {
    return { kind: "part-refunded", refundedCents: charge.amount_refunded, paidCents: charge.amount };
  }
  return null;
}

/** Short, as the webhook that asks has 60 seconds for everything. */
const PAYMENT_READ: Stripe.RequestOptions = { timeout: 4_000, maxNetworkRetries: 1 };

/**
 * What stands in the way of making a paid order, as Stripe has it now: its payment was refunded, in full
 * or in part, or disputed. Null for a good payment, and for an order a code brought to $0, which has none.
 * Throws when Stripe can't be read or leaves the charge out: then nobody knows.
 */
export async function paymentProblem(
  stripe: { paymentIntents: Pick<Stripe["paymentIntents"], "retrieve"> },
  paymentIntentId: string | null
): Promise<PaymentProblem | null> {
  if (!paymentIntentId) return null;
  const payment = await stripe.paymentIntents.retrieve(paymentIntentId, { expand: ["latest_charge"] }, PAYMENT_READ);
  const problem = problemOf(payment);
  if (!problem && (!payment.latest_charge || typeof payment.latest_charge === "string")) {
    throw new Error(`Stripe gave no charge for ${paymentIntentId}`);
  }
  return problem;
}

/**
 * A paid order's lines and the country it ships to, or null for a malformed or unknown reference,
 * an order that isn't paid, or one refunded in full or cancelled. Shared by the gift card and the
 * thank-you pages' "goes with" picks (app/api/order-picks/route.ts), so both open for the same
 * orders. The country is a two-letter code, or null when Stripe has none. The payment and its
 * charge come back in the same Stripe call, so the refund check costs nothing.
 */
export async function loadPaidOrderLines(
  stripe: StripeReader,
  ref: unknown
): Promise<{ lines: OrderLine[]; country: string | null; giftMessage?: string } | null> {
  if (!isOrderRef(ref)) return null;
  try {
    if (ref.startsWith("cs_")) {
      const session = await stripe.checkout.sessions.retrieve(ref, { expand: ["payment_intent.latest_charge"] });
      // An order a code brought to $0 counts as paid: Stripe marks it "no payment required".
      if (session.status !== "complete" || !["paid", "no_payment_required"].includes(session.payment_status)) return null;
      if (isRefundedOrCancelled(session.payment_intent)) return null;
      const lines = linesFromLineItems(await listAllLineItems(stripe, ref));
      const giftMessage = giftMessageFromSession(session);
      return {
        lines,
        country: session.collected_information?.shipping_details?.address?.country || null,
        ...(giftMessage ? { giftMessage } : {}),
      };
    }
    const paymentIntent = await stripe.paymentIntents.retrieve(ref, { expand: ["latest_charge"] });
    // Only the shop's own agent orders are PaymentIntents without a Checkout Session.
    if (paymentIntent.status !== "succeeded" || paymentIntent.metadata?.source !== "mpp-agent") return null;
    if (isRefundedOrCancelled(paymentIntent)) return null;
    return { lines: linesFromAgentItems(paymentIntent.metadata), country: paymentIntent.shipping?.address?.country || null };
  } catch (error) {
    // Stripe answers an unknown id with an error: the order simply isn't found.
    const code = (error as { code?: string; statusCode?: number })?.code;
    const status = (error as { statusCode?: number })?.statusCode;
    if (code === "resource_missing" || status === 404) return null;
    throw error;
  }
}

/**
 * The card for an order reference, or null when there is no card to show: a malformed or unknown
 * reference, an order that isn't paid, one refunded in full or cancelled, or one with nothing the
 * shop recognises in it but downloads. All of these get the same "not found", so the page never tells which.
 */
export async function loadGiftCard(stripe: StripeReader, ref: unknown): Promise<GiftCard | null> {
  const order = await loadPaidOrderLines(stripe, ref);
  if (!order) return null;
  const items = knownItems(order.lines);
  if (items.length === 0) return null;
  return order.giftMessage ? { items, message: order.giftMessage } : { items };
}
