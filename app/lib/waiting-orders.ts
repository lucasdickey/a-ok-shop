import type Stripe from "stripe";
import { addWorkingDays } from "@/app/lib/business-days";
import { findCatalogVariant } from "@/app/lib/catalog";
import { shopToday } from "@/app/lib/christmas-delivery";
import { EXPRESS_BUSINESS_DAYS, longestBusinessDays } from "@/app/lib/delivery-time";
import { isEuropeCountry } from "@/app/lib/europe";
import { isRefundedOrCancelled } from "@/app/lib/gift-card";
import { isGiftCardSession } from "@/app/lib/gift-code";
import { hasRunOnce, releaseRateLimit, runOnce, takeRateLimit } from "@/app/lib/kv";
import { errorForLog, maskEmails } from "@/app/lib/log-safe";
import { agentItemsFromMetadata } from "@/app/lib/mpp-items-metadata";
import {
  dayWords,
  escapeHtml,
  listAllLineItems,
  missingOwnerEmailSettings,
  ownerEmailRecipients,
  paymentDashboardUrl,
  toOrder,
  type Order,
  type OwnerEmail,
} from "@/app/lib/paid-orders";
import { orderPlacingDays } from "@/app/lib/placing-days";
import {
  findPrintfulOrders,
  maskPrintfulSecrets,
  planPrintfulOrder,
  printfulExternalId,
  printfulSettings,
  type ListedPrintfulOrder,
  type PrintfulSettings,
} from "@/app/lib/printful";
import { getStripeClient } from "@/app/lib/stripe-client";

/*
 * The owner's daily reminder (app/api/orders/waiting/route.ts), about two kinds of paid order:
 *   - Waiting for the owner: a Printful draft, an order Printful stopped, or one to place by hand. The
 *     webhook emails the owner once per order, and if that email is missed, nobody notices.
 *   - Confirmed, but not shipped by the day it had to be to arrive in the time the buyer was given.
 * Once a day this compares Stripe's paid orders with Printful's and emails the owner, at the order alerts'
 * address, from a business day after payment. For a late order it adds a text the owner can send the buyer.
 * It only reads Stripe and Printful, and never writes to a buyer.
 *
 * How often: an order seen waiting in Printful is in every day's email until it is confirmed, cancelled or
 * refunded, or REMIND_FOR_DAYS pass. The shop can't see an order the owner placed by hand, nor any while
 * Printful can't be read, and the owner can't hurry one that is being made: those are named once per stage.
 *
 * Anyone may call the address (CRON_SECRET is optional), so runDailyReminder leaves a stranger nothing to
 * gain: it acts only in the hours Vercel calls it, RUNS_A_DAY times at most, and sends one email a day.
 */

/** Paid orders older than this, in calendar days, are no longer looked at. */
const REMIND_FOR_DAYS = 60;
const DAY_SECONDS = 86_400;
/** So a Stripe that hangs still leaves time to tell the owner (the route's maxDuration is 60 s). */
const STRIPE_LIMITS = { timeout: 8_000, maxNetworkRetries: 1 };
/** The FTC's line between a delay a silent buyer agrees to and one they don't, in calendar days. */
const SILENCE_AGREES_DAYS = 30;

/**
 * The slowest Printful makes an order (its times are in delivery-time.ts, by EXPRESS_BUSINESS_DAYS). So of
 * the time the buyer is given, what is left after placing it and these days is the slowest shipping.
 */
const MAKING_BUSINESS_DAYS = 5;

/**
 * The hours, in UTC, a call does anything: from vercel.json's hour, in which Vercel may call at any
 * minute, to the end of the next. By then it is morning in New York, well past the hours the webhook
 * keeps retrying an order paid the day before.
 */
export const REMINDER_HOURS_UTC: readonly number[] = [14, 15];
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

/** Live orders paid since `since` and not refunded in full: the ones the webhook hands on, gift cards left out. */
async function paidOrders(stripe: Stripe, since: Date): Promise<Order[]> {
  const created = { gte: Math.floor(since.getTime() / 1000) };
  const orders: Order[] = [];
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
    if (isRefundedOrCancelled(session.payment_intent)) continue;
    orders.push(toOrder(session, await listAllLineItems(stripe, session.id)));
  }
  const payments = stripe.paymentIntents.list({ created, limit: 100, expand: ["data.latest_charge"] }, STRIPE_LIMITS);
  for await (const payment of payments) {
    if (!payment.livemode || payment.status !== "succeeded" || payment.metadata?.source !== "mpp-agent") continue;
    if (!isRefundedOrCancelled(payment)) orders.push(agentOrder(payment));
  }
  return orders;
}

/* ------------------------------------------------------------------ what waits, and until when */

/** What an order waits for: Printful's own status, "by-hand" when Printful has no such order, "unread" when it can't be read, "unshipped" when it is confirmed and should have shipped. */
type Waits = "draft" | "failed" | "onhold" | "by-hand" | "unread" | "unshipped";
type Stage = "soon" | "last-day" | "late";

type Days = {
  paidDay: string;
  /** The last day to confirm or place it for the buyer to have it in the time they were given. */
  actBy: string;
  /** The last day it can ship and still arrive in that time by Printful's slowest shipping. */
  shipBy: string;
  /** The end of the delivery time the buyer was given. */
  promisedBy: string;
  /** When it would arrive at the latest if Printful starts on it today. */
  arrivesBy: string;
};

type WaitingOrder = Days & { order: Order; waits: Waits; printful?: ListedPrintfulOrder; stage: Stage };

/** The order's days, or null while it is less than a business day old. */
function daysOf(order: Order, today: string, env: Env): Days | null {
  const paidDay = shopToday(order.createdAt);
  if (today < addWorkingDays(paidDay, 1)) return null;

  const country = order.shippingAddress?.country?.toUpperCase();
  const slowest = order.express
    ? EXPRESS_BUSINESS_DAYS.slowest
    : longestBusinessDays(country === "CA" || isEuropeCountry(country) ? country : "US", 0);
  const actBy = addWorkingDays(paidDay, orderPlacingDays(order, env));
  return {
    paidDay,
    actBy,
    shipBy: addWorkingDays(actBy, MAKING_BUSINESS_DAYS),
    promisedBy: addWorkingDays(actBy, slowest),
    arrivesBy: addWorkingDays(today, slowest),
  };
}

/** Printful's statuses for an order that is confirmed, with nothing shipped yet. */
const UNSHIPPED = new Set(["inreview", "pending", "inprocess"]);

/**
 * What an order waits for today and how urgent it is, or null when there is nothing to tell the owner.
 * `inPrintful` is null when Printful can't be read: then only orders the buyer may still be expecting count,
 * as most older ones will have arrived.
 */
function waitsFor(
  inPrintful: Map<string, ListedPrintfulOrder> | null,
  order: Order,
  days: Days,
  today: string
): Pick<WaitingOrder, "waits" | "stage" | "printful"> | null {
  const stage: Stage = today < days.actBy ? "soon" : today === days.actBy ? "last-day" : "late";
  if (!inPrintful) return today <= days.promisedBy ? { waits: "unread", stage } : null;
  const printful = inPrintful.get(printfulExternalId(order));
  if (!printful) return { waits: "by-hand", stage };
  const { status } = printful;
  if (status === "draft" || status === "failed" || status === "onhold") return { waits: status, stage, printful };
  if (!UNSHIPPED.has(status) || today <= days.shipBy) return null;
  return { waits: "unshipped", stage: today <= days.promisedBy ? "soon" : "late", printful };
}

/* ------------------------------------------------------------------ the email */

/** What the owner does about each kind, for the sentences with dates. */
const ACT: Readonly<Record<Exclude<Waits, "unshipped" | "unread">, string>> = {
  draft: "confirm it",
  failed: "fix it",
  onhold: "sort it out",
  "by-hand": "place it",
};

function statusLine({ order, waits, printful }: WaitingOrder): string {
  switch (waits) {
    case "draft":
      return `Printful draft #${printful!.id}: not confirmed yet, so it isn't being made.`;
    case "failed":
      return `Printful order #${printful!.id} failed: open it, fix what Printful asks for, and confirm it again.`;
    case "onhold":
      return `Printful put order #${printful!.id} on hold: open it to see why, or ask Printful's support.`;
    case "by-hand":
      return `Printful has no order with this one's reference (${printfulExternalId(order)}), so it is yours to place by hand. The shop can't see orders you place by hand: if you've placed this one, there's nothing to do.`;
    case "unread":
      return `Look for reference ${printfulExternalId(order)} in Printful. If it's a draft there, confirm it. If it isn't there, place it by hand, unless you already have.`;
    case "unshipped":
      return `Printful order #${printful!.id} is confirmed, but Printful doesn't show it as shipped yet.`;
  }
}

function dueLine({ waits, stage, actBy, shipBy, promisedBy, arrivesBy }: WaitingOrder): string {
  if (waits === "unshipped") {
    return stage === "late"
      ? `NOT SHIPPED: the buyer was told to expect it by ${dayWords(promisedBy)}. Write to them with a new date, or offer a full refund.`
      : `NOT SHIPPED: it had to ship by ${dayWords(shipBy)} to be sure to arrive by ${dayWords(promisedBy)}, in the time the buyer was given. Write to them with a new date, or offer a full refund.`;
  }
  if (waits === "unread") return `Last day to confirm it, if you haven't: ${dayWords(actBy)}.`;
  const act = ACT[waits];
  if (stage === "late") {
    return `LATE: the last day to ${act} in time was ${dayWords(actBy)}. The buyer was told to expect it by ${dayWords(promisedBy)}. If you ${act} today, it should arrive by ${dayWords(arrivesBy)}.`;
  }
  const day = stage === "last-day" ? `today, ${dayWords(actBy)}` : dayWords(actBy);
  return `Last day to ${act}: ${day}. Then it should still arrive by ${dayWords(promisedBy)}, in the time the buyer was given.`;
}

/**
 * For a late order: what to know, and a text for the buyer. The FTC's rule on orders that ship late wants
 * a new date, the choice of a full refund, and what silence means, which turns round after 30 days.
 */
function buyerNote({ order, waits, paidDay, promisedBy, arrivesBy }: WaitingOrder): { advice: string; text: string } {
  const delay = (Date.parse(arrivesBy) - Date.parse(promisedBy)) / (DAY_SECONDS * 1000);
  const silenceAgrees = delay <= SILENCE_AGREES_DAYS;
  const advice =
    "US rules (the FTC's) expect you to tell a buyer when an order will be late, and to refund them in full if they'd rather not wait. " +
    (!silenceAgrees
      ? "This one will be over 30 days late, so don't go on without the buyer's yes: no answer means a refund."
      : waits === "unshipped"
        ? "The date below allows for Printful starting today. If Printful gives you a sooner one, use that."
        : "The text below is true if you act today, so send it today too.") +
    (waits === "unshipped" ? " If Printful has started making it, you still pay Printful after a refund." : "");
  const text = [
    "Hi,",
    `Your A-OK order from ${dayWords(paidDay)} (${itemLines(order).join(", ")}) is running late, and we're sorry.`,
    ...(silenceAgrees
      ? [
          `We now expect it to reach you by ${dayWords(arrivesBy)}. If that's fine, there's nothing to do: if we don't hear from you, we'll take it that you're happy to wait.`,
          "If you'd rather not wait, just reply to this email and we'll cancel it and refund you in full.",
        ]
      : [
          "If you still want it, just reply to this email. We'll send it then, and tell you when to expect it.",
          "If you'd rather not wait, or we don't hear from you, we'll cancel it and refund you in full.",
        ]),
    "A-OK",
  ].join("\n\n");
  return { advice, text };
}

function itemLines(order: Order): string[] {
  return order.items.map((item) => `${item.quantity} × ${item.name}`);
}

const plural = (count: number) => `${count} paid A-OK order${count === 1 ? "" : "s"}`;

/** The email about these orders, those waiting for the owner first, then by day. `unreadWhy` is why Printful couldn't be read, if it couldn't. */
function waitingEmail(waiting: WaitingOrder[], unreadWhy: string | null): OwnerEmail {
  const toDo = waiting.filter(({ waits }) => waits !== "unshipped").sort((a, b) => a.actBy.localeCompare(b.actBy));
  const unshipped = waiting.filter(({ waits }) => waits === "unshipped").sort((a, b) => a.actBy.localeCompare(b.actBy));
  const sorted = [...toDo, ...unshipped];

  const headings: string[] = [];
  const intro: string[] = [];
  let subject = `Not shipped in time: ${plural(unshipped.length)}`;
  if (toDo.length > 0) {
    const { stage, actBy } = toDo[0];
    const due = stage === "late" ? "Late" : stage === "last-day" ? "Today is the last day" : `Due by ${dayWords(actBy)}`;
    subject = unreadWhy === null ? `${due}: ${plural(toDo.length)} waiting for you` : `Check Printful yourself: ${plural(toDo.length)}`;
    if (unshipped.length > 0) subject += `, and ${unshipped.length} not shipped in time`;
    headings.push(unreadWhy === null ? `${plural(toDo.length)} still waiting for you` : `${plural(toDo.length)} to check: the shop can't read Printful`);
    intro.push(
      unreadWhy === null
        ? "The email sent when each was paid has its address and print files."
        : `Please check these in Printful yourself. The shop tries again every day, but names each order again only when it gets more urgent. Why it couldn't read Printful: ${unreadWhy}`
    );
  }
  if (unshipped.length > 0) headings.push(`${plural(unshipped.length)} not shipped in time`);
  const heading = headings.join(", and ");

  const blocks = sorted.map((entry) => {
    const { order, printful } = entry;
    const buyer = order.shippingName || order.customerName;
    const payment = paymentDashboardUrl(order);
    return {
      title: `${order.express ? "EXPRESS. " : ""}Paid ${dayWords(entry.paidDay)}${buyer ? ` by ${buyer}` : ""}`,
      items: itemLines(order),
      due: dueLine(entry),
      status: statusLine(entry),
      links: [
        ...(printful ? [{ label: "Open it in Printful", url: printful.url }] : []),
        ...(payment ? [{ label: "Payment in Stripe", url: payment }] : []),
      ],
      note: entry.waits === "unshipped" || (entry.stage === "late" && entry.waits !== "unread") ? buyerNote(entry) : null,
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
        block.due,
        block.status,
        ...block.links.map(({ label, url }) => `${label}: ${url}`),
        ...(block.note ? ["", block.note.advice, `To: ${block.email || "(no email on the order)"}`, "", block.note.text] : []),
      ].join("\n")
    ),
  ].join("\n\n");

  const noteHtml = ({ note, email }: (typeof blocks)[number]) => {
    if (!note) return "";
    const mail = `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent("Your A-OK order is running late")}&body=${encodeURIComponent(note.text)}`;
    return `<p>${escapeHtml(note.advice)}</p>
      <blockquote style="margin: 0 0 1em; padding: 8px 12px; border-left: 3px solid #111; background: #f4f4f4; white-space: pre-wrap;">${escapeHtml(note.text)}</blockquote>
      <p>${email ? `<a href="${escapeHtml(mail)}">Write this to ${escapeHtml(email)}</a>` : "The order has no email for the buyer."}</p>`;
  };
  const html = `
    <div style="font-family: Arial, sans-serif; color: #111; line-height: 1.5;">
      <h1 style="font-size: 20px;">${escapeHtml(heading)}</h1>
      ${intro.map((line) => `<p>${escapeHtml(line)}</p>`).join("")}
      ${blocks
        .map(
          (block) => `<h2 style="font-size: 16px; margin-top: 24px;">${escapeHtml(block.title)}</h2>
      <ul>${block.items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>
      <p><strong>${escapeHtml(block.due)}</strong></p>
      <p>${escapeHtml(block.status)}</p>
      <p>${block.links.map(({ label, url }) => `<a href="${escapeHtml(url)}">${escapeHtml(label)}</a>`).join(" · ")}</p>
      ${noteHtml(block)}`
        )
        .join("")}
    </div>
  `;
  return { subject, text, html };
}

/** When Stripe can't be read, the shop knows of no order to name. */
function stripeUnreadEmail(): OwnerEmail {
  const lines = [
    "The shop couldn't read your paid orders from Stripe today, so it can't tell whether any is waiting for you.",
    "Please look in Printful for drafts to confirm. The shop tries again every day, and won't write about this again for a week.",
  ];
  return {
    subject: "The shop couldn't check for waiting A-OK orders",
    text: lines.join("\n\n"),
    html: `<div style="font-family: Arial, sans-serif; color: #111; line-height: 1.5;">${lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("")}</div>`,
  };
}

/**
 * Emails the owner, at the order alerts' address alone, once a day: Resend remembers the day's
 * key for 24 hours and refuses a second email with it, which gives false here.
 */
async function sendToOwner(email: OwnerEmail, today: string): Promise<boolean> {
  const missing = missingOwnerEmailSettings();
  if (missing.length > 0) throw new Error(`Waiting-orders email not sent: ${missing.join(" and ")} must be set`);
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
      "Idempotency-Key": `waiting-orders-${today}`,
    },
    body: JSON.stringify({
      from: process.env.ORDER_EMAIL_FROM || "A-OK <orders@a-ok.ai>",
      to: ownerEmailRecipients(),
      ...email,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status === 409) return false;
  if (!response.ok) throw new Error(`Resend answered ${response.status}`);
  return true;
}

/* ------------------------------------------------------------------ the daily run */

export type WaitingOutcome = { waiting: number; emailed: boolean };

/** The key that remembers an order was named at this stage, or null for one named every day (see the top). */
function toldKey({ order, waits, stage }: WaitingOrder): string | null {
  const everyDay = waits === "draft" || waits === "failed" || waits === "onhold";
  return everyDay ? null : `waiting-order:${order.sessionId}:${waits}:${stage}`;
}

/** Whether today's email should name this order. Unknown (no Redis, or Redis down) counts as yes. */
async function isNews(entry: WaitingOrder): Promise<boolean> {
  const key = toldKey(entry);
  return key === null || !(await hasRunOnce(key).catch(() => false));
}

/** Without a Printful key nothing is sent there, so every order is placed by hand. */
async function readPrintful(orders: Order[], settings: PrintfulSettings): Promise<Map<string, ListedPrintfulOrder>> {
  return settings.token ? findPrintfulOrders(orders.map(printfulExternalId), settings) : new Map();
}

/** One look at every paid order, and the email about those that need the owner. Throws when the email can't be sent. */
export async function remindOwnerOfWaitingOrders(
  now: Date = new Date(),
  stripe: Stripe | null = getStripeClient()
): Promise<WaitingOutcome> {
  const today = shopToday(now);
  const settings = printfulSettings();

  let paid: Order[];
  try {
    if (!stripe) throw new Error("STRIPE_SECRET_KEY isn't set");
    paid = await paidOrders(stripe, new Date(now.getTime() - REMIND_FOR_DAYS * DAY_SECONDS * 1000));
  } catch (error) {
    console.error("Waiting orders: Stripe couldn't be read:", errorForLog(error));
    const key = "waiting-orders-stripe-unread";
    if (!(await takeRateLimit(key, 1, 7 * DAY_SECONDS))) return { waiting: 0, emailed: false };
    try {
      return { waiting: 0, emailed: await sendToOwner(stripeUnreadEmail(), today) };
    } catch (sendError) {
      await releaseRateLimit(key);
      throw sendError;
    }
  }

  const due = paid.flatMap((order) => {
    const days = daysOf(order, today, process.env);
    return days && planPrintfulOrder(order, settings).kind !== "nothing-to-ship" ? [{ order, ...days }] : [];
  });
  if (due.length === 0) return { waiting: 0, emailed: false };

  let inPrintful: Map<string, ListedPrintfulOrder> | null = null;
  let unreadWhy: string | null = null;
  try {
    inPrintful = await readPrintful(due.map(({ order }) => order), settings);
  } catch (error) {
    unreadWhy = maskEmails(maskPrintfulSecrets((error as Error).message, settings));
    console.error("Waiting orders: Printful couldn't be read:", unreadWhy);
  }

  const waiting = due.flatMap((entry): WaitingOrder[] => {
    const waits = waitsFor(inPrintful, entry.order, entry, today);
    return waits ? [{ ...entry, ...waits }] : [];
  });
  const news: WaitingOrder[] = [];
  for (const entry of waiting) if (await isNews(entry)) news.push(entry);
  if (news.length === 0) return { waiting: waiting.length, emailed: false };

  const emailed = await sendToOwner(waitingEmail(news, unreadWhy), today);
  if (emailed) {
    for (const key of news.map(toldKey)) {
      // If this fails, the owner hears of the order once more tomorrow, which does no harm.
      if (key) await runOnce(key, async () => {}).catch((error) => console.error("Waiting orders:", errorForLog(error)));
    }
  }
  return { waiting: waiting.length, emailed };
}

/**
 * What the daily address does, whoever calls it (see the top). Never throws, and says nothing back: the
 * logs, which hold counts only, say how it went. Preview builds, which share the shop's keys, do nothing.
 */
export async function runDailyReminder(now: Date = new Date(), stripe: Stripe | null = getStripeClient()): Promise<void> {
  if (process.env.VERCEL_ENV === "preview" || !REMINDER_HOURS_UTC.includes(now.getUTCHours())) return;
  try {
    if (!(await takeRateLimit(`waiting-orders-run:${shopToday(now)}`, RUNS_A_DAY, DAY_SECONDS))) return;
    const { waiting, emailed } = await remindOwnerOfWaitingOrders(now, stripe);
    console.log(`Waiting orders: ${waiting} to tell the owner of, ${emailed ? "email sent" : "no email sent"}`);
  } catch (error) {
    console.error("Waiting orders check failed:", errorForLog(error));
  }
}
