import type Stripe from "stripe";
import { addWorkingDays } from "@/app/lib/business-days";
import { findCatalogVariant } from "@/app/lib/catalog";
import { shopToday } from "@/app/lib/christmas-delivery";
import { EXPRESS_BUSINESS_DAYS, longestBusinessDays } from "@/app/lib/delivery-time";
import { draftCheck, extendClaim, isShopsDraft, whyTryFailed, type DraftCheck } from "@/app/lib/draft-check";
import { isEuropeCountry } from "@/app/lib/europe";
import { paymentProblem, problemOf } from "@/app/lib/gift-card";
import { isGiftCardSession } from "@/app/lib/gift-code";
import { hasRunOnce, releaseRateLimit, runOnce, takeLock, takeRateLimit } from "@/app/lib/kv";
import { errorForLog, maskEmails, orderTextForLog } from "@/app/lib/log-safe";
import { agentItemsFromMetadata } from "@/app/lib/mpp-items-metadata";
import {
  CANCELED_CHOICE,
  CANCELED_LOOK_FIRST,
  dayWords,
  embroideryLine,
  escapeHtml,
  formatAmount,
  ifPlacedSeparately,
  isDue,
  itemPrintFiles,
  lastDayLine,
  listAllLineItems,
  missingOwnerEmailSettings,
  OWNER_ACTS,
  ownerEmailRecipients,
  paymentDashboardUrl,
  printFilesHtml,
  printFilesText,
  toOrder,
  unsizedPrints,
  type Order,
  type OwnerEmail,
} from "@/app/lib/paid-orders";
import { orderPlacingDays } from "@/app/lib/placing-days";
import {
  asListed,
  CONFIRM_YOURSELF,
  findPrintfulOrder,
  findPrintfulOrders,
  maskPrintfulSecrets,
  nothingWrongNow,
  planPrintfulOrder,
  printfulHandOffKey,
  printfulExternalId,
  printfulLockKey,
  printfulRetryingKey,
  printfulSettings,
  type ListedPrintfulOrder,
  type PaymentProblem,
  type PrintfulSettings,
} from "@/app/lib/printful";
import { checkPrintfulKey, printfulKeyLine, printfulKeyName, refusedKeyEmail } from "@/app/lib/printful-key";
import { getStripeClient } from "@/app/lib/stripe-client";

/*
 * The owner's daily reminder (app/api/orders/waiting/route.ts), about these kinds of paid order:
 *   - Waiting for the owner: a Printful draft, an order Printful stopped, or one to place by hand. The
 *     webhook emails the owner once per order, and if that email is missed, nobody notices.
 *   - Confirmed, but not shipped by the day it had to be to arrive in the time the buyer was given.
 *   - Canceled at Printful, with the buyer not refunded in full: nothing is being made for it.
 * And of an order refunded in full that still waits in Printful: nobody else tells the owner to delete it there,
 * and the email that asked them to confirm it is still in their inbox.
 * Once a day this compares Stripe's paid orders with Printful's and emails the owner, at the order alerts'
 * address, from a business day after payment. For a late order it adds a text the owner can send the buyer.
 * It only reads Stripe and Printful, and never writes to a buyer, with one exception: with automatic confirming
 * on, it first looks again at the drafts the shop is still to confirm, such as one whose pictures Printful was
 * processing when it was paid, and confirms those that are right (app/lib/draft-check.ts). One it doesn't confirm
 * is in the email with the reason, on the very day.
 *
 * No email must mean that nothing waits, so nothing slow may use up the route's time: each service gets
 * its part of it (LIMIT_MS), and the email says what couldn't be read. Only when the email itself can't be
 * sent do the logs alone say so.
 *
 * An order it tells the owner to place by hand is handed off as in the webhook, so that a late delivery of
 * the payment doesn't also send it to Printful. The hand-off is recorded before the email, under the order's
 * Printful lock (claimForOwner). If the email then fails, the order still isn't lost: a late delivery makes
 * the webhook ask the owner to place it, and the next day's reminder names it again. One case can't be recorded:
 * while Redis is away, the email still asks for an order the shop can't make sure of. So with automatic confirming
 * on, the shop confirms no draft once a reminder may have asked for its order (reminderMayHaveAsked).
 *
 * How often: an order seen waiting in Printful is in every day's email until it is confirmed or cancelled
 * there (one refunded in full: until it is gone from there), or REMIND_FOR_DAYS pass. The shop can't see an
 * order the owner placed by hand, nor any while Printful can't be read, and the owner can't hurry one that is
 * being made or in a state the shop doesn't know: those are named once per stage. So is a canceled one, as the shop
 * can't see whether the owner has placed it again. It is named twice more, since that may be all the buyer gets: on
 * the last day it could ship and arrive in time (shipBy), and once the time the buyer was given is up.
 *
 * Anyone may call the address (CRON_SECRET is optional), so runDailyReminder leaves a stranger nothing to
 * gain: it acts only in the hours Vercel calls it, RUNS_A_DAY times at most, and sends one email a day on each subject. It can't
 * make the shop confirm a draft that its own look at it wouldn't.
 *
 * The same run also asks Printful whether it still takes the shop's key, and emails the owner if it doesn't
 * (warnOfRefusedKey). That goes on beside the reminder, so it takes none of its time.
 */

/** Paid orders older than this, in calendar days, are no longer looked at. */
const REMIND_FOR_DAYS = 60;
const DAY_SECONDS = 86_400;

/**
 * The longest each step may take. If every one of them took that long, a run would end after 100 of the
 * route's 120 seconds: Redis is waited for four times, and the email has two tries. `drafts` is for all the
 * drafts the shop looks at together, with automatic confirming on.
 */
const LIMIT_MS = { redis: 3_000, stripe: 16_000, printful: 10_000, drafts: 45_000, claim: 5_000, email: 6_000, key: 5_000 };
/** So that a request to Stripe that hangs is made once more within its time. */
const STRIPE_LIMITS = { timeout: 7_000, maxNetworkRetries: 1 };
/** Orders whose items are read from Stripe at the same time. */
const AT_ONCE = 20;
/** How long a run that dies can keep the webhook from an order: longer than a run holds one. */
const LOCK_SECONDS = 90;

/** What `work` gives, or an error naming `what` once `limitMs` have passed. The work itself isn't stopped. */
async function inTime<T>(what: string, limitMs: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLong = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} took longer than ${limitMs / 1000} seconds`)), limitMs);
  });
  try {
    return await Promise.race([work, tooLong]);
  } finally {
    clearTimeout(timer);
  }
}

/** Business days a buyer is given to answer, once the shop needs their yes to go on. */
const ANSWER_BUSINESS_DAYS = 3;

/**
 * The slowest Printful makes an order (its times are in delivery-time.ts, by EXPRESS_BUSINESS_DAYS). So of
 * the time the buyer is given, what is left after placing it and these days is the slowest shipping.
 */
const MAKING_BUSINESS_DAYS = 5;

/**
 * Printful's slowest standard time to a country, printing included, by its newest reading: Canada 7-10 business
 * days (28 December 2026), but 10-12 for four choices of tee (Black, Blue and Yellow in L, Navy in XL), which this
 * leaves out. Where the time buyers are given counts fewer (SLOWEST_BUSINESS_DAYS in christmas-delivery.ts), the
 * owner has that many days fewer to act. Where it counts as many, this changes nothing.
 */
const SLOWEST_NOW: Readonly<Record<string, number>> = { CA: 10 };

/**
 * The hours, in UTC, a call does anything: from vercel.json's hour, in which Vercel may call at any
 * minute, to the end of the next. By then it is morning in New York, well past the hours the webhook
 * keeps retrying an order paid the day before.
 */
export const REMINDER_HOURS_UTC: readonly number[] = [14, 15];
/** The hours of `at`'s day, in UTC, in which the reminder may go out. */
function reminderHours(at: Date): { from: Date; until: Date } {
  const hour = (hour: number) => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate(), hour));
  return { from: hour(REMINDER_HOURS_UTC[0]), until: hour(REMINDER_HOURS_UTC[REMINDER_HOURS_UTC.length - 1] + 1) };
}

/**
 * Whether a daily reminder may have asked the owner to place this order by hand between these two moments. It goes
 * by the clock alone, as the email that isn't on record is the one sent while Redis was away: every reminder that
 * could have named the order counts, whatever it said.
 */
export function reminderMayHaveAsked(order: Order, since: Date, now: Date): boolean {
  const today = reminderHours(now);
  const last = now < today.from ? reminderHours(new Date(now.getTime() - DAY_SECONDS * 1000)) : today;
  return last.until > since && isDue({ today: shopToday(last.from), paidDay: shopToday(order.createdAt) });
}

/** Runs a day that may read Stripe and Printful: more than one, so a failed run can be tried again. */
const RUNS_A_DAY = 3;

type Env = Record<string, string | undefined>;

/** One plain line for the build log: whether the daily reminder can reach the owner, and if not, what it needs (names only). */
export function waitingOrdersLine(env: Env = process.env): string {
  const missing = missingOwnerEmailSettings(env);
  if (missing.length === 0) return "Daily reminder of waiting orders: on.";
  return `Daily reminder of waiting orders: off, missing ${missing.join(" and ")}. Until then, nothing reminds the owner of a paid order left waiting.`;
}

/* ------------------------------------------------------------------ paid orders, from Stripe */

/** An agent's order (MPP), which is a payment with no Checkout Session. */
function agentOrder(payment: Stripe.PaymentIntent): Order {
  const items = (agentItemsFromMetadata(payment.metadata) as Array<{ variantId?: string; quantity?: number; size?: string }>).map((item) => {
    const found = findCatalogVariant(item.variantId ?? "");
    const color = found?.variant.selectedOptions.find((option) => option.name.toLowerCase() === "color")?.value ?? "";
    return {
      name: [found?.product.title ?? "Item", [color, item.size].filter(Boolean).join(" / ")].filter(Boolean).join(" - "),
      quantity: item.quantity ?? 1,
      size: item.size ?? "",
      color,
      variantId: item.variantId ?? "",
      sku: found?.variant.sku ?? "",
      amountTotal: 0,
    };
  });
  return {
    sessionId: payment.id,
    paymentIntentId: payment.id,
    source: "mpp-agent",
    createdAt: new Date(payment.created * 1000),
    customerName: "",
    customerEmail: payment.metadata.customerEmail || payment.receipt_email || "",
    customerPhone: payment.shipping?.phone ?? "",
    shippingName: payment.shipping?.name ?? "",
    shippingAddress: payment.shipping?.address ?? null,
    items,
    amountSubtotal: payment.amount,
    amountShipping: 0,
    amountTax: 0,
    amountTotal: payment.amount,
    livemode: payment.livemode,
  };
}

/** A paid order, and whether the buyer disputed the payment or got money back: in part, making it is the owner's call. */
type PaidOrder = Order & { problem: PaymentProblem | null };

/** Live orders paid since `since`, refunded ones too: the ones the webhook hands on, gift cards left out. */
async function paidOrders(stripe: Stripe, since: Date): Promise<PaidOrder[]> {
  const created = { gte: Math.floor(since.getTime() / 1000) };
  const [fromCheckout, fromAgents] = await Promise.all([checkoutOrders(stripe, created), agentOrders(stripe, created)]);
  return [...fromCheckout, ...fromAgents];
}

async function checkoutOrders(stripe: Stripe, created: Stripe.RangeQueryParam): Promise<PaidOrder[]> {
  const paid: Stripe.Checkout.Session[] = [];
  const sessions = stripe.checkout.sessions.list(
    {
      created,
      status: "complete",
      limit: 100,
      expand: ["data.payment_intent.latest_charge", "data.shipping_cost.shipping_rate"],
    },
    STRIPE_LIMITS
  );
  for await (const session of sessions) {
    if (!session.livemode || session.payment_status === "unpaid" || isGiftCardSession(session)) continue;
    paid.push(session);
  }
  const orders: PaidOrder[] = [];
  for (let i = 0; i < paid.length; i += AT_ONCE) {
    const some = paid.slice(i, i + AT_ONCE);
    orders.push(
      ...(await Promise.all(
        some.map(async (session) => ({
          ...toOrder(session, await listAllLineItems(stripe, session.id)),
          problem: problemOf(session.payment_intent),
        }))
      ))
    );
  }
  return orders;
}

async function agentOrders(stripe: Stripe, created: Stripe.RangeQueryParam): Promise<PaidOrder[]> {
  const orders: PaidOrder[] = [];
  const payments = stripe.paymentIntents.list({ created, limit: 100, expand: ["data.latest_charge"] }, STRIPE_LIMITS);
  for await (const payment of payments) {
    if (!payment.livemode || payment.status !== "succeeded" || payment.metadata?.source !== "mpp-agent") continue;
    orders.push({ ...agentOrder(payment), problem: problemOf(payment) });
  }
  return orders;
}

/* ------------------------------------------------------------------ what waits, and until when */

/**
 * What an order waits for: Printful's own status; "by-hand" when Printful has no such order; "unsure" when
 * the shop may still be sending it there; "unread" when Printful can't be read; "unknown" when its status
 * is one the shop doesn't know; "canceled" when it is canceled there; "unshipped" when it is confirmed and
 * should have shipped; "refunded" when the buyer has all their money back and Printful has it as a draft, failed
 * or on hold, so it could still be made.
 */
type Waits = "draft" | "failed" | "onhold" | "by-hand" | "unsure" | "unread" | "unknown" | "canceled" | "unshipped" | "refunded";
type Stage = "soon" | "last-day" | "late";

type Days = {
  today: string;
  paidDay: string;
  /** The last day to confirm or place it for the buyer to have it in the time they were given. */
  actBy: string;
  /** The last day it can ship and still arrive in that time by Printful's slowest shipping. */
  shipBy: string;
  /** The end of the delivery time the buyer was given. */
  promisedBy: string;
  /** When it would arrive at the latest if Printful starts on it today. */
  arrivesBy: string;
  /** The day a buyer is asked to answer by when their yes is needed, and when it would arrive after a yes that day. */
  answerBy: string;
  arrivesAfterYes: string;
};

type WaitingOrder = Days & {
  order: PaidOrder;
  waits: Waits;
  printful?: ListedPrintfulOrder;
  stage: Stage;
  /** What today's look at its draft led to, when the shop didn't confirm it. */
  check?: DraftCheck;
  /** With automatic confirming on and no such look: an earlier one may have found something wrong with a draft. */
  notLookedAt: boolean;
  /** The shop knows that it won't confirm this draft. Not so when today's look at it was cut off. */
  isOwners: boolean;
  /** For an order Printful calls failed: why the shop's own try to confirm it didn't work, if that is known. */
  tryFailed?: string | null;
  /** An email said that the shop was retrying this order, so the owner may have placed it by hand before it got through. */
  toldRetrying?: boolean;
};

/** The days that matter for one order: the reminder and the webhook's order emails both go by these. */
export function daysOf(order: Order, today: string, env: Env = process.env): Days {
  const paidDay = shopToday(order.createdAt);
  const shipsTo = order.shippingAddress?.country?.toUpperCase();
  const country = shipsTo === "CA" || isEuropeCountry(shipsTo) ? shipsTo : "US";
  // Printful's slowest time, as the buyer was told it and as it is.
  const told = order.express ? EXPRESS_BUSINESS_DAYS.slowest : longestBusinessDays(country, 0);
  const slowest = order.express ? told : Math.max(told, SLOWEST_NOW[country] ?? 0);
  const placing = orderPlacingDays(order, env);
  const actBy = addWorkingDays(paidDay, Math.max(0, placing - (slowest - told)));
  const answerBy = addWorkingDays(today, ANSWER_BUSINESS_DAYS);
  return {
    today,
    paidDay,
    actBy,
    shipBy: addWorkingDays(actBy, MAKING_BUSINESS_DAYS),
    promisedBy: addWorkingDays(paidDay, placing + told),
    arrivesBy: addWorkingDays(today, slowest),
    answerBy,
    arrivesAfterYes: addWorkingDays(answerBy, slowest),
  };
}

/** Printful's statuses for an order that is confirmed, with nothing shipped yet. */
const UNSHIPPED = new Set(["inreview", "pending", "inprocess"]);
/** Its statuses for an order that isn't made until the owner acts. */
const WAITS_FOR_OWNER = ["draft", "failed", "onhold"] as const;
/** Its statuses that leave the owner nothing to do. One in none of these lists is named, as the shop can't tell. */
const NOTHING_TO_DO = new Set(["partial", "fulfilled", "archived"]);

/**
 * What an order waits for today and how urgent it is, or null when there is nothing to tell the owner.
 * `inPrintful` is null when Printful can't be read: then only orders the buyer may still be expecting count,
 * as most older ones will have arrived.
 */
function waitsFor(
  inPrintful: Map<string, ListedPrintfulOrder> | null,
  order: PaidOrder,
  days: Days
): Pick<WaitingOrder, "waits" | "stage" | "printful"> | null {
  const { today } = days;
  const stage: Stage = today < days.actBy ? "soon" : today === days.actBy ? "last-day" : "late";
  const printful = inPrintful?.get(printfulExternalId(order));
  const waitsForOwner = WAITS_FOR_OWNER.find((status) => status === printful?.status);
  if (order.problem?.kind === "refunded") return waitsForOwner ? { waits: "refunded", stage, printful } : null;
  if (!inPrintful) return today <= days.promisedBy ? { waits: "unread", stage } : null;
  if (!printful) return { waits: "by-hand", stage };
  const { status } = printful;
  if (waitsForOwner) return { waits: waitsForOwner, stage, printful };
  if (NOTHING_TO_DO.has(status)) return null;
  if (status === "canceled") return { waits: "canceled", stage, printful };
  if (!UNSHIPPED.has(status)) return { waits: "unknown", stage, printful };
  if (today <= days.shipBy) return null;
  return { waits: "unshipped", stage: today <= days.promisedBy ? "soon" : "late", printful };
}

/* ------------------------------------------------------------------ the email */

/** What the owner does about an order that surely waits for them, for the sentences with dates. */
const ACT: Readonly<Partial<Record<Waits, string>>> = { ...OWNER_ACTS, canceled: "place it again" };

const isDisputed = ({ order }: WaitingOrder) => order.problem?.kind === "disputed";

/** ACT for this order. A canceled one isn't to be placed again while its payment is disputed. */
const actFor = (entry: WaitingOrder) => (entry.waits === "canceled" && isDisputed(entry) ? undefined : ACT[entry.waits]);

/** The same for an order that isn't to be confirmed until the size of a print is worked out. */
const SEND_IT = "send it to be made";

/** Instead of "confirm it", for a draft an earlier look may have found something wrong with. */
const SEE_EARLIER_EMAILS = "check the earlier emails about this order. Don't confirm it if one says something is wrong.";

/** For a draft the shop can't see, so it can't tell whether Printful has its pictures. */
const LOOK_THEN_CONFIRM = "see that each item shows its picture, then confirm it.";

/** Of a draft with no look today: whether the shop may still confirm it. It may, once Stripe shows no problem any more. */
function whoConfirms({ order: { problem }, isOwners }: WaitingOrder): string {
  if (!isOwners) return ", and the shop has nothing new to say of it today.";
  if (!problem) return ". The shop won't confirm this one: it's yours.";
  return `. The shop won't confirm it while Stripe shows that ${problem.kind === "disputed" ? "dispute" : "refund"}, so for now it's yours.`;
}

/** Whether the owner may still have to confirm or place this order. */
const mayBeToDo = ({ waits }: WaitingOrder) => waits !== "unshipped" && waits !== "refunded";

/** For an order the owner may confirm or place: that they shouldn't yet, when the size of a print isn't worked out. */
function sizeLine(entry: WaitingOrder): string | null {
  const prints = mayBeToDo(entry) ? unsizedPrints(entry.order) : [];
  return prints.length > 0
    ? `DON'T CONFIRM IT YET: how large to print this isn't worked out: ${prints.join("; ")}. Until that is settled, keep the whole order unconfirmed, as a draft in Printful.`
    : null;
}

/** For an order that reached Printful late, or after a "retrying" email: what to do if the owner has placed it too. */
function separateLines({ waits, toldRetrying, printful, paidDay }: WaitingOrder): string[] {
  if (!printful || !WAITS_FOR_OWNER.some((status) => status === waits)) return [];
  const cameLate = printful.created !== undefined && isDue({ today: shopToday(new Date(printful.created * 1000)), paidDay });
  return toldRetrying || cameLate ? ifPlacedSeparately(printful.status) : [];
}

/** For the email's title: that some of these orders, or the only one, aren't to be confirmed yet. */
function dontConfirmYet(entries: WaitingOrder[]): string {
  const count = entries.filter((entry) => sizeLine(entry) !== null).length;
  if (count === 0) return "";
  const which = count < entries.length ? `${count} of them` : count === 1 ? "it" : "them";
  return `, don't confirm ${which} yet`;
}

/** For the email's title: that the only order, or so many of them, are in this state. */
function titleNote(entries: WaitingOrder[], isSo: (entry: WaitingOrder) => boolean, one: string, several = one): string {
  const count = entries.filter(isSo).length;
  if (count === 0) return "";
  return `, ${entries.length === 1 ? "" : `${count} `}${count === 1 ? one : several}`;
}

const disputeNote = (entries: WaitingOrder[]) => titleNote(entries, isDisputed, "payment disputed", "payments disputed");

/**
 * Whether the email names the print files of this order: it may have to be placed by hand, and the earlier emails
 * may not have them, as after one that said the shop was retrying, or of an order that was confirmed.
 */
function needsPrintFiles(entry: WaitingOrder): boolean {
  const { waits, toldRetrying } = entry;
  if (waits === "by-hand" || waits === "canceled") return actFor(entry) !== undefined;
  return toldRetrying === true && (waits === "unread" || waits === "unsure");
}

function statusLine(entry: WaitingOrder): string {
  const { order, waits, printful, check, notLookedAt, tryFailed } = entry;
  const unsized = sizeLine(entry) !== null;
  switch (waits) {
    case "draft":
      if (check?.kind === "owner") {
        if (check.reasons.length === 0) return `Printful draft #${printful!.id} isn't confirmed. ${nothingWrongNow(check.why)}${unsized ? "." : CONFIRM_YOURSELF}`;
        return `Printful draft #${printful!.id}: the shop looked it over and didn't confirm it, because ${check.reasons.join("; ")}. Settle that before you confirm it: the shop won't confirm it for you.`;
      }
      if (check?.kind === "later") {
        return `Printful draft #${printful!.id} isn't confirmed yet, as far as the shop knows: ${check.why}. The shop looks again tomorrow.${
          // After the promised day, the line above says to get the buyer's yes first.
          unsized || needsYes(entry) ? "" : " To have it made sooner, look it over and confirm it yourself, unless an earlier email about this order says something is wrong."
        }`;
      }
      if (notLookedAt) {
        return `Printful draft #${printful!.id} isn't confirmed${whoConfirms(entry)}${
          unsized
            ? ""
            : ` Before you do anything with it, ${SEE_EARLIER_EMAILS} If none does and Printful lacks an item's print file, put in the one named in the first of them, at the size given there, before you confirm it.`
        }`;
      }
      return `Printful draft #${printful!.id}: not confirmed yet, so it isn't being made.${
        unsized ? "" : " If Printful lacks an item's print file, put in the one named in the email about this order, at the size given there, before you confirm it."
      }`;
    case "failed":
      return `Printful order #${printful!.id} failed: open it${unsized ? " to see what Printful asks for" : ", fix what Printful asks for, and confirm it again"}.${
        tryFailed ? ` When the shop tried to confirm it: ${tryFailed}` : ""
      }`;
    case "onhold":
      return `Printful put order #${printful!.id} on hold: open it to see why, or ask Printful's support.`;
    case "by-hand":
      return `Printful has no order with this one's reference (${printfulExternalId(order)}), so it is yours to place by hand. The shop can't see orders you place by hand: if you've placed this one, there's nothing more to place.`;
    case "unread":
      return `Look for reference ${printfulExternalId(order)} in Printful. If you've already placed this order by hand, delete any draft with that reference, or there will be two. Otherwise, if it's a draft there, ${unsized ? "leave it as one." : notLookedAt ? SEE_EARLIER_EMAILS : LOOK_THEN_CONFIRM} If it isn't there, place it by hand, unless you already have.`;
    case "unsure":
      return `The shop may be sending this order to Printful right now. Look for reference ${printfulExternalId(order)} there: if it's a draft, ${unsized ? "leave it as one." : notLookedAt ? SEE_EARLIER_EMAILS : LOOK_THEN_CONFIRM} If it isn't there, ${
        entry.stage === "soon" ? "look again tomorrow before you place it by hand" : "place it by hand today, unless you already have"
      }. After you've placed it, delete any draft the shop still makes, or there will be two.`;
    case "unknown":
      return `Printful gives order #${printful!.id} the status "${printful!.status}", which the shop doesn't know. Open it to see whether it needs you.`;
    case "canceled":
      return `Printful order #${printful!.id} is canceled. ${
        isDisputed(entry) ? "If you win the dispute, the buyer has paid and gets nothing. Then place it again or refund them, unless you've already placed it by hand: the shop won't remind you of that." : CANCELED_CHOICE
      }`;
    case "unshipped":
      return `Printful order #${printful!.id} is confirmed, but Printful doesn't show it as shipped yet.`;
    case "refunded":
      return printful!.status === "onhold"
        ? `Printful has order #${printful!.id} on hold, and may still make it once that is settled. Cancel it there, or ask Printful's support to.`
        : `Printful still has order #${printful!.id} (status: ${printful!.status}), and would make and charge for it if you confirmed it. Delete it there.`;
  }
}

/** What the owner should know of the payment before they do what the status line asks. */
function paymentLine({ waits, order: { problem } }: WaitingOrder): string | null {
  // Of a canceled one, dueLine says it.
  if (waits === "canceled" && problem?.kind === "disputed") return null;
  if (problem?.kind === "disputed") return "The buyer has disputed this payment with their bank, so first decide whether you still want it made.";
  if (problem?.kind !== "part-refunded") return null;
  return `${formatAmount(problem.refundedCents)} of the ${formatAmount(problem.paidCents)} paid was refunded, so leave out anything that was cancelled.`;
}

function dueLine(entry: WaitingOrder): string {
  const { waits, stage, actBy, shipBy, promisedBy, arrivesBy } = entry;
  if (waits === "refunded") return "REFUNDED IN FULL: it isn't to be made.";
  if (waits === "unshipped") {
    return stage === "late"
      ? `NOT SHIPPED: the buyer was told to expect it by ${dayWords(promisedBy)}. Write to them with a new date and the choice of a full refund.`
      : `NOT SHIPPED: it had to ship by ${dayWords(shipBy)} to be sure to arrive by ${dayWords(promisedBy)}, in the time the buyer was given. Write to them with a new date and the choice of a full refund.`;
  }
  if (waits === "canceled" && isDisputed(entry)) {
    return "DISPUTED: the buyer has disputed this payment with their bank. Answer that in Stripe, and don't place this again while the dispute is open.";
  }
  const unsized = sizeLine(entry) !== null;
  const act = ACT[waits] && unsized ? SEND_IT : ACT[waits];
  if (!act) return `Last day to ${unsized ? SEND_IT : "confirm it"}, if it still needs that: ${dayWords(actBy)}.`;
  if (stage === "late") {
    const told = lastDayLine(act, entry);
    if (mustRefundUntold(entry)) return `${told} If you didn't write to them about the delay in time, ${waits === "canceled" ? "" : "cancel it and "}refund them in full. If you did, get their yes before you ${act}.`;
    return needsYes(entry) ? `${told} Get their yes before you ${act}.` : `${told} If you ${act} today, it should arrive by ${dayWords(arrivesBy)}. If you've already given them a later date, get their yes first.`;
  }
  return lastDayLine(act, entry);
}

/*
 * The texts for the buyer of a late order follow the FTC's Mail, Internet, or Telephone Order Rule (16 CFR
 * 435.2, read 22 December 2026). A first notice, sent before the time the buyer was given is up, gives a new
 * date and may count silence as a yes (b)(1). After that time, or for any later delay, silence means no: the
 * order is cancelled and refunded unless the buyer agrees (b)(2), (c). The rule counts shipping days, and the
 * shop gives buyers a delivery time, so that is the time these texts go by. A buyer who wasn't told in time has
 * to be refunded without being asked (c)(5): the email says so once the rule's own 30 days are over as well.
 */

/** Whether the time the buyer was given is up, so that they have to agree to wait. */
function needsYes({ promisedBy, today }: Days): boolean {
  return today > promisedBy;
}

/** The day the buyer was to have the order by, in words, once it has passed: then the shop doesn't confirm its draft. */
export function passedPromise(order: Order, today: string = shopToday(new Date())): string | null {
  const days = daysOf(order, today, process.env);
  return needsYes(days) ? dayWords(days.promisedBy) : null;
}

/** The days US law gives a shop to ship in when it names no shipping date (16 CFR 435.2(a)(1)). */
const LEGAL_SHIPPING_DAYS = 30;

/** Whether an order whose buyer wasn't told of the delay in time has to be cancelled and refunded, not asked about. */
function mustRefundUntold(days: Days): boolean {
  return needsYes(days) && Date.parse(days.today) - Date.parse(days.paidDay) > LEGAL_SHIPPING_DAYS * DAY_SECONDS * 1000;
}

type BuyerText = { advice: string; text: string };

/** For a late order: what to know and a text for the buyer, or two while it may be a first delay or a later one. */
function buyerTexts(entry: WaitingOrder): BuyerText[] {
  const { order, waits, actBy, paidDay, arrivesBy, answerBy, arrivesAfterYes } = entry;
  const letter = (...paragraphs: string[]) =>
    [
      "Hi,",
      `Your A-OK order from ${dayWords(paidDay)} (${itemLines(order).join(", ")}) is running late, and we're sorry.`,
      ...paragraphs,
      "A-OK",
    ].join("\n\n");
  const askForYes = letter(
    `If you still want it, please reply to this email by ${dayWords(answerBy)}. It should then reach you by ${dayWords(arrivesAfterYes)}.`,
    "If you'd rather not wait, or we don't hear from you, we'll cancel it and refund you in full."
  );
  const paysAnyway = waits === "unshipped" ? " If Printful has started making it, you still pay Printful after a refund." : "";
  const waitForYes = waits === "unshipped" ? "" : " Don't confirm or place it before they say yes.";
  if (needsYes(entry)) {
    return [
      {
        advice: `${waits === "canceled" ? "Send this only if no other order was placed for it. " : ""}${
          mustRefundUntold(entry)
            ? `It's more than ${LEGAL_SHIPPING_DAYS} days since they paid. If nobody wrote to them about the delay in time, US rules (the FTC's) say to cancel the order and refund them in full, not to ask. Send the text below only if somebody did. Silence`
            : "The time the buyer was given is up, so under US rules (the FTC's) silence"
        } doesn't count as a yes: if they don't agree to wait, refund them in full.${paysAnyway}${waitForYes}`,
        text: askForYes,
      },
    ];
  }
  const trueToday =
    waits === "unshipped"
      ? "The date below allows for Printful starting today. If Printful gives you a sooner one, use that."
      : "The text below is true if you act today, so send it today too.";
  // What the shop can't see. The second letter would cancel such an order while it is being made, so both say it.
  const mayBe = waits === "by-hand" ? "placed by hand" : waits === "unread" || waits === "unsure" ? "confirmed or placed by hand" : null;
  const sendIf =
    waits === "canceled"
      ? `Send this only if you place it again today, or did so after ${dayWords(actBy)} and haven't written to them since, not if you refund it. `
      : mayBe
        ? `Send this only if the order was still waiting today, or was ${mayBe} after ${dayWords(actBy)} and you haven't written to them since. `
        : "";
  const stillOpen = waits === "canceled" ? "no other order was placed for it and " : mayBe ? "the order was still waiting today and " : "";
  return [
    {
      advice: `${sendIf}US rules (the FTC's) expect you to tell a buyer when an order will be late, and to refund them in full if they'd rather not wait. ${trueToday}${paysAnyway}`,
      text: letter(
        `We now expect it to reach you by ${dayWords(arrivesBy)}. If that's fine, there's nothing to do: if we don't hear from you, we'll take it that you're happy to wait.`,
        "If you'd rather not wait, just reply to this email and we'll cancel it and refund you in full."
      ),
    },
    {
      advice: `Only if ${stillOpen}you've already given this buyer a later date: then silence no longer counts as a yes, so send this instead.${waitForYes}`,
      text: askForYes,
    },
  ];
}

function itemLines(order: Order): string[] {
  return order.items.map((item) => `${item.quantity} × ${item.name}`);
}

const plural = (count: number) => `${count} paid A-OK order${count === 1 ? "" : "s"}`;

function urgency({ stage, actBy }: WaitingOrder): string {
  if (stage === "late") return "Late";
  return stage === "last-day" ? "Today is the last day" : `Due by ${dayWords(actBy)}`;
}

/** The email about these orders, those waiting for the owner first, then by day. `unreadWhy` is why Printful couldn't be read, if it couldn't. */
function waitingEmail(waiting: WaitingOrder[], unreadWhy: string | null): OwnerEmail {
  const toDo = waiting.filter(({ waits }) => waits !== "unshipped").sort((a, b) => a.actBy.localeCompare(b.actBy));
  const unshipped = waiting.filter(({ waits }) => waits === "unshipped").sort((a, b) => a.actBy.localeCompare(b.actBy));
  const sorted = [...toDo, ...unshipped];

  const headings: string[] = [];
  const intro: string[] = [];
  let subject = `Not shipped in time: ${plural(unshipped.length)}${disputeNote(unshipped)}`;
  if (toDo.length > 0) {
    // The first that surely waits for the owner says how urgent it is.
    const first = toDo.find(actFor);
    // With Printful unread none surely does: each may be confirmed, shipped or placed by hand by now, and nothing the
    // shop keeps tells it so. So its title says "late" only of an order that isn't confirmed yet.
    const mayBeLate = unreadWhy !== null && toDo[0].stage !== "soon";
    subject = first
      ? `${urgency(first)}: ${plural(toDo.length)} waiting for you`
      : mayBeLate
        ? `${urgency(toDo[0])} if not confirmed yet: check Printful yourself for ${plural(toDo.length)}`
        : `Check Printful yourself: ${plural(toDo.length)}`;
    const note = `${titleNote(toDo, ({ waits }) => waits === "canceled", "canceled at Printful")}${disputeNote(toDo)}${dontConfirmYet(toDo)}`;
    subject += note;
    if (unshipped.length > 0) subject += `, and ${unshipped.length} not shipped in time${disputeNote(unshipped)}`;
    const what = unreadWhy !== null ? "to check: the shop can't read Printful" : first ? "still waiting for you" : "to check in Printful";
    headings.push(`${plural(toDo.length)} ${what}${note}`);
    intro.push(
      unreadWhy === null
        ? "The email sent when an order is paid has its address, and its print files unless they're named below. If you never got it, the payment in Stripe has the address."
        : `Please check these in Printful yourself. The shop tries again every day, but names each order again only when it gets more urgent. Why it couldn't read Printful: ${unreadWhy}`
    );
  }
  if (unshipped.length > 0) headings.push(`${plural(unshipped.length)} not shipped in time${disputeNote(unshipped)}`);
  const heading = headings.join(", and ");

  const blocks = sorted.map((entry) => {
    const { order, printful } = entry;
    const buyer = order.shippingName || order.customerName;
    const payment = paymentDashboardUrl(order);
    return {
      title: `${order.express ? "EXPRESS. " : ""}Paid ${dayWords(entry.paidDay)}${buyer ? ` by ${buyer}` : ""}`,
      items: itemLines(order),
      // These come before the last day, so that it isn't followed first.
      warnings: [
        entry.waits === "canceled"
          ? `CANCELED AT PRINTFUL: nothing is being made for this order, and the buyer hasn't been refunded in full.${isDisputed(entry) ? "" : ` ${CANCELED_LOOK_FIRST}`}`
          : null,
        ...separateLines(entry),
        paymentLine(entry),
        sizeLine(entry),
      ].filter((line) => line !== null),
      due: dueLine(entry),
      status: [
        sizeLine(entry) === null && mayBeToDo(entry) ? embroideryLine(order, false) : null,
        statusLine(entry),
      ]
        .filter(Boolean)
        .join(" "),
      printFiles: needsPrintFiles(entry) ? order.items.map((item) => itemPrintFiles(item)) : [],
      links: [
        ...(printful ? [{ label: "Open it in Printful", url: printful.url }] : []),
        ...(payment ? [{ label: "Payment in Stripe", url: payment }] : []),
      ],
      texts: entry.waits === "unshipped" || (entry.stage === "late" && (actFor(entry) || unreadWhy !== null)) ? buyerTexts(entry) : [],
      email: order.customerEmail,
    };
  });

  const text = [
    heading,
    ...intro,
    ...blocks.map((block) =>
      [
        block.title,
        ...block.items.map((item) => `- ${item}`),
        ...block.warnings,
        block.due,
        block.status,
        ...printFilesText(block.printFiles, "full"),
        ...block.links.map(({ label, url }) => `${label}: ${url}`),
        ...block.texts.flatMap(({ advice, text }) => ["", advice, `To: ${block.email || "(no email on the order)"}`, "", text]),
      ].join("\n")
    ),
  ].join("\n\n");

  const textHtml = (email: string, { advice, text }: BuyerText) => {
    const mail = `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent("Your A-OK order is running late")}&body=${encodeURIComponent(text)}`;
    return `<p>${escapeHtml(advice)}</p>
      <blockquote style="margin: 0 0 1em; padding: 8px 12px; border-left: 3px solid #111; background: #f4f4f4; white-space: pre-wrap;">${escapeHtml(text)}</blockquote>
      <p>${email ? `<a href="${escapeHtml(mail)}">Write this to ${escapeHtml(email)}</a>` : "The order has no email for the buyer."}</p>`;
  };
  const html = `
    <div style="font-family: Arial, sans-serif; color: #111; line-height: 1.5;">
      <h1 style="font-size: 20px;">${escapeHtml(heading)}</h1>
      ${intro.map((line) => `<p>${escapeHtml(line)}</p>`).join("")}
      ${blocks
        .map(
          (block) => `<h2 style="font-size: 16px; margin-top: 24px;">${escapeHtml(block.title)}</h2>
      <ul>${block.items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>${block.warnings.map((line) => `\n      <p><strong>${escapeHtml(line)}</strong></p>`).join("")}
      <p><strong>${escapeHtml(block.due)}</strong></p>
      <p>${escapeHtml(block.status)}</p>
      ${printFilesHtml(block.printFiles, "full")}
      <p>${block.links.map(({ label, url }) => `<a href="${escapeHtml(url)}">${escapeHtml(label)}</a>`).join(" · ")}</p>
      ${block.texts.map((text) => textHtml(block.email, text)).join("")}`
        )
        .join("")}
    </div>
  `;
  return { subject, text, html };
}

/** When Stripe can't be read, the shop knows of no order to name. */
function stripeUnreadEmail(autoConfirm: boolean): OwnerEmail {
  const lines = [
    "The shop couldn't read your paid orders from Stripe today, so it can't tell whether any is waiting for you.",
    `Please look in Printful for drafts to confirm.${
      autoConfirm
        ? " For each, check the earlier emails about that order first, and don't confirm it if one says to wait or that something is wrong."
        : " Before you confirm one, see that each item shows its picture, and that the email about that order doesn't say to wait."
    } The shop tries again every day, and won't write about this again for a week.`,
  ];
  return {
    subject: "The shop couldn't check for waiting A-OK orders",
    text: lines.join("\n\n"),
    html: `<div style="font-family: Arial, sans-serif; color: #111; line-height: 1.5;">${lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("")}</div>`,
  };
}

/**
 * Emails the owner, at the order alerts' address alone, once a day on each subject: Resend remembers the day's
 * key for 24 hours and refuses a different email with it, which gives false here. A second try, for a
 * failure or no answer, sends the same email with the same key, so Resend never sends it twice.
 */
async function sendToOwner(email: OwnerEmail, today: string, about: "waiting-orders" | "printful-key" = "waiting-orders"): Promise<boolean> {
  const missing = missingOwnerEmailSettings();
  if (missing.length > 0) throw new Error(`Email to the owner (${about}) not sent: ${missing.join(" and ")} must be set`);
  const send = () => inTime("Sending the email", LIMIT_MS.email, sendWithResend(email, `${about}-${today}`));
  return send().catch(send);
}

async function sendWithResend(email: OwnerEmail, idempotencyKey: string): Promise<boolean> {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({
      from: process.env.ORDER_EMAIL_FROM || "A-OK <orders@a-ok.ai>",
      to: ownerEmailRecipients(),
      ...email,
    }),
  });
  if (response.status === 409) return false;
  if (!response.ok) throw new Error(`Resend answered ${response.status}`);
  return true;
}

/* ------------------------------------------------------------------ the daily run */

export type WaitingOutcome = { waiting: number; emailed: boolean };

/**
 * The key that remembers an order was named at this stage, or null for one named every day (see the top).
 * One the shop is unsure about is named again the next day, when it knows.
 */
function toldKey(entry: WaitingOrder): string | null {
  const { order, waits, printful } = entry;
  let stage: string = entry.stage;
  if (waits === "canceled" && entry.today >= entry.shipBy) stage = needsYes(entry) ? "time-up" : "last-day-to-ship";
  const everyDay = waits === "draft" || waits === "failed" || waits === "onhold" || waits === "unsure" || waits === "refunded";
  if (everyDay) return null;
  const what = waits === "unknown" ? `status-${printful!.status}` : waits === "canceled" && isDisputed(entry) ? "canceled-disputed" : waits;
  return `waiting-order:${order.sessionId}:${what}:${stage}`;
}

/** Whether today's email should name this order. Unknown (no Redis, or Redis down) counts as yes. */
async function isNews(entry: WaitingOrder): Promise<boolean> {
  const key = toldKey(entry);
  return key === null || !(await inTime("Redis", LIMIT_MS.redis, hasRunOnce(key)).catch(() => false));
}

/** Why the shop's own try to confirm this order didn't work, or null when there was none or Redis can't say. */
const readWhyTryFailed = (order: Order) => inTime("Redis", LIMIT_MS.redis, whyTryFailed(order)).catch(() => null);

/** Whether an email has said that the shop was retrying this order. Unknown (no Redis, or Redis down) counts as no. */
const readToldRetrying = async ({ order }: WaitingOrder): Promise<boolean> =>
  (await inTime("Redis", LIMIT_MS.redis, hasRunOnce(printfulRetryingKey(order))).catch(() => false)) === true;

/** Whether the email tells the owner to place this order by hand, or to if it isn't at Printful. */
const asksToPlace = ({ waits }: WaitingOrder) => waits === "by-hand" || waits === "unread";

/**
 * Before the email asks the owner to place this order by hand: takes the lock the webhook sends it to
 * Printful under, looks once more whether it is there, and records the hand-off. The lock is handed to
 * `hold`, to be released after the email. Gives the order as it now stands, "unsure" when the webhook is at it this
 * very moment or the shop can't tell, or null when nothing is left to do.
 */
async function claimForOwner(
  entry: WaitingOrder,
  settings: PrintfulSettings,
  hold: (release: () => Promise<void>) => void
): Promise<WaitingOrder | null> {
  const claim = async () => {
    hold(await takeLock(printfulLockKey(entry.order), LOCK_SECONDS));
    const handOff = async () => {
      await runOnce(printfulHandOffKey(entry.order), async () => {});
      return entry;
    };
    if (entry.waits === "unread") return handOff();
    const externalId = printfulExternalId(entry.order);
    const found = await findPrintfulOrder(externalId, settings);
    if (!found) return handOff();
    const waits = waitsFor(new Map([[externalId, asListed(found)]]), entry.order, entry);
    return waits && { ...entry, ...waits };
  };
  try {
    return await inTime("Making sure of an order", LIMIT_MS.claim, claim());
  } catch (error) {
    console.error("Waiting orders:", orderTextForLog(maskPrintfulSecrets(errorForLog(error), settings, entry.order.giftMessage), entry.order));
    return { ...entry, waits: "unsure" };
  }
}

/** Remembers what the email that went out said. If this fails, the order is named again tomorrow. */
async function recordTold(entry: WaitingOrder): Promise<void> {
  // Done before the email if the shop has a Printful key (claimForOwner). Without one, this counts once it gets one.
  if (asksToPlace(entry)) await runOnce(printfulHandOffKey(entry.order), async () => {});
  const key = toldKey(entry);
  if (key) await runOnce(key, async () => {});
}

/** Waits for all of these Redis steps together, and only logs what fails or takes too long. */
async function settleInTime(steps: Array<Promise<void>>): Promise<void> {
  const logged = steps.map((step) => step.catch((error) => console.error("Waiting orders:", errorForLog(error))));
  await inTime("Redis", LIMIT_MS.redis, Promise.all(logged)).catch((error) => console.error("Waiting orders:", errorForLog(error)));
}

/**
 * The shop's own look at the drafts it made with automatic confirming on, one after another, each under the lock the webhook
 * sends it to Printful under. A confirmed one gets its new status in `inPrintful`. Gives what the others led
 * to, by session: one that is the owner's by now is only looked at, so that the email can say what is wrong with it.
 * One it has no time for, or can't look at, waits for tomorrow's run. `owners` are the ones it can't say
 * anything of but that it won't confirm them: their payment has a problem, or they were never the shop's.
 */
async function lookAtDrafts(
  orders: PaidOrder[],
  inPrintful: Map<string, ListedPrintfulOrder>,
  settings: PrintfulSettings,
  stripe: Stripe,
  now: Date
): Promise<{ left: Map<string, DraftCheck>; owners: Set<string> }> {
  const left = new Map<string, DraftCheck>();
  const owners = new Set<string>();
  const deadline = Date.now() + LIMIT_MS.drafts;
  // This day's reminder is the one being written, so it doesn't count against the drafts seen here. But one made
  // since its hours began wasn't there for an earlier run today, which may have asked for the order.
  const { from, until } = reminderHours(now);
  const beforeThisOne = new Date(from.getTime() - 1);
  for (const order of orders) {
    const externalId = printfulExternalId(order);
    const listed = inPrintful.get(externalId);
    if (listed?.status !== "draft") continue;
    if (order.problem) owners.add(order.sessionId);
    const isNewToday = listed.created !== undefined && listed.created * 1000 >= from.getTime();
    const mayHaveAsked = (since: Date) => reminderMayHaveAsked(order, since, isNewToday ? now : beforeThisOne);
    let release = async () => {};
    let isShops = false;
    const look = async () => {
      await extendClaim(order, { mayHaveAsked }, until);
      if (order.problem) return;
      isShops = await isShopsDraft(order, { mayHaveAsked });
      release = await takeLock(printfulLockKey(order), LOCK_SECONDS);
      const looked = await draftCheck(order, {
        settings,
        looks: 1,
        paymentProblem: () => paymentProblem(stripe, order.paymentIntentId),
        passedPromise: passedPromise(order, shopToday(now)),
        mayHaveAsked,
      }).look(
        { ...listed, external_id: externalId },
        (end) => (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(Math.max(0, Math.min(LIMIT_MS.printful, end - Date.now()))) }),
        deadline
      );
      inPrintful.set(externalId, { ...listed, status: looked.status });
      if (looked.status !== "draft") return;
      if (looked.check) left.set(order.sessionId, looked.check);
      // The shop never said it would look at this one, as before automatic confirming was on.
      else owners.add(order.sessionId);
    };
    try {
      await inTime("Looking at a draft", Math.max(0, deadline - Date.now()), look());
    } catch (error) {
      console.error("Waiting orders:", orderTextForLog(maskPrintfulSecrets(errorForLog(error), settings, order.giftMessage), order));
      if (isShops) left.set(order.sessionId, { kind: "later", why: "the shop couldn't finish looking at it" });
    } finally {
      await settleInTime([release()]);
    }
  }
  return { left, owners };
}

/** Without a key the shop can't look either: an order it sent while it had one may be there. */
async function readPrintful(orders: Order[], settings: PrintfulSettings): Promise<Map<string, ListedPrintfulOrder>> {
  if (!settings.token) throw new Error("PRINTFUL_API_TOKEN isn't set");
  return findPrintfulOrders(orders.map(printfulExternalId), settings);
}

/** One look at every paid order, and the email about those that need the owner. Throws when the email can't be sent. */
export async function remindOwnerOfWaitingOrders(
  now: Date = new Date(),
  stripe: Stripe | null = getStripeClient()
): Promise<WaitingOutcome> {
  const today = shopToday(now);
  const settings = printfulSettings();

  let paid: PaidOrder[];
  try {
    if (!stripe) throw new Error("STRIPE_SECRET_KEY isn't set");
    const since = new Date(now.getTime() - REMIND_FOR_DAYS * DAY_SECONDS * 1000);
    paid = await inTime("Reading Stripe", LIMIT_MS.stripe, paidOrders(stripe, since));
  } catch (error) {
    console.error("Waiting orders: Stripe couldn't be read:", errorForLog(error));
    const key = "waiting-orders-stripe-unread";
    if (!(await inTime("Redis", LIMIT_MS.redis, takeRateLimit(key, 1, 7 * DAY_SECONDS)).catch(() => true))) return { waiting: 0, emailed: false };
    let emailed = false;
    try {
      emailed = await sendToOwner(stripeUnreadEmail(settings.autoConfirm), today);
      return { waiting: 0, emailed };
    } finally {
      // Not sent, or refused as today's email had already gone out: the week's one notice is still to come.
      if (!emailed) await settleInTime([releaseRateLimit(key)]);
    }
  }

  // An order paid today is looked at only for a draft the shop is to confirm itself.
  const dated = paid
    .filter((order) => planPrintfulOrder(order, settings).kind !== "nothing-to-ship")
    .map((order) => ({ order, ...daysOf(order, today, process.env) }))
    .filter((entry) => settings.autoConfirm || isDue(entry));
  if (dated.length === 0) return { waiting: 0, emailed: false };

  let inPrintful: Map<string, ListedPrintfulOrder> | null = null;
  let unreadWhy: string | null = null;
  try {
    inPrintful = await inTime("Reading Printful", LIMIT_MS.printful, readPrintful(dated.map(({ order }) => order), settings));
  } catch (error) {
    unreadWhy = maskEmails(maskPrintfulSecrets((error as Error).message, settings));
    console.error("Waiting orders: Printful couldn't be read:", dated.reduce((text, { order }) => orderTextForLog(text, order), unreadWhy));
  }

  const looks =
    settings.autoConfirm && inPrintful && stripe
      ? await lookAtDrafts(dated.map(({ order }) => order), inPrintful, settings, stripe, now)
      : null;
  const waiting = dated.flatMap((entry): WaitingOrder[] => {
    const { sessionId } = entry.order;
    const check = looks?.left.get(sessionId);
    const waits = check || isDue(entry) ? waitsFor(inPrintful, entry.order, entry) : null;
    return waits ? [{ ...entry, ...waits, check, notLookedAt: settings.autoConfirm && !check, isOwners: looks?.owners.has(sessionId) ?? false }] : [];
  });
  const [isNew, triesFailed, toldRetrying] = await Promise.all([
    Promise.all(waiting.map(isNews)),
    Promise.all(waiting.map(({ order, waits }) => (settings.autoConfirm && waits === "failed" ? readWhyTryFailed(order) : null))),
    Promise.all(waiting.map(readToldRetrying)),
  ]);
  const news = waiting.map((entry, i) => ({ ...entry, tryFailed: triesFailed[i], toldRetrying: toldRetrying[i] })).filter((_, i) => isNew[i]);

  const held: Array<() => Promise<void>> = [];
  try {
    const claimed = await Promise.all(
      news.map((entry) =>
        // Without a Printful key, the webhook sends nothing there either.
        asksToPlace(entry) && settings.token ? claimForOwner(entry, settings, (release) => held.push(release)) : entry
      )
    );
    const told = claimed.filter((entry) => entry !== null);
    if (told.length === 0) return { waiting: waiting.length, emailed: false };

    const emailed = await sendToOwner(waitingEmail(told, unreadWhy), today);
    if (emailed) await settleInTime(told.map(recordTold));
    return { waiting: waiting.length, emailed };
  } finally {
    if (held.length > 0) await settleInTime(held.map((release) => release()));
  }
}

/**
 * Asks Printful whether it still takes the shop's key, and emails the owner if it refuses it: once a week at most
 * for the same key. Without the key or Redis the shop sends Printful nothing, so there is nothing to ask. Never throws.
 */
async function warnOfRefusedKey(now: Date): Promise<void> {
  const settings = printfulSettings();
  if (!settings.token || !settings.redis) return;
  try {
    const check = await inTime("Asking Printful about the key", LIMIT_MS.key, checkPrintfulKey(settings, LIMIT_MS.key));
    console.log(printfulKeyLine(check));
    if (check.kind !== "refused") return;
    const key = `printful-key-refused:${printfulKeyName(settings.token)}`;
    // A Redis that hangs may still count this one later, so the owner is told now and not in a week.
    if (!(await inTime("Redis", LIMIT_MS.redis, takeRateLimit(key, 1, 7 * DAY_SECONDS)).catch(() => true))) return;
    let emailed = false;
    try {
      emailed = await sendToOwner(refusedKeyEmail(), shopToday(now), "printful-key");
    } finally {
      if (!emailed) await settleInTime([releaseRateLimit(key)]);
    }
  } catch (error) {
    console.error("Printful key check failed:", errorForLog(error));
  }
}

/**
 * What the daily address does, whoever calls it (see the top). Never throws, and says nothing back: the
 * logs, which hold counts only, say how it went. Preview builds, which share the shop's keys, do nothing.
 */
export async function runDailyReminder(now: Date = new Date(), stripe: Stripe | null = getStripeClient()): Promise<void> {
  if (process.env.VERCEL_ENV === "preview" || !REMINDER_HOURS_UTC.includes(now.getUTCHours())) return;
  try {
    // A Redis that hangs must not cost the owner the email; one that fails is counted on this server instead.
    const mayRun = takeRateLimit(`waiting-orders-run:${shopToday(now)}`, RUNS_A_DAY, DAY_SECONDS);
    if (!(await inTime("Redis", LIMIT_MS.redis, mayRun).catch(() => true))) return;
    // Both are waited for, whatever becomes of the other: once this returns, the server may stop.
    const [reminded] = await Promise.allSettled([remindOwnerOfWaitingOrders(now, stripe), warnOfRefusedKey(now)]);
    if (reminded.status === "rejected") throw reminded.reason;
    const { waiting, emailed } = reminded.value;
    console.log(`Waiting orders: ${waiting} to tell the owner of, ${emailed ? "email sent" : "no email sent"}`);
  } catch (error) {
    console.error("Waiting orders check failed:", errorForLog(error));
  }
}
