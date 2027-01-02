import type Stripe from "stripe";
import { CONFIRM_YOURSELF, isPrintFilePath, nothingWrongNow, PAYMENT_UNREAD_REASON, printfulExternalId, printfulOrderUrl, printfulThreadColors, type FulfilmentResult, type PaymentProblem } from "@/app/lib/printful";
import { findCatalogVariant, type PrintfulDesign } from "@/app/lib/catalog";
import { MONTHLY_DEAL, MONTHLY_DEAL_PRINTFUL, isMonthlyDealVariant } from "@/app/lib/monthly-deal";
import { parseSourceTag } from "@/app/lib/source-tag";
import { giftMessageFromSession } from "@/app/lib/gift-message";
import { EXPRESS_COUNTRY, EXPRESS_SPEED, SHIPPING_SPEED_KEY, phoneFromSession } from "@/app/lib/shipping";
import { addWorkingDays } from "@/app/lib/business-days";
import { PLACING_BUSINESS_DAYS, SLOWEST_BUSINESS_DAYS, shopToday } from "@/app/lib/christmas-delivery";
import { EXPRESS_BUSINESS_DAYS, expressLongestBusinessDays } from "@/app/lib/delivery-time";
import { downloadOwnerLines } from "@/app/lib/downloads";
import { hasKnownSize, sizedPrint } from "@/app/lib/tee-print";
import { archiveKeyOwnerLine, printFilePage, printFilesNeedKey, printFilesRepo, type ArchiveKeyCheck } from "@/app/lib/archive-file";

/*
 * A paid order as the Stripe webhook (app/api/stripe/webhook/route.ts) sees it, and the emails
 * the owner gets about it. Kept out of the route so it can be tested.
 */

export type OrderItem = {
  name: string;
  quantity: number;
  size: string;
  color: string;
  variantId: string;
  sku: string;
  amountTotal: number;
};

export type Order = {
  sessionId: string;
  paymentIntentId: string | null;
  source: string;
  /** The post or ad whose link brought the buyer (app/lib/source-tag.ts), or "" when none. */
  sourceTag?: string;
  createdAt: Date;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  shippingName: string;
  shippingAddress: Stripe.Address | null;
  items: OrderItem[];
  /** The buyer's gift note for the packing slip, cleaned (app/lib/gift-message.ts), or "" when none. */
  giftMessage?: string;
  /** The buyer paid for express shipping (app/lib/shipping.ts): Printful must ship it express. */
  express?: boolean;
  amountSubtotal: number;
  amountShipping: number;
  amountTax: number;
  amountTotal: number;
  livemode: boolean;
};

type LineItemLister = {
  checkout: {
    sessions: {
      listLineItems: (
        id: string,
        params: Stripe.Checkout.SessionListLineItemsParams
      ) => Promise<{ data: Stripe.LineItem[]; has_more: boolean }>;
    };
  };
};

/**
 * Every line of a Checkout Session. Expanding `line_items` on the session gives only the first
 * 10, so an order with more lines would lose the rest; this pages through all of them.
 */
export async function listAllLineItems(stripe: LineItemLister, sessionId: string): Promise<Stripe.LineItem[]> {
  const all: Stripe.LineItem[] = [];
  let startingAfter: string | undefined;
  for (;;) {
    const page = await stripe.checkout.sessions.listLineItems(sessionId, {
      limit: 100,
      expand: ["data.price.product"],
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    });
    all.push(...page.data);
    if (!page.has_more || page.data.length === 0) return all;
    startingAfter = page.data[page.data.length - 1].id;
  }
}

/**
 * Whether the buyer picked the express rate. The webhook expands the session's shipping rate, whose
 * metadata the checkout marks (app/lib/store-checkout.ts); its name is a fallback, should the
 * metadata ever be missing.
 */
export function pickedExpress(session: Pick<Stripe.Checkout.Session, "shipping_cost">): boolean {
  const rate = session.shipping_cost?.shipping_rate;
  if (!rate || typeof rate === "string") return false;
  return rate.metadata?.[SHIPPING_SPEED_KEY] === EXPRESS_SPEED || /^express\b/i.test(rate.display_name ?? "");
}

export function toOrder(session: Stripe.Checkout.Session, lineItems: Stripe.LineItem[]): Order {
  const shipping = session.collected_information?.shipping_details ?? null;
  const paymentIntent = session.payment_intent;

  const items: OrderItem[] = lineItems.map((lineItem) => {
    const product = lineItem.price?.product;
    const metadata =
      product && typeof product !== "string" && !product.deleted
        ? product.metadata
        : {};
    return {
      name: lineItem.description ?? "Item",
      quantity: lineItem.quantity ?? 1,
      size: metadata.size ?? "",
      color: metadata.color ?? "",
      variantId: metadata.variantId ?? "",
      sku: metadata.sku ?? "",
      amountTotal: lineItem.amount_total,
    };
  });

  return {
    sessionId: session.id,
    paymentIntentId:
      typeof paymentIntent === "string" ? paymentIntent : paymentIntent?.id ?? null,
    source: session.metadata?.source ?? "unknown",
    sourceTag: parseSourceTag(session.metadata?.source_tag) ?? "",
    createdAt: new Date(session.created * 1000),
    customerName: session.customer_details?.name ?? "",
    customerEmail: session.customer_details?.email ?? "",
    // Stripe's own phone field, on for express checkouts; else the older optional one (app/lib/shipping.ts).
    customerPhone: session.customer_details?.phone || phoneFromSession(session),
    shippingName: shipping?.name ?? "",
    shippingAddress: shipping?.address ?? null,
    items,
    giftMessage: giftMessageFromSession(session),
    express: pickedExpress(session),
    amountSubtotal: session.amount_subtotal ?? 0,
    amountShipping: session.total_details?.amount_shipping ?? 0,
    amountTax: session.total_details?.amount_tax ?? 0,
    amountTotal: session.amount_total ?? 0,
    livemode: session.livemode,
  };
}

export function formatAmount(cents?: number | null) {
  return `$${((cents || 0) / 100).toFixed(2)}`;
}

export function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatAddressLines(name: string, address: Stripe.Address | null): string[] {
  if (!address) return ["(no shipping address collected)"];
  return [
    name,
    address.line1,
    address.line2,
    [address.city, address.state, address.postal_code].filter(Boolean).join(", "),
    address.country,
  ].filter((line): line is string => Boolean(line));
}

function formatItemLine(item: OrderItem) {
  const details = [
    item.size && `Size: ${item.size}`,
    item.color && `Color: ${item.color}`,
    item.sku && `SKU: ${item.sku}`,
    item.variantId && `Variant: ${item.variantId}`,
  ].filter(Boolean);
  return `${item.quantity} × ${item.name}${details.length ? ` (${details.join(", ")})` : ""} — ${formatAmount(item.amountTotal)}`;
}

export function paymentDashboardUrl(order: Order) {
  if (!order.paymentIntentId) return "";
  const mode = order.livemode ? "" : "test/";
  return `https://dashboard.stripe.com/${mode}payments/${order.paymentIntentId}`;
}

export type OwnerEmail = { subject: string; text: string; html: string };

type Env = Record<string, string | undefined>;

/** Where the owner's order emails go: ORDER_NOTIFICATION_EMAIL, one address or several split by commas. */
export function ownerEmailRecipients(env: Env = process.env): string[] {
  return (env.ORDER_NOTIFICATION_EMAIL ?? "")
    .split(",")
    .map((address) => address.trim())
    .filter(Boolean);
}

/**
 * The settings the owner's order emails still need (sendOwnerEmail in app/api/stripe/webhook/route.ts),
 * by name only, never a value: none when they can be sent.
 */
export function missingOwnerEmailSettings(env: Env = process.env): string[] {
  const missing: string[] = [];
  if (!env.RESEND_API_KEY?.trim()) missing.push("RESEND_API_KEY");
  if (ownerEmailRecipients(env).length === 0) missing.push("ORDER_NOTIFICATION_EMAIL");
  return missing;
}

/**
 * One plain line for the build log: whether the owner's order emails are set up, and if not, which
 * settings are missing (names only). Without them, a paid order's webhook run fails before it can tell
 * the owner, so Stripe retries it for up to three days; Printful gets the order either way.
 */
export function ownerEmailLine(env: Env = process.env): string {
  const missing = missingOwnerEmailSettings(env);
  if (missing.length === 0) {
    return "Owner order emails (RESEND_API_KEY, ORDER_NOTIFICATION_EMAIL): set, so each paid order emails the owner what happened with Printful.";
  }
  return (
    `Owner order emails: off, missing ${missing.join(" and ")}. Until that's fixed, the owner hears of no paid order: ` +
    "each webhook run fails, Stripe retries it for up to 3 days, and only Stripe's own emails can tell anyone."
  );
}

const CONFIRMED_STATUSES = new Set(["pending", "inprocess", "partial", "fulfilled"]);

function formatTime(date: Date) {
  return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/** Comes before any words that ask to place an order Printful may have already, so that those aren't followed first. */
const firstSearch = (externalId: string) => `First search Printful for reference ${externalId}, in case an earlier attempt got through.`;

/**
 * What happened with Printful, in a short subject phrase and the lines of the email's Printful section.
 * `mayLackPictures`: the email warns of that (printfulPart), so nothing here may read as if all were well.
 * `unsized`: it has a print whose size isn't worked out (unsizedPrints), so nothing here asks to confirm it.
 */
export function describeFulfilment(
  result: FulfilmentResult,
  retryUntil: Date,
  now: Date = new Date(),
  { mayLackPictures = false, unsized = false }: { mayLackPictures?: boolean; unsized?: boolean } = {}
): { headline: string; lines: string[] } {
  switch (result.status) {
    case "sent": {
      const ref = `Printful order #${result.printfulId} (reference ${result.externalId})`;
      const earlier = `${result.alreadyThere ? " It was made by an earlier attempt." : ""}${
        result.shippingMethod ? ` It ships by Printful's ${result.shippingMethod}.` : ""
      }`;
      if (result.printfulStatus === "draft" && result.check?.kind === "later") {
        return {
          headline: `Printful draft #${result.printfulId}, the shop looks again`,
          lines: [
            `${ref} is waiting as a draft. As far as the shop knows, it isn't confirmed yet: ${result.check.why}.${earlier}`,
            "There's nothing to do now. The shop looks again once a day, at about 14:00 UTC, and confirms it if everything is right. If it can't, that day's email says why.",
            unsized
              ? "If you hear nothing and it's still a draft in two days, don't confirm it yourself yet: the size of a print marked below isn't worked out."
              : "If you hear nothing and it's still a draft in two days, look it over, with its pictures and its payment in Stripe, and confirm it yourself.",
          ],
        };
      }
      if (result.printfulStatus === "draft" && result.check?.kind === "owner") {
        const headline = `Printful draft #${result.printfulId} needs a look`;
        if (result.check.reasons.length === 0) {
          return { headline, lines: [`${ref} is waiting as a draft.${earlier}`, `${nothingWrongNow(result.check.why)}${unsized ? "." : CONFIRM_YOURSELF}`, `Printful doesn't charge for it or make it until ${unsized ? "it's confirmed" : "you do"}.`] };
        }
        return {
          headline,
          lines: [
            `${ref} is waiting as a draft. The shop looked it over and didn't confirm it, because:${earlier}`,
            ...result.check.reasons.map((reason) => `- ${reason}`),
            SETTLE_FIRST,
          ],
        };
      }
      if (result.printfulStatus === "draft") {
        return {
          headline: `Printful draft #${result.printfulId}${unsized ? "" : mayLackPictures ? ": look for its pictures" : " to confirm"}`,
          lines: [
            `${ref} is waiting as a draft, with the colour and size filled in.${earlier}`,
            ...(unsized
              ? []
              : [
                  "See that each item shows its picture. If one doesn't, put in its file and set its size, both as below. Then confirm the order in Printful to have it made and shipped. Printful doesn't charge for a draft or make it until then.",
                ]),
          ],
        };
      }
      if (CONFIRMED_STATUSES.has(result.printfulStatus)) {
        return {
          headline: `sent to Printful #${result.printfulId}`,
          lines: [
            `${ref} is confirmed (status: ${result.printfulStatus}).${mayLackPictures ? "" : " Nothing to do."}${earlier}`,
            ...(result.check?.kind === "confirmed"
              ? [
                  `The shop compared its items, print files, address and shipping with what was paid for before confirming it. Printful's cost: ${formatAmount(result.check.costCents)}, of the ${formatAmount(result.check.paidCents)} the buyer paid before sales tax.`,
                ]
              : []),
          ],
        };
      }
      if (result.printfulStatus === "canceled") {
        return {
          headline: `Printful #${result.printfulId} is canceled`,
          lines: [`${ref} is canceled, so nothing is being made for it.${earlier}`, CANCELED_LOOK_FIRST, CANCELED_CHOICE],
        };
      }
      return {
        headline: `Printful #${result.printfulId} needs a look`,
        lines: [
          `${ref} has the status "${result.printfulStatus}". Open it in Printful ${unsized ? "to see what it asks, but don't confirm it again yet" : "and do what it asks"}.${earlier}`,
          ...(result.check?.kind === "confirmed" && result.check.refusal ? [`When the shop tried to confirm it: ${result.check.refusal}`] : []),
        ],
      };
    }
    case "failed": {
      const unread = result.reason === PAYMENT_UNREAD_REASON;
      const why = unread ? `It hasn't been sent to Printful. ${result.reason}.` : `Sending it to Printful failed: ${result.reason}`;
      if (result.retry && now < retryUntil) {
        return {
          headline: `${unread ? "Stripe didn't answer" : "Printful failed"}, retrying`,
          lines: [
            why,
            "Don't place it by hand yet, however late it gets: wait for an email that says to. The shop may still send it, and then there would be two.",
            `The shop tries again automatically until ${formatTime(retryUntil)}, and may once more after that. When it goes through, you'll get an email, and it shows up in Printful with reference ${result.externalId}. If it doesn't, an email telling you what to do should come by the next business morning.`,
          ],
        };
      }
      return {
        headline: `place it by hand (${unread ? "Stripe didn't answer" : "Printful failed"})`,
        lines: [
          why,
          unread
            ? `${firstSearch(result.externalId)} Whether it's there or not, check the payment in Stripe before you do anything else. If it isn't there, and the payment wasn't refunded, place it with Printful by hand.`
            : `${firstSearch(result.externalId)} If it isn't there, place it with Printful by hand.`,
        ],
      };
    }
    case "by-hand": {
      // A reference marks an order handed off before: the daily reminder may have asked for it already.
      const again = result.externalId ? ", unless you already have" : "";
      return {
        headline: `place it by hand${again}`,
        lines: [
          ...(result.externalId ? [firstSearch(result.externalId)] : []),
          `${result.externalId ? "If it isn't there, place" : "Place"} it with Printful by hand${again}. It wasn't sent automatically because:`,
          ...result.reasons.map((reason) => `- ${reason}`),
        ],
      };
    }
    case "off": {
      const checkIt = result.reason.includes(PAYMENT_UNREAD_REASON) ? "check the payment in Stripe, and if it wasn't refunded, check the draft" : "check it";
      const draft = unsized ? "" : ` If it's a draft there, and you haven't placed it by hand already, ${checkIt} against this email, see that each item shows its picture, then confirm it instead.`;
      return {
        headline: "place it by hand",
        lines: [
          ...(result.externalId ? [`${firstSearch(result.externalId)}${draft}`] : []),
          `${result.externalId ? "If it isn't there, place" : "Place"} it with Printful by hand. Automatic Printful orders are off: ${result.reason}.`,
        ],
      };
    }
    case "held":
      return describeHeld(result);
    case "nothing-to-ship":
      return { headline: "nothing to ship", lines: ["Nothing in this order ships."] };
  }
}

/**
 * For an order canceled at Printful whose buyer hasn't had all their money back, here and in the daily reminder. The
 * owner may have placed it again by hand, which the shop can't see, so the look comes before anything else.
 */
export const CANCELED_LOOK_FIRST =
  "First look in Printful for another order to the same person with any of these items, even in another size or color, among the confirmed and shipped ones too: the shop can't see one you placed by hand. If one was made for this payment and isn't canceled, don't place another. Confirmed or shipped, there's nothing more to place. Otherwise go on with that one, by all that this email says.";
export const CANCELED_CHOICE =
  "If you find no other order for it, open the canceled one to see why it was canceled. Then either place it again by hand, as a new order, or give the buyer a full refund in Stripe.";

/** An order whose payment was refunded or disputed: what the shop did, and what is left for the owner. */
function describeHeld({ problem, externalId, printful }: Extract<FulfilmentResult, { status: "held" }>): { headline: string; lines: string[] } {
  if (typeof printful === "object") {
    const { id, status } = printful;
    const has = `Printful already has it as order #${id} (reference ${externalId}, status: ${status}).`;
    const canceled = status === "canceled";
    const cancelIt = "cancel it there if Printful still lets you: a confirmed order is made and charged.";
    const isDraft = status === "draft";
    switch (problem.kind) {
      case "refunded":
        return {
          headline: `refunded, but Printful has #${id}`,
          lines: [
            "This payment was refunded in full.",
            `${has} ${canceled ? "It's canceled there, so there's nothing to do." : isDraft ? "Delete that draft, so that nobody confirms it." : `Unless it was already made, ${cancelIt}`}`,
          ],
        };
      case "disputed":
        return {
          headline: `disputed, check Printful #${id}`,
          lines: [
            DISPUTED_LINE,
            `${has} ${canceled ? "It's canceled there, so nothing is being made." : isDraft ? "It isn't made until you confirm it there. If you don't want it made, delete that draft." : `If you don't want it made, ${cancelIt}`}`,
          ],
        };
      case "part-refunded":
        return {
          headline: `part refunded, check Printful #${id}`,
          lines: [
            partRefundedLine(problem),
            ...(canceled
              ? [`${has} It's canceled there, so nothing is being made.`, CANCELED_LOOK_FIRST, CANCELED_CHOICE]
              : [`${has} It holds every item: if one was cancelled, change the order there before it's made.${isDraft ? " It isn't made until you confirm it there." : ""}`]),
          ],
        };
    }
  }

  // "unknown": the shop didn't look in Printful, or couldn't. The owner may have been told to place the order before, too.
  const unsure = printful === "unknown";
  if (problem.kind === "refunded") {
    return {
      headline: unsure ? "refunded, check Printful" : "refunded, not sent to Printful",
      lines: unsure
        ? [
            "This payment was refunded in full, so nothing needs making, and the shop won't send the order to Printful.",
            `Search Printful for reference ${externalId}, in case an earlier attempt got through, and cancel it there. The same goes if you've already placed it by hand.`,
          ]
        : ["This payment was refunded in full. The shop didn't send the order to Printful, and won't.", "There's nothing to do."],
    };
  }
  const placeIt = `place it with Printful by hand${unsure ? ", unless you already have" : ""}.`;
  const wontSend = "The shop won't send it to Printful.";
  return problem.kind === "disputed"
    ? { headline: "payment disputed, your call", lines: [DISPUTED_LINE, wontSend, `${unsure ? `${firstSearch(externalId)} If it isn't there, and you` : "If you"} still want it made, ${placeIt}`] }
    : { headline: "part refunded, your call", lines: [partRefundedLine(problem), wontSend, `${unsure ? `${firstSearch(externalId)} If it isn't there, leave` : "Leave"} out anything that was cancelled, and ${placeIt}`] };
}

const DISPUTED_LINE = "The buyer has disputed this payment with their bank: see the payment in Stripe.";

function partRefundedLine({ refundedCents, paidCents }: Extract<PaymentProblem, { kind: "part-refunded" }>): string {
  return `${formatAmount(refundedCents)} of the ${formatAmount(paidCents)} paid was refunded, and the shop can't tell what for.`;
}

/**
 * Whether the owner's alert for this result tells them to place the order by hand (describeFulfilment's
 * "place it by hand" cases): Printful off, a line it can't take, a failure the shop stops retrying, or a
 * payment refunded in part or disputed before Printful had the order.
 */
export function tellsOwnerToPlaceByHand(result: FulfilmentResult, retryUntil: Date, now: Date): boolean {
  if (result.status === "off" || result.status === "by-hand") return true;
  if (result.status === "failed") return !(result.retry && now < retryUntil);
  if (result.status === "held") return result.problem.kind !== "refunded" && typeof result.printful !== "object";
  return false;
}

/**
 * The buyer's gift note, set apart so it can be copied whole into Printful's packing slip note when
 * the order is placed by hand. The same words go on the slip of an automatic Printful order.
 */
function giftNoteLines(message: string): string[] {
  return [
    "The buyer wrote a gift note for the packing slip. When placing it by hand, paste it into Printful's packing slip message:",
    message,
  ];
}

function giftNoteHtml(message: string): string {
  const [intro] = giftNoteLines(message);
  return `<h2 style="font-size: 16px;">Gift note</h2>
      <p>${escapeHtml(intro)}</p>
      <blockquote style="margin: 0 0 1em; padding: 8px 12px; border-left: 3px solid #111; background: #f4f4f4; white-space: pre-wrap;">${escapeHtml(message)}</blockquote>`;
}

/** An email about one order: a heading, what to do, then everything needed to place it. */
/**
 * What heads an express order's email, above everything else, so a hand-placed order is placed express.
 *
 * It also gives the day the buyer was told the order arrives by (checkout's express estimate, counted
 * from the day they paid, public holidays left out as the shipping page says) and the day to place it
 * for Printful's express to make that. An order goes to the owner by hand when Printful offers it no
 * Express rate (app/lib/printful.ts, sendToPrintful), and placed at standard speed it could arrive after
 * that day, so the email says so plainly.
 *
 * `toDo` is what the rest of the email asks for, so that the box never asks to place an order Printful has.
 * Null when that is nothing yet, or is left open: then the box only says what the buyer paid for and was told.
 */
export function expressLines(order: Order, toDo: OwnerToDo | null = PLACE_IT): string[] {
  if (!order.express) return [];
  const isByHand = toDo?.act === OWNER_ACTS["by-hand"];
  const beforeThat = isByHand ? "before placing it" : "before confirming it";
  // Express checkouts take US addresses only since 11 December 2026; one opened before then could take
  // a Canadian address, and express is priced for the US.
  const country = order.shippingAddress?.country?.toUpperCase() || "";
  const paidDay = shopToday(order.createdAt);
  const placeBy = dayWords(addWorkingDays(paidDay, PLACING_BUSINESS_DAYS));
  const arriveBy = dayWords(addWorkingDays(paidDay, expressLongestBusinessDays(PLACING_BUSINESS_DAYS)));
  return [
    `EXPRESS SHIPPING: the buyer paid ${formatAmount(order.amountShipping)} for Express.${toDo ? ` ${isByHand ? "Ship it" : "See that it ships"} with Printful's Express method, not standard.` : ""}`,
    ...(country && country !== EXPRESS_COUNTRY
      ? [
          `NOT A US ADDRESS: this express order goes to ${country}, but express is priced for US addresses.${toDo ? ` Check Printful's express price there ${beforeThat}.` : ""}`,
        ]
      : []),
    ...(order.customerPhone ? [] : ["The buyer gave no phone number, which Printful's Express needs."]),
    `ARRIVE BY ${arriveBy}: checkout told the buyer to allow up to ${expressLongestBusinessDays(PLACING_BUSINESS_DAYS)} business days.${toDo ? ` ${expressAct(order, toDo)} by ${placeBy}, as Printful's Express takes up to ${EXPRESS_BUSINESS_DAYS.slowest} business days from then.` : ""}`,
    ...(toDo
      ? [
          `IF PRINTFUL OFFERS NO EXPRESS for this order, standard takes up to ${SLOWEST_BUSINESS_DAYS.US} business days and would arrive after ${arriveBy}. Pick Printful's fastest rate that still arrives by then. If none does, the buyer paid for a time Printful can't meet: decide what to tell them ${beforeThat}.`,
        ]
      : []),
  ];
}

/** How the box's sentence with the day starts. Where Printful may have the order already, it says to look first. */
function expressAct(order: Order, { act, settleFirst, mayBeThere }: OwnerToDo): string {
  if (mayBeThere) {
    return `${settleFirst ? "Settle what's below and search" : "Search"} Printful for reference ${printfulExternalId(order)} first. If it isn't there, and you haven't placed it by hand already, place it with Printful`;
  }
  if (settleFirst) return `Settle what's below and ${act}`;
  return act === OWNER_ACTS["by-hand"] ? "Place it with Printful" : `${act[0].toUpperCase()}${act.slice(1)}`;
}

/** "Monday, December 22" for a calendar day written YYYY-MM-DD. */
export function dayWords(day: string): string {
  return new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }).format(
    new Date(`${day}T12:00:00Z`)
  );
}

/** What the owner does about an order that waits for them: by Printful's status for it, or when it isn't there. */
export const OWNER_ACTS = { draft: "confirm it", failed: "fix it", onhold: "sort it out", "by-hand": "place it" } as const;

/**
 * What the owner has to do for an order to be made (ownerAct). `settleFirst`: the email has something to settle
 * before that. `mayBeThere`: an order to place by hand, but the shop can't tell whether an earlier attempt, or the
 * owner, has placed it, so the email says to search Printful first.
 */
type OwnerToDo = { act: string; settleFirst: boolean; mayBeThere: boolean };

const PLACE_IT: OwnerToDo = { act: OWNER_ACTS["by-hand"], settleFirst: false, mayBeThere: false };

/** Of an order's days, worked out by daysOf in app/lib/waiting-orders.ts, those that lastDayLine names. */
export type LastDay = { today: string; actBy: string; promisedBy: string };

/** The last day for the owner to do `act`, such as "confirm it", in the order emails and the daily reminder alike. */
export function lastDayLine(act: string, { today, actBy, promisedBy }: LastDay): string {
  if (today > actBy) return `LATE: the last day to ${act} in time was ${dayWords(actBy)}. The buyer was told to expect it by ${dayWords(promisedBy)}.`;
  const day = today === actBy ? `today, ${dayWords(actBy)}` : dayWords(actBy);
  return `Last day to ${act}: ${day}. Then it should still arrive by ${dayWords(promisedBy)}, in the time the buyer was given.`;
}

/* ------------------------------------------------------------------ print files */

/** The archive's list of products on the shop, each with its folder of print files. */
function printFilesList(env?: Record<string, string | undefined>): string {
  return `https://github.com/${printFilesRepo(env)}/blob/main/README.md#on-the-shop`;
}

/** One print area of an item, and the file that goes there, or why there is none. */
export type PrintFileLine = {
  /** "Front print", "Back print", "Front embroidery", "Thread colours", or "Print file" when the shop has none. */
  area: string;
  /** The file's path in the archive, when the shop has one on record. */
  path?: string;
  /** What to know besides, or in place of, a path. */
  note?: string;
  /** How to set its size by hand, in words, for a print that has its own (app/lib/tee-print.ts). */
  byHand?: string;
  /**
   * How large to print it by hand, when the line doesn't say: by the steps in the email (PICTURE_SIZE), or
   * "unknown" when it isn't on record. Then the email says not to confirm the order (unsizedPrints).
   */
  size?: "steps" | "unknown";
};

/** Every print area of one order line, for placing it with Printful by hand. */
export type ItemPrintFiles = {
  /** "1 × A-OK Drift Hoodie · Navy · L" */
  heading: string;
  lines: PrintFileLine[];
};

type VariantFinder = typeof findCatalogVariant;

const AREA_NAMES: Record<PrintfulDesign["placement"], string> = {
  front: "Front print",
  "embroidery_front": "Front embroidery",
  "all-over": "All-over print",
};

/** Printful's position units: 150 to the inch (app/lib/catalog.ts, PrintfulLibraryFile). */
function inches(units: number): string {
  return `${Math.round((units / 150) * 100) / 100} in`;
}

function noFileNote(what: string): string {
  return `${what}. Don't use an old copy from your computer or Printful's file library: look for this product in the print-files archive's list (${printFilesList()}), and if it isn't there, make it from your own original art.`;
}

/** One area's file for this colour, from the catalog's colour → path record, and its size if the shop knows it (app/lib/tee-print.ts). */
function fileLine(placement: PrintfulDesign["placement"] | "back", files: Record<string, string>, color: string, isHoodie: boolean): PrintFileLine {
  const area = placement === "back" ? "Back print" : AREA_NAMES[placement] ?? "Print";
  const path = files[color];
  if (!path) return { area, note: noFileNote(`No print file on record for ${color || "this colour"}`), size: "unknown" };
  if (!isPrintFilePath(path)) {
    return { area, path, note: "This path isn't in the archive's merch folder: check it before using it.", size: "unknown" };
  }
  // For a tee's front, the 12 x 16 inch copy its automatic order sends.
  const print = sizedPrint(placement, path);
  if (print?.byHand) return { area, path: print.path, byHand: print.byHand };
  return { area, path: print?.path ?? path, size: hasKnownSize(placement, path, isHoodie) ? "steps" : "unknown" };
}

/**
 * Which print file goes where on one order line, from the shop's catalog: the same record the automatic
 * Printful order is built from (app/lib/printful.ts, mapLine), so a hand order gets what Printful would.
 */
export function itemPrintFiles(item: OrderItem, find: VariantFinder = findCatalogVariant): ItemPrintFiles {
  if (isMonthlyDealVariant(item.variantId)) {
    // The deal's own Printful record (app/lib/monthly-deal.ts): one front file, as its automatic order sends.
    const heading = [`${item.quantity} × ${MONTHLY_DEAL.title}`, item.color, item.size].filter(Boolean).join(" · ");
    const design = MONTHLY_DEAL_PRINTFUL.design;
    return { heading, lines: [fileLine(design.placement, design.files, item.color, true)] };
  }
  const found = isMonthlyDealVariant(item.variantId) ? null : find(item.variantId);
  const variantColor = found?.variant.selectedOptions.find((o) => o.name.toLowerCase() === "color")?.value;
  const color = variantColor ?? item.color;
  const heading = [`${item.quantity} × ${found?.product.title ?? item.name}`, color, item.size].filter(Boolean).join(" · ");

  if (!found) {
    const what = isMonthlyDealVariant(item.variantId) ? "The monthly deal isn't a catalog product" : "This item isn't in the shop's catalog";
    return { heading, lines: [{ area: "Print file", note: noFileNote(`${what}, so the shop has no print file on record for it`), size: "unknown" }] };
  }
  const { product } = found;
  const lines: PrintFileLine[] = [];
  if (item.color && variantColor && item.color !== variantColor) {
    lines.push({ area: "Colour", note: `The order says ${item.color}, but its catalog variant is ${variantColor}: check which the buyer picked.` });
  }

  if ((product.tags ?? []).some((tag) => tag.toLowerCase() === "digital")) {
    return { heading, lines: [...lines, { area: "Print file", note: "None: nothing to print for this item." }] };
  }

  const design = product.printful;
  if (!design) {
    return { heading, lines: [...lines, { area: "Print file", note: noFileNote("The shop has no checked print file on record for this product"), size: "unknown" }] };
  }
  const area = AREA_NAMES[design.placement] ?? "Print";
  const isHoodie = product.productType === "Hoodies";

  if (design.template) {
    lines.push({ area, note: `Saved in Printful as product template ${design.template}: place it from that template.` });
  } else if (design.libraryFile) {
    const { id, position: p } = design.libraryFile;
    lines.push({
      area,
      note: `File ${id} in your Printful file library, the only copy of this art on record. ${inches(p.width)} × ${inches(p.height)}, ${inches(p.top)} below the top of the ${inches(p.area_width)} × ${inches(p.area_height)} print area and ${inches(p.left)} from its left edge.`,
    });
  } else {
    lines.push(fileLine(design.placement, design.files, color, isHoodie));
  }

  if (design.placement === "embroidery_front") {
    const threads = printfulThreadColors(design.threadColors);
    lines.push(
      threads
        ? { area: "Thread colours", note: `${threads.join(", ")} (Printful's standard threads, by the codes its order form uses), flat embroidery.` }
        : { area: "Thread colours", note: "None from Printful's standard list on record: check the design before placing it." }
    );
  }
  if (design.backFiles) lines.push(fileLine("back", design.backFiles, color, isHoodie));
  return { heading, lines };
}

/**
 * The prints of an order whose size isn't on record, each in words: "1 × A-OK Caps Lock Tee · Blue · M (all-over print)".
 * The shop sends their files without a size too, so how large Printful prints them isn't known either. While an
 * order has one, no email asks the owner to confirm it.
 */
export function unsizedPrints(order: Pick<Order, "items">): string[] {
  return order.items.map((item) => itemPrintFiles(item)).flatMap(({ heading, lines }) => {
    const areas = lines.filter((line) => line.size === "unknown").map((line) => line.area.toLowerCase());
    return areas.length > 0 ? [`${heading} (${areas.join(" and ")})`] : [];
  });
}

/**
 * What the owner has to do about an order's embroidery, or null when it has none. The shop knows its size, but
 * never confirms it by itself (app/lib/draft-check.ts). `isBelow`: the size stands with its file, further down.
 */
export function embroideryLine(order: Pick<Order, "items">, isBelow: boolean): string | null {
  const items = order.items.map((item) => itemPrintFiles(item));
  const sizes = items.flatMap(({ lines }) => lines.flatMap(({ area, byHand }) => (area === AREA_NAMES.embroidery_front && byHand ? [byHand] : [])));
  if (sizes.length === 0) return null;
  const names = items.filter(({ lines }) => lines.some(({ area }) => area === AREA_NAMES.embroidery_front)).map(({ heading }) => heading);
  return `LOOK AT THE EMBROIDERY BEFORE YOU HAVE THIS MADE: ${names.join("; ")}. The shop can't judge stitching, so it never confirms this order: that is yours to do. First see in Printful that the embroidery has its right size and place, and set it if not${
    isBelow ? ", as its line below says." : `. ${Array.from(new Set(sizes)).join(" ")}`
  }`;
}

/** Whether Printful canceled it and the email leaves the owner the choice of CANCELED_CHOICE. */
function mayNeedPlacingAgain(result: FulfilmentResult): boolean {
  if (result.status === "sent") return result.printfulStatus === "canceled";
  return result.status === "held" && result.problem.kind === "part-refunded" && typeof result.printful === "object" && result.printful.status === "canceled";
}

/** How much the owner's email says about print files: all of it to place by hand, a reminder on a Printful order, or nothing. */
export type PrintFilesDetail = "full" | "short" | "none";

export function printFilesDetail(result: FulfilmentResult, retryUntil: Date, now: Date): PrintFilesDetail {
  if (tellsOwnerToPlaceByHand(result, retryUntil, now) || mayNeedPlacingAgain(result)) return "full";
  // A draft the shop looked at and didn't confirm: its files may be what is wrong.
  if (result.status === "sent" && result.check && result.check.kind !== "confirmed") return "full";
  // A draft, or an order Printful holds for a look: the files are in it, and the owner opens it there.
  if (result.status === "sent" && !CONFIRMED_STATUSES.has(result.printfulStatus)) return "short";
  return "none";
}

const PRINT_FILES_INTRO =
  "Use the file named for each item, from the print-files archive's main branch (sign in to GitHub to open the links), never an older copy on your computer or in Printful's file library, unless the item's line says its file is there. Where a line gives a size, set the file to that size and place.";

const PRINT_FILES_SHORT_INTRO =
  "The shop gave Printful these print files. If one is missing from the order, or you change one, use the file named here, from the archive's main branch unless its line says otherwise:";

/**
 * How large to set a picture by hand. The tool's box isn't known to be the 12 x 16 inch area the shop's own orders
 * name: Printful's product page gives a tee's front up to 15 x 18 inches from size L, and says of the tool's
 * numbers that they aren't inches. So nothing here calls a size right that nobody has seen printed.
 */
const PICTURE_SIZE_INTRO = "IF YOU PLACE A FRONT PICTURE YOURSELF, and its line gives no size, in Printful's design tool:";
const PICTURE_SIZE = [
  "Make it as large as the box allows without cropping or stretching it, in the middle, with the file's top edge at the top of the box. The empty space around the drawing is part of the file.",
  "Hoodie, or tee in XS, S or M: leave it like that.",
  "Tee in L, XL or 2XL: read the height the tool shows. About 18: type width 12 and height 16. About 16: leave it. Anything else: don't confirm the order yet.",
  "That 12 × 16 is the best reading of Printful's pages, not proven: no print has been measured.",
];

/** The size steps, for an email with a print they are for. */
function pictureSizeText(items: ItemPrintFiles[]): string[] {
  return needsSizeSteps(items) ? [PICTURE_SIZE_INTRO, ...PICTURE_SIZE.map((line) => `- ${line}`)] : [];
}

function pictureSizeHtml(items: ItemPrintFiles[]): string {
  if (!needsSizeSteps(items)) return "";
  return `<p>${escapeHtml(PICTURE_SIZE_INTRO)}</p>
      <ul>${PICTURE_SIZE.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul>`;
}

const needsSizeSteps = (items: ItemPrintFiles[]) => items.some(({ lines }) => lines.some((line) => line.size === "steps"));

/** Beside a print whose size isn't worked out. */
const SIZE_UNKNOWN = "SIZE NOT WORKED OUT YET, so don't confirm the order.";

/** "front print merch/…/a.png, back print merch/…/b.png. Back print: Make the whole file…", or the first note when an item has no file. */
function shortItemLine({ heading, lines }: ItemPrintFiles): string {
  const files = lines
    .filter((line) => line.path)
    .map((line) => `${line.area.toLowerCase()} ${line.path}${line.size === "unknown" ? ` (${SIZE_UNKNOWN.slice(0, -1)})` : ""}`);
  const sizes = lines.flatMap((line) => (line.byHand ? [` ${line.area}: ${line.byHand}`] : []));
  if (files.length) return `${heading}: ${files.join(", ")}${sizes.length ? `.${sizes.join("")}` : ""}`;
  const note = lines[0]?.note ?? "no print file on record";
  return `${heading}: ${note}${lines.some((line) => line.size === "unknown") ? ` ${SIZE_UNKNOWN}` : ""}`;
}

export function printFilesText(items: ItemPrintFiles[], detail: PrintFilesDetail): string[] {
  if (detail === "none" || items.length === 0) return [];
  if (detail === "short") {
    return ["PRINT FILES", PRINT_FILES_SHORT_INTRO, ...items.map((item) => `- ${shortItemLine(item)}`), ...pictureSizeText(items), ""];
  }
  return [
    "PRINT FILES",
    PRINT_FILES_INTRO,
    ...items.flatMap(({ heading, lines }) => [
      `- ${heading}`,
      ...lines.flatMap((line) => [
        line.path && !line.note
          ? `    ${line.area}: ${line.path}\n      ${printFilePage(line.path)}`
          : `    ${line.area}: ${[line.path, line.note].filter(Boolean).join(" ")}`,
        ...(line.byHand ? [`      ${line.byHand}`] : []),
        ...(line.size === "unknown" ? [`      ${SIZE_UNKNOWN}`] : []),
      ]),
    ]),
    ...pictureSizeText(items),
    "",
  ];
}

export function printFilesHtml(items: ItemPrintFiles[], detail: PrintFilesDetail): string {
  if (detail === "none" || items.length === 0) return "";
  if (detail === "short") {
    return `<h2 style="font-size: 16px;">Print files</h2>
      <p>${escapeHtml(PRINT_FILES_SHORT_INTRO)}</p>
      <ul>${items.map((item) => `<li>${escapeHtml(shortItemLine(item))}</li>`).join("")}</ul>
      ${pictureSizeHtml(items)}`;
  }
  const lineHtml = (line: PrintFileLine) => {
    const file =
      line.path && !line.note
        ? `<a href="${escapeHtml(printFilePage(line.path))}">${escapeHtml(line.path)}</a>`
        : escapeHtml([line.path, line.note].filter(Boolean).join(" "));
    return `${escapeHtml(line.area)}: ${file}${line.byHand ? `<br/>${escapeHtml(line.byHand)}` : ""}${line.size === "unknown" ? `<br/><strong>${escapeHtml(SIZE_UNKNOWN)}</strong>` : ""}`;
  };
  return `<h2 style="font-size: 16px;">Print files</h2>
      <p>${escapeHtml(PRINT_FILES_INTRO)}</p>
      ${items
        .map(
          (item) =>
            `<p style="margin: 0 0 1em; padding-left: 10px; border-left: 3px solid #111;"><strong>${escapeHtml(item.heading)}</strong><br/>${item.lines
              .map(lineHtml)
              .join("<br/>")}</p>`
        )
        .join("")}
      ${pictureSizeHtml(items)}`;
}

/** One of the email's Printful lines: words, or a link with its label. */
type ActionLine = string | { label: string; url: string };

const actionLineText = (line: ActionLine) => (typeof line === "string" ? line : `${line.label}: ${line.url}`);

/**
 * One of the email's Printful lines as HTML: escaped, with the GitHub page of a file in the print-files
 * archive (a download's, from downloadOwnerLines) made a link, as each print file's page is. Any other
 * address, such as one in Printful's error text, stays plain text.
 */
function actionLineHtml(line: ActionLine): string {
  if (typeof line !== "string") return `<a href="${escapeHtml(line.url)}">${escapeHtml(line.label)}</a>`;
  const prefix = `https://github.com/${printFilesRepo()}/blob/main/`.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const archivePages = new RegExp(`${prefix}\\S+`, "g");
  return escapeHtml(line).replace(archivePages, (page) => `<a href="${page}">${page}</a>`);
}

function orderEmail(
  order: Order,
  subject: string,
  heading: string,
  actionLines: ActionLine[],
  detail: PrintFilesDetail,
  dueLine: string | null,
  express: string[]
): OwnerEmail {
  const testPrefix = `${order.livemode ? "" : "[TEST] "}${express.length ? "EXPRESS: " : ""}`;
  const addressLines = formatAddressLines(order.shippingName, order.shippingAddress);
  const itemLines = order.items.map(formatItemLine);
  const printFiles = detail === "none" ? [] : order.items.map((item) => itemPrintFiles(item));
  const dashboardUrl = paymentDashboardUrl(order);
  const totals = [
    `Subtotal: ${formatAmount(order.amountSubtotal)}`,
    `Shipping: ${formatAmount(order.amountShipping)}`,
    `Tax: ${formatAmount(order.amountTax)}`,
    `Total paid: ${formatAmount(order.amountTotal)}`,
  ];

  const text = [
    ...express,
    ...(express.length ? [""] : []),
    heading,
    dueLine ?? "",
    "",
    "PRINTFUL",
    ...actionLines.map(actionLineText),
    "",
    ...printFilesText(printFiles, detail),
    ...(order.giftMessage ? ["GIFT NOTE", ...giftNoteLines(order.giftMessage), ""] : []),
    `Placed: ${order.createdAt.toISOString()}`,
    `Checkout session: ${order.sessionId}`,
    order.sourceTag ? `Came from: ${order.sourceTag}` : "",
    dashboardUrl && `Stripe payment: ${dashboardUrl}`,
    "",
    "SHIP TO",
    ...addressLines,
    order.customerPhone && `Phone: ${order.customerPhone}`,
    `Email: ${order.customerEmail}`,
    "",
    `ITEMS (${order.items.length} line${order.items.length === 1 ? "" : "s"})`,
    ...itemLines.map((line) => `- ${line}`),
    "",
    ...totals,
  ]
    .filter((line) => line !== "")
    .join("\n");

  const html = `
    <div style="font-family: Arial, sans-serif; color: #111; line-height: 1.5;">
      ${
        express.length
          ? `<p style="margin: 0 0 1em; padding: 10px 14px; border: 3px solid #111; background: #ffe14d; font-weight: bold;">${express
              .map(escapeHtml)
              .join("<br/>")}</p>`
          : ""
      }
      <h1 style="font-size: 20px;">${escapeHtml(heading)}</h1>${dueLine ? `\n      <p><strong>${escapeHtml(dueLine)}</strong></p>` : ""}
      <h2 style="font-size: 16px;">Printful</h2>
      <p>${actionLines.map(actionLineHtml).join("<br/>")}</p>
      ${printFilesHtml(printFiles, detail)}
      ${order.giftMessage ? giftNoteHtml(order.giftMessage) : ""}
      <p>Placed: ${escapeHtml(order.createdAt.toISOString())}<br/>
      Checkout session: ${escapeHtml(order.sessionId)}<br/>
      ${order.sourceTag ? `Came from: ${escapeHtml(order.sourceTag)}<br/>` : ""}
      ${dashboardUrl ? `<a href="${escapeHtml(dashboardUrl)}">View payment in Stripe</a>` : ""}</p>
      <h2 style="font-size: 16px;">Ship to</h2>
      <p>${addressLines.map(escapeHtml).join("<br/>")}<br/>
      ${order.customerPhone ? `Phone: ${escapeHtml(order.customerPhone)}<br/>` : ""}
      Email: ${escapeHtml(order.customerEmail)}</p>
      <h2 style="font-size: 16px;">Items (${order.items.length})</h2>
      <ul>${itemLines.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul>
      <p>${totals.map(escapeHtml).join("<br/>")}</p>
    </div>
  `;

  return { subject: `${testPrefix}${subject}`, text, html };
}

function who(order: Order) {
  return order.shippingName || order.customerName || order.customerEmail;
}

/**
 * The owner's one email per paid order: what happened with Printful, and the whole order. `archiveKey`,
 * the webhook's look at the print-files key as the order came in, adds a warning when GitHub refused
 * the key or it ends soon (app/lib/archive-file.ts). `lastDay` adds the last day to act, where there is
 * something to do by then; the two follow-up emails below take it too.
 */
export function ownerAlertEmail(
  order: Order,
  result: FulfilmentResult,
  retryUntil: Date,
  now: Date = new Date(),
  archiveKey?: ArchiveKeyCheck,
  lastDay?: LastDay
): OwnerEmail {
  const { headline, warnings, lines, detail, dueLine, express } = printfulPart(order, result, retryUntil, now, archiveKey, lastDay);
  const separately = result.status === "sent" && mayBePlaced(order, lastDay) ? ifPlacedSeparately(result.printfulStatus) : [];
  return orderEmail(
    order,
    `New A-OK order: ${headline} — ${formatAmount(order.amountTotal)} — ${who(order)}`,
    `New paid order — ${headline}`,
    withDownloadsAndKey(order, [...warnings, ...separately, ...lines], now, archiveKey),
    detail,
    dueLine,
    express
  );
}

/**
 * An order email's Printful lines, then what the owner needs to know about the rest: each download
 * (app/lib/downloads.ts: how the buyer gets it, or that the owner has to send it) and the print-files
 * key warning. The same in the first order email and the "now with Printful" retry email, so either one,
 * read alone, says what to do.
 */
function withDownloadsAndKey(order: Order, lines: ActionLine[], now: Date, archiveKey: ArchiveKeyCheck | undefined): ActionLine[] {
  const keyWarning = archiveKey ? archiveKeyOwnerLine(archiveKey, now) : null;
  return [
    ...lines,
    ...downloadOwnerLines(order.items.map((item) => item.variantId), process.env, archiveKey),
    ...(keyWarning ? [keyWarning] : []),
  ];
}

/**
 * Printful statuses of an order whose files can still be put in before Printful makes it: a draft; a
 * confirmed order not yet started ("pending"), which Printful puts back as "failed" when it can't fetch a
 * file; and "failed". Past these (in process, fulfilled, canceled and the rest) the email stays as before.
 */
const STILL_TAKES_FILES = new Set(["draft", "pending", "failed"]);

/**
 * What the owner's email says about Printful: what to mind first, what happened, what to do and how much about
 * print files. When Printful has the order but can't fetch its files, that, with every file's archive link to put in.
 */
function printfulPart(
  order: Order,
  result: FulfilmentResult,
  retryUntil: Date,
  now: Date,
  archiveKey: ArchiveKeyCheck | undefined,
  lastDay: LastDay | undefined
): { headline: string; warnings: string[]; lines: ActionLine[]; detail: PrintFilesDetail; dueLine: string | null; toDo: OwnerToDo | null; express: string[] } {
  const lacksFiles = mayStillLackFiles(result) && printfulLacksFiles(order, archiveKey);
  const isMissing = lacksFiles === "surely" && result.status === "sent";
  // A draft the shop looks at again is confirmed only once its pictures are seen to be there.
  const mayLackPictures = !isMissing && lacksFiles !== false && !(result.status === "sent" && result.check?.kind === "later");
  const prints = unsizedPrints(order);
  const unsized = prints.length > 0;
  const isOwners = isMissing || isLeftToOwner(result) || tellsOwnerToPlaceByHand(result, retryUntil, now);
  const waitsForSize = unsized && isOwners;
  const embroidery = isOwners && !unsized ? embroideryLine(order, true) : null;
  const dontConfirm = waitsForSize || (unsized && result.status === "sent" && result.check?.kind === "later");
  const needsPictures = isMissing || mayLackPictures;
  const asksAgain = tellsOwnerToPlaceByHand(result, retryUntil, now) && mayBePlaced(order, lastDay);
  const act = dontConfirm ? null : ownerAct(result, retryUntil, now, isMissing);
  const toDo = act && asksAgain ? { ...act, mayBeThere: true } : act;
  const isRefunded = result.status === "held" && result.problem.kind === "refunded";

  const { headline, lines } = isMissing
    ? printFilesMissing(result, unsized)
    : describeFulfilment(result, retryUntil, now, { mayLackPictures, unsized: dontConfirm });
  const detail = needsPictures ? "full" : printFilesDetail(result, retryUntil, now);
  return {
    headline: `${headline}${waitsForSize ? DONT_CONFIRM_YET : ""}`,
    warnings: [
      ...(waitsForSize ? [dontConfirmLine(prints, order.items.length)] : []),
      ...(embroidery ? [embroidery] : []),
      ...(mayLackPictures ? [lookForPicturesLine(lacksFiles, unsized)] : []),
      ...(result.status === "sent" && isLeftToOwner(result) && result.paymentUnread ? [PAYMENT_UNREAD_LINE] : []),
      ...(asksAgain ? [DONT_PLACE_AGAIN] : []),
    ],
    lines: [...lines, ...orderLink(result, needsPictures, dontConfirm), ...(needsPictures && !unsized ? PICTURE_STEPS : [])],
    // With its items named one by one, so that the print without a size is marked there too, and an embroidery's size given.
    detail: (waitsForSize || embroidery) && detail === "none" ? "short" : detail,
    // An express order's day is in the box above everything else instead. One refunded in full needs no box.
    dueLine: toDo && lastDay && !order.express ? lastDayLine(toDo.settleFirst ? `settle what's below and ${toDo.act}` : toDo.act, lastDay) : null,
    toDo,
    express: isRefunded ? [] : expressLines(order, toDo),
  };
}

/**
 * What the owner has to do for the order to be made, for the line that names its last day and an express order's
 * box. Null when it is nothing, or not yet, or not surely: the shop retries or looks again itself, or the payment
 * was refunded in full or is disputed.
 * `isMissing`: Printful can't fetch its files, so even a confirmed one is to be confirmed again.
 */
function ownerAct(result: FulfilmentResult, retryUntil: Date, now: Date, isMissing: boolean): OwnerToDo | null {
  const isHeld = result.status === "held";
  if (isHeld && result.problem.kind !== "part-refunded") return null;
  if (result.status === "sent" && result.check?.kind === "later") return null;

  const status = result.status === "sent" ? result.printfulStatus : isHeld && typeof result.printful === "object" ? result.printful.status : null;
  let act: string | null = null;
  if (status === "draft" || status === "failed" || status === "onhold") act = OWNER_ACTS[status];
  else if (isMissing) act = OWNER_ACTS.draft;
  else if (tellsOwnerToPlaceByHand(result, retryUntil, now)) act = OWNER_ACTS["by-hand"];

  const settleFirst =
    isHeld ||
    (result.status === "sent" && (Boolean(result.paymentUnread) || (result.check?.kind === "owner" && result.check.reasons.length > 0))) ||
    (result.status === "failed" && result.reason === PAYMENT_UNREAD_REASON) ||
    (result.status === "by-hand" && result.reasons.some((reason) => reason.startsWith(PAYMENT_UNREAD_REASON))) ||
    (result.status === "off" && result.reason.includes(PAYMENT_UNREAD_REASON));
  const mayBeThere =
    result.status === "failed" ||
    ((result.status === "by-hand" || result.status === "off") && Boolean(result.externalId)) ||
    (isHeld && result.printful === "unknown");
  return act ? { act, settleFirst, mayBeThere } : null;
}

/**
 * The page of the order in Printful, for an email that asks the owner to do something there: none when Printful
 * doesn't have it, or there is nothing to do. `dontConfirm`: the email says not to confirm it yet, so the link does too.
 */
function orderLink(result: FulfilmentResult, needsPictures: boolean, dontConfirm: boolean): ActionLine[] {
  const label = dontConfirm ? "See it in Printful, but don't confirm it yet" : "Open it in Printful";
  if (result.status === "held" && typeof result.printful === "object" && (result.printful.status !== "canceled" || mayNeedPlacingAgain(result))) {
    return [{ label, url: printfulOrderUrl(result.printful) }];
  }
  if (result.status === "sent" && (needsPictures || !CONFIRMED_STATUSES.has(result.printfulStatus))) {
    return [{ label, url: printfulOrderUrl({ id: result.printfulId, dashboard_url: result.dashboardUrl }) }];
  }
  return [];
}

/**
 * How to put a missing picture into an order at Printful, from Printful's help pages on changing an order's design.
 * They don't show an order made through the API, so the steps say that the names may differ and what to do if it
 * can't be changed. They come after what the email says to settle or do, so they never ask for a confirm themselves.
 */
const PICTURE_STEPS = [
  "HOW TO PUT A PICTURE IN (Printful's buttons may have other names):",
  "1. Save the file from its link below. In the order in Printful, choose Change order, then Edit under the product.",
  "2. Delete an empty or broken picture (Layers, the three dots, Delete). Then choose Uploads and add the file.",
  "3. Set its size and place as below. Do the same for each item without its picture, then choose Continue.",
  "4. Before you confirm the order, see that each item has its own picture, set to its size as below, and the right colour and garment size. If this email names something to settle, settle that first.",
  "If Printful doesn't let you change the picture, stop and leave the order as it is: don't confirm or delete it, and don't place a second one.",
];

type SentResult = Extract<FulfilmentResult, { status: "sent" }>;

/** Whether files can still be put into this order at Printful, and the shop hasn't seen that they are there. */
function mayStillLackFiles(result: FulfilmentResult): boolean {
  if (result.status === "held") {
    return result.problem.kind !== "refunded" && typeof result.printful === "object" && STILL_TAKES_FILES.has(result.printful.status);
  }
  if (result.status !== "sent" || !STILL_TAKES_FILES.has(result.printfulStatus)) return false;
  // One the shop confirmed, or found nothing wrong with, had its files: Printful had taken them in.
  return !(result.check?.kind === "confirmed" || (result.check?.kind === "owner" && result.check.reasons.length === 0));
}

/** Whether Printful has the order and waits for the owner, who may confirm it once all is well. */
function isLeftToOwner(result: FulfilmentResult): boolean {
  const waits = (status: string) => !CONFIRMED_STATUSES.has(status) && status !== "canceled";
  if (result.status === "held") return result.problem.kind !== "refunded" && typeof result.printful === "object" && waits(result.printful.status);
  return result.status === "sent" && waits(result.printfulStatus) && result.check?.kind !== "later";
}

/** Ends the title of an email with dontConfirmLine. */
const DONT_CONFIRM_YET = ", don't confirm it yet";

const dontConfirmLine = (prints: string[], itemCount: number) =>
  `DON'T CONFIRM THIS ORDER YET: how large to print this isn't worked out: ${prints.join("; ")}. Printful would make it, and charge for it, at whatever size it gets. Until that is settled, keep the whole order${
    itemCount > prints.length ? ", its other items too," : ""
  } unconfirmed, as a draft in Printful: then it isn't made or charged.`;

const PAYMENT_UNREAD_LINE =
  "CHECK THE PAYMENT FIRST: Stripe didn't answer when the shop last asked whether it had been refunded or disputed. Look at the payment in Stripe before you confirm the order.";

const lookForPicturesLine = (lacksFiles: "surely" | "maybe" | false, unsized: boolean) =>
  `LOOK FOR THE PICTURES: GitHub ${
    lacksFiles === "surely" ? "refused the shop's print-files key" : "gave no clear answer when the shop checked its print-files key"
  }, so a picture may be missing from the order in Printful. ${
    unsized
      ? "Each item's file is named below."
      : "See that each item shows its own. If one is missing, put in the file named below and set its size as below before the order is made."
  }`;

/**
 * Whether Printful has been sent links to print files it can't fetch: "surely" when GitHub refused the shop's
 * print-files key as the order came in, "maybe" when GitHub gave no clear answer about it. Only when Printful's
 * files come through that key, and at least one item's file goes by link (not a Printful template or library
 * file, which need no key). Printful makes
 * the order anyway and fetches its files afterwards; an order confirmed with a file Printful couldn't
 * process goes back to "failed" until it is fixed and confirmed again (Printful's file library docs).
 */
function printfulLacksFiles(order: Order, archiveKey: ArchiveKeyCheck | undefined): "surely" | "maybe" | false {
  if ((archiveKey?.kind !== "refused" && archiveKey?.kind !== "no-answer") || !printFilesNeedKey()) return false;
  if (!order.items.some((item) => itemPrintFiles(item).lines.some((line) => Boolean(line.path)))) return false;
  return archiveKey.kind === "refused" ? "surely" : "maybe";
}

/** After what the shop found wrong with a draft. Some of it, like a cost above what was paid, can't be put right in Printful. */
const SETTLE_FIRST =
  "Settle that before you confirm it in Printful. The shop won't confirm it: Printful doesn't charge for it or make it until you do.";

/** The owner's lines for a Printful order whose print files Printful can't fetch. `unsized`: as for describeFulfilment. */
function printFilesMissing(result: SentResult, unsized: boolean): { headline: string; lines: string[] } {
  const ref = `Printful order #${result.printfulId} (reference ${result.externalId})`;
  return {
    headline: `Printful #${result.printfulId} needs its print files`,
    lines: [
      `${ref} was made${result.alreadyThere ? " by an earlier attempt" : ""}, with the colour, size and address filled in, but Printful can't fetch its print files: GitHub refused the shop's print-files key when the shop sent it.${
        result.shippingMethod ? ` It ships by Printful's ${result.shippingMethod}.` : ""
      }`,
      unsized
        ? "Leave it as it is there for now, also if Printful shows it as failed. The files to put in later are named below."
        : `In Printful, open order #${result.printfulId}, put in each item's print file named below, and set its size as below. Then confirm the order. If Printful shows it as failed, do the same and confirm it again. Printful doesn't make or charge for an order until it's confirmed.`,
      ...(result.check?.kind !== "owner"
        ? []
        : ["The shop looked the draft over too, and didn't confirm it, because:", ...result.check.reasons.map((reason) => `- ${reason}`), SETTLE_FIRST]),
    ],
  };
}

/**
 * For an order Printful has with this status: what to do if the owner has placed it too. That is a separate order
 * without this one's reference, so the shop can't see it.
 */
export function ifPlacedSeparately(printfulStatus: string): string[] {
  if (printfulStatus === "canceled") return [];
  return printfulStatus === "draft" || printfulStatus === "failed"
    ? ["If you already placed this as a separate order, delete this one, or there will be two."]
    : ["If you also placed this as a separate order, cancel one of the two at once."];
}

/** Whether the daily reminder names an order paid on `paidDay` by `today`: from then on, the owner may have placed it. */
export const isDue = ({ today, paidDay }: { today: string; paidDay: string }) => today >= addWorkingDays(paidDay, 1);

/** Whether the daily reminder may have asked for this order already, so that the owner may have placed it. */
const mayBePlaced = (order: Order, lastDay: LastDay | undefined) =>
  lastDay !== undefined && isDue({ today: lastDay.today, paidDay: shopToday(order.createdAt) });

/** In an email that asks to place an order by hand, when the daily reminder may have asked for it before. */
const DONT_PLACE_AGAIN = "If you already placed this order by hand, don't place it again.";

/** Sent when an order that failed at first reaches Printful on a retry. */
export function printfulRecoveredEmail(
  order: Order,
  result: FulfilmentResult,
  retryUntil: Date,
  archiveKey?: ArchiveKeyCheck,
  lastDay?: LastDay
): OwnerEmail {
  const now = new Date();
  const { headline, warnings, lines, detail, dueLine, express } = printfulPart(order, result, retryUntil, now, archiveKey, lastDay);
  return orderEmail(
    order,
    `A-OK order now with Printful: ${headline} — ${who(order)}`,
    "This order reached Printful on a retry",
    withDownloadsAndKey(order, [...warnings, ...(result.status === "sent" ? ifPlacedSeparately(result.printfulStatus) : []), ...lines], now, archiveKey),
    detail,
    dueLine,
    express
  );
}

/**
 * Which follow-up email a run owes the owner once it is not leaving Stripe to retry, given whether
 * an earlier email may have said "Printful failed, retrying, don't place it by hand yet"
 * (`toldRetrying`: true or false with Redis, null when unknown without it).
 *
 * Once the owner has been told "retrying", every outcome but "sent" must end in the give-up email,
 * or the order is paid, never placed, and nobody is told: Printful switched off, a line that no
 * longer maps, or nothing left to ship are all "place it by hand" now. Without Redis (null) the
 * shop never sends to Printful, so every run's result is "off" and its alert already says "place it
 * by hand"; only a failure would add the give-up email.
 */
export function printfulFollowUp(
  result: FulfilmentResult,
  toldRetrying: boolean | null
): "recovered" | "gave-up" | null {
  if (result.status === "sent") return toldRetrying === true ? "recovered" : null;
  if (result.status === "failed") return toldRetrying !== false ? "gave-up" : null;
  return toldRetrying === true ? "gave-up" : null;
}

/** Sent when the shop stops retrying an order Printful never took. */
export function printfulGaveUpEmail(
  order: Order,
  result: FulfilmentResult,
  retryUntil: Date,
  archiveKey?: ArchiveKeyCheck,
  lastDay?: LastDay
): OwnerEmail {
  const { headline, warnings, lines: described, detail, dueLine, toDo, express } = printfulPart(order, result, retryUntil, retryUntil, archiveKey, lastDay);
  if (result.status === "held") {
    const isThere = typeof result.printful === "object";
    return orderEmail(
      order,
      `${isThere ? "Check A-OK order" : "A-OK order stopped"}: ${headline} — ${who(order)}`,
      `${isThere ? "Check this order" : "The shop stopped trying to send this order to Printful"} — ${headline}`,
      [...warnings, ...described],
      detail,
      dueLine,
      express
    );
  }
  const lines =
    result.status === "failed"
      ? described
      : [
          "An earlier email said not to place this order by hand yet, as the shop was retrying Printful. It has stopped.",
          // A result with the reference names it itself (describeFulfilment), so don't say it twice.
          ...((result.status === "by-hand" || result.status === "off") && result.externalId
            ? []
            : ["First search Printful for the reference in that email, in case an earlier attempt got through."]),
          ...(result.status === "nothing-to-ship"
            ? ["The shop now finds nothing in this order to send to Printful. Check the items below and place by hand whatever needs making."]
            : described),
        ];
  // This email always says to search Printful first.
  const toPlace = result.status === "nothing-to-ship" ? PLACE_IT : toDo;
  return orderEmail(
    order,
    `Place A-OK order by hand${headline.endsWith(DONT_CONFIRM_YET) ? DONT_CONFIRM_YET : ""}: Printful didn't take it — ${who(order)}`,
    "The shop stopped trying to send this order to Printful",
    [...warnings, ...lines],
    // Every outcome of this email is "place it by hand".
    "full",
    dueLine,
    expressLines(order, toPlace && { ...toPlace, mayBeThere: true })
  );
}
