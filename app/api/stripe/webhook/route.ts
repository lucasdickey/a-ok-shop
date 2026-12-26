import { NextRequest, NextResponse } from "next/server";
import type Stripe from "stripe";
import { getStripeClient } from "@/app/lib/stripe-client";
import { hasRunOnce, runOnce, withLock } from "@/app/lib/kv";
import { getProductByHandle, isSameId, orderDownloads, type OrderDownload } from "@/app/lib/catalog";
import {
  buyerNotEmailedEmail,
  formatAmount,
  listAllLineItems,
  missingOwnerEmailSettings,
  ownerAlertEmail,
  ownerEmailRecipients,
  printfulFollowUp,
  printfulGaveUpEmail,
  printfulRecoveredEmail,
  tellsOwnerToPlaceByHand,
  toOrder,
  type Order,
  type OrderItem,
  type OwnerEmail,
} from "@/app/lib/paid-orders";
import { PAYMENT_UNREAD_REASON, printfulHandOffKey, printfulLockKey, sendToPrintful, type FulfilmentResult } from "@/app/lib/printful";
import { errorForLog, maskEmails } from "@/app/lib/log-safe";
import { describeErrorForLog, normalizeEmail, STRIPE_CONSENT_TEXT, STRIPE_CONSENT_VERSION } from "@/app/lib/newsletter";
import { newsletterStorageAvailable, recordConsent } from "@/app/lib/newsletter-store";
import type { MPPItem } from "@/app/types/mpp";
import { agentItemsFromMetadata } from "@/app/lib/mpp-items-metadata";
import { giftCardEmailLine, paymentProblem } from "@/app/lib/gift-card";
import { isGiftCardSession, issueGiftCode, recheckGiftCodeOfPayment } from "@/app/lib/gift-code";
import { orderEmailDeliveryLine } from "@/app/lib/delivery-time";
import { orderPlacingDays } from "@/app/lib/placing-days";
import { PLACING_BUSINESS_DAYS } from "@/app/lib/placing";
import { cartShippingCountries } from "@/app/lib/us-only";
import { isEuropeCountry } from "@/app/lib/europe";
import { cartDownloads, cartDownloadsOnly, downloadEmail } from "@/app/lib/downloads";
import { archiveFileVersion, checkArchiveKey, type ArchiveKeyCheck } from "@/app/lib/archive-file";
import { buyerOrderEmail, getsOrderEmail } from "@/app/lib/order-email";
import { readOrderReceipt } from "@/app/lib/order-receipt";
import { isPaidOrder, summarizeOrder } from "@/app/lib/order-summary";
import { sendBuyerEmail } from "@/app/lib/printful-shipments";
import { SITE_CONTACT_EMAIL } from "@/app/lib/site-jsonld";

export const runtime = "nodejs";
// Room for the Stripe, Printful and email calls; a run cut short is retried by Stripe and is safe to repeat.
export const maxDuration = 60;

/** How long after payment the shop keeps retrying Printful before telling the owner to place the order by hand. */
const PRINTFUL_RETRY_HOURS = 6;
/** Longest a webhook run may hold an order's Printful lock (it expires on its own if the run dies). */
const PRINTFUL_LOCK_SECONDS = 120;
/**
 * How long after payment the buyer's order email may still go out: as long as Stripe retries an event. An
 * older one was resent by hand, long after the email, and Redis may have forgotten that it was sent.
 */
const ORDER_EMAIL_DAYS = 3;
/** How long after payment a failed order email is tried again before the owner is told: as long as Printful. */
const ORDER_EMAIL_RETRY_HOURS = PRINTFUL_RETRY_HOURS;

// Support multiple webhook secrets (for different Stripe destinations)
function getWebhookSecrets() {
  return [
    process.env.STRIPE_WEBHOOK_SECRET_1, // Primary webhook secret
    process.env.STRIPE_WEBHOOK_SECRET_2, // Secondary webhook secret
    process.env.STRIPE_WEBHOOK_SECRET,   // Legacy fallback
  ].filter(Boolean) as string[];
}

export async function POST(request: NextRequest) {
  const stripeClient = getStripeClient();
  if (!stripeClient) {
    return NextResponse.json(
      { error: "Stripe not configured" },
      { status: 500 }
    );
  }

  const body = await request.text();
  const signature = request.headers.get("stripe-signature");
  if (!signature) {
    return NextResponse.json({ error: "Missing signature" }, { status: 400 });
  }

  let event: Stripe.Event | null = null;
  for (const secret of getWebhookSecrets()) {
    try {
      event = stripeClient.webhooks.constructEvent(body, signature, secret);
      break;
    } catch {
      // Try the next secret
    }
  }

  if (!event) {
    console.error("Webhook signature verification failed with all secrets");
    return NextResponse.json(
      { error: "Invalid signature" },
      { status: 400 }
    );
  }

  console.log("Received Stripe webhook:", event.type, event.id);
  // Every retry of an event carries the same time, so the Printful retry window is fixed per order.
  const paidAt = new Date(event.created * 1000);

  try {
    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded": {
        const session = event.data.object as Stripe.Checkout.Session;
        // Delayed payment methods complete as "unpaid"; they are fulfilled
        // when checkout.session.async_payment_succeeded arrives.
        if (session.payment_status !== "unpaid") {
          await handlePaidCheckoutSession(stripeClient, session.id, paidAt);
        }
        break;
      }

      case "checkout.session.async_payment_failed": {
        const session = event.data.object as Stripe.Checkout.Session;
        console.warn("Delayed payment failed for checkout session:", session.id);
        break;
      }

      case "payment_intent.succeeded": {
        const paymentIntent = event.data.object as Stripe.PaymentIntent;
        // Handle MPP agent payments
        if (paymentIntent.metadata?.source === "mpp-agent") {
          await handleMPPPaymentSucceeded(stripeClient, paymentIntent, paidAt);
        }
        break;
      }

      // A gift card refunded or disputed: its unused code is turned off (app/lib/gift-code.ts).
      // Anything else refunded or disputed is left as it is: no order, email or Printful change. An order
      // not yet at Printful is stopped when its next delivery comes (fulfilPaidOrder reads the payment again).
      case "charge.refunded":
      case "charge.dispute.created": {
        const { payment_intent: paymentIntent } = event.data.object as Stripe.Charge | Stripe.Dispute;
        const paymentIntentId = typeof paymentIntent === "string" ? paymentIntent : paymentIntent?.id;
        if (paymentIntentId) {
          // The event itself counts, even before Stripe's charge shows the dispute.
          const reported = event.type === "charge.dispute.created" ? "disputed" : "refunded";
          const answer = await recheckGiftCodeOfPayment(stripeClient, paymentIntentId, reported);
          if (answer) console.log(`Gift card payment ${paymentIntentId} after ${event.type}: ${answer.status}`);
        }
        break;
      }

      default:
        console.log(`Unhandled event type: ${event.type}`);
    }
  } catch (error) {
    // A non-2xx response makes Stripe retry the event (for up to 3 days),
    // so a transient email or API failure never silently drops an order.
    console.error(`Webhook handler failed for ${event.type} ${event.id}:`, errorForLog(error));
    return NextResponse.json(
      { error: "Webhook handler failed" },
      { status: 500 }
    );
  }

  return NextResponse.json({ received: true });
}

async function handlePaidCheckoutSession(stripeClient: Stripe, sessionId: string, paidAt: Date) {
  // Re-fetch so we read the current state; the lines are listed separately, all of them.
  const session = await stripeClient.checkout.sessions.retrieve(sessionId, {
    // The shipping rate, so an express order is known as one (paid-orders.ts, pickedExpress).
    expand: ["payment_intent.latest_charge", "shipping_cost.shipping_rate"],
  });

  if (session.payment_status === "unpaid") return;

  // A gift card has nothing to print or ship: the buyer gets Stripe's receipt and the card's code
  // (app/lib/gift-code.ts), and it stops here, never reaching Printful or the owner's order email.
  // A card already paid for gets its code whether the gift card switch is on or off.
  if (isGiftCardSession(session)) {
    await runOnce(`order-receipt:${session.id}`, () => ensureCustomerReceipt(stripeClient, session));
    const answer = await issueGiftCode(stripeClient, session.id);
    console.log(`Gift card checkout ${session.id}: ${answer ? answer.status : "not a card the shop sells"}`);
    return;
  }

  const lineItems = await listAllLineItems(stripeClient, sessionId);
  const order = toOrder(session, lineItems);
  console.log(
    `Paid order ${order.sessionId} (${order.source}): ${order.items.length} line item(s), ${formatAmount(order.amountTotal)}`
  );

  // Receipt first so a misconfigured owner alert never blocks the customer's email.
  await runOnce(`order-receipt:${order.sessionId}`, () =>
    ensureCustomerReceipt(stripeClient, session)
  );
  // Printful and the owner come first: a slow or failed email to the buyer must never cost the owner theirs
  // (this run has maxDuration seconds in all). Each step is tried even if the one before it failed, and a
  // failure is thrown at the end, so Stripe retries the run; every step already done is skipped then.
  const fulfilError = await errorOf(fulfilUntilDone(order, paidAt));
  const orderEmailError = await errorOf(emailBuyerTheirOrder(session, lineItems, order, paidAt));
  // A download (app/lib/downloads.ts): the buyer is emailed a link to their order page. The owner's order
  // email names the download either way, and says if no download link can be made.
  const downloadEmailError = await errorOf(
    runOnce(`download-email:${order.sessionId}`, () => sendDownloadEmail(order, session, lineItems))
  );
  if (downloadEmailError) console.error(`Download email for ${order.sessionId} not sent:`, errorForLog(downloadEmailError));
  if (fulfilError) throw fulfilError;

  // Last, so it can never hold up the receipt, the owner's alert or the Printful order.
  await recordCheckoutOptIn(session);
  if (orderEmailError) throw orderEmailError;
  if (downloadEmailError) throw new Error(`Download email for ${order.sessionId} not sent yet; Stripe will retry`);
}

/**
 * Printful and the owner's emails, retried until they are done and then left alone, so a run repeated for
 * the buyer's email can't make an order again that the owner has since refunded and deleted at Printful.
 */
async function fulfilUntilDone(order: Order, paidAt: Date) {
  const doneKey = `order-fulfilled:${order.sessionId}`;
  if ((await hasRunOnce(doneKey)) === true) return;
  await fulfilPaidOrder(order, paidAt);
  await runOnce(doneKey, async () => {});
}

/** What a step failed with, or null once it's done. */
function errorOf(step: Promise<void>): Promise<unknown> {
  return step.then(
    () => null,
    (error: unknown) => error
  );
}

const OPT_IN_SOURCES = new Set(["a-ok-shop-catalog", "monthly-deals"]);

/**
 * The buyer ticked Stripe Checkout's "keep me updated" box (consent_collection.promotions):
 * add them to the mailing list. Only an explicit opt-in counts. A failure is logged, not retried,
 * so it never makes Stripe resend the order.
 */
async function recordCheckoutOptIn(session: Stripe.Checkout.Session) {
  if (session.consent?.promotions !== "opt_in" || !newsletterStorageAvailable()) return;
  // Only this shop's own checkouts (the box is never asked for elsewhere).
  if (!OPT_IN_SOURCES.has(session.metadata?.source ?? "")) return;
  // Stripe offers the box only to US shoppers and may show it already ticked, which is fine under US
  // rules but not Canada's, so only orders shipping to the US count.
  const country =
    session.collected_information?.shipping_details?.address?.country ?? session.customer_details?.address?.country;
  if (country !== "US") return;
  const email = normalizeEmail(session.customer_details?.email);
  if (!email) return;
  try {
    await runOnce(`newsletter-optin:${session.id}`, async () => {
      await recordConsent({
        email,
        source: "stripe_checkout",
        page: "stripe-checkout",
        consentText: STRIPE_CONSENT_TEXT,
        consentVersion: STRIPE_CONSENT_VERSION,
        // When the checkout opened: the earliest the box could have been ticked.
        consentedAt: new Date(session.created * 1000),
        evidence: session.id,
      });
    });
  } catch (error) {
    console.error(`Newsletter: could not record checkout opt-in for ${session.id}:`, describeErrorForLog(error));
  }
}

/** The payment as Stripe has it now, not as it was when this run began. A Stripe that can't be read is logged here. */
async function readPaymentProblem(order: Order) {
  try {
    const stripeClient = getStripeClient();
    if (!stripeClient) throw new Error("STRIPE_SECRET_KEY isn't set");
    return await paymentProblem(stripeClient, order.paymentIntentId);
  } catch (error) {
    console.error(`Payment of ${order.sessionId} couldn't be checked for a refund:`, errorForLog(error));
    throw error;
  }
}

/**
 * Sends the order to Printful, then emails the owner what happened, once. If Printful failed in a
 * way that may pass, this throws so Stripe retries, until PRINTFUL_RETRY_HOURS after payment; then
 * the owner is told to place the order by hand. A retry finds the Printful order an earlier attempt
 * made (by its external id), so Printful never gets an order twice. Once an email has told the
 * owner to place the order by hand, no later run sends it to Printful. An order whose payment was
 * refunded or disputed meanwhile isn't sent either, and the owner's email says so (paymentProblem in
 * app/lib/gift-card.ts). Without REDIS_URL nothing is sent to Printful (sendToPrintful returns "off"),
 * since none of this can be remembered.
 */
async function fulfilPaidOrder(order: Order, paidAt: Date) {
  const retryUntil = new Date(paidAt.getTime() + PRINTFUL_RETRY_HOURS * 60 * 60 * 1000);

  // A run that finds the lock taken throws here (no email), and Stripe retries it later. Meanwhile, one
  // read-only look at the print-files key (never throws, a few seconds at most), so the owner's email
  // warns when GitHub refuses it or it ends soon.
  const [result, archiveKey] = await Promise.all([
    sendToPrintful(order, {
      lock: (key, fn) => withLock(key, PRINTFUL_LOCK_SECONDS, fn),
      handedOff: async () => (await hasRunOnce(handedOffKey(order))) === true,
      paymentProblem: () => readPaymentProblem(order),
      fileVersion: (path) => archiveFileVersion(path),
    }),
    checkArchiveKey().catch((): ArchiveKeyCheck => ({ kind: "no-answer", why: "unreachable" })),
  ]);
  // Printful's error text can quote the order back, so mask any email in it.
  console.log(maskEmails(`Printful for ${order.sessionId}: ${describeResult(result)}`));

  // One clock reading for the rest of the run, so what the email says and what the run does agree.
  const now = new Date();
  const retrying = result.status === "failed" && result.retry && now < retryUntil;

  // Remember, before the email that says so, that the owner may be told "retrying", so a later
  // run sends the outcome even if this one stops halfway.
  if (retrying) await runOnce(`printful-retrying:${order.sessionId}`, async () => {});
  // Likewise, remember before the email that it may say "place it by hand", so no later delivery of
  // this payment (a Stripe retry, duplicate or resend) sends the order to Printful as well.
  if (tellsOwnerToPlaceByHand(result, retryUntil, now)) await recordHandOff(order);

  await runOnce(`order-alert:${order.sessionId}`, () =>
    sendOwnerEmail(
      ownerAlertEmail(order, result, retryUntil, now, archiveKey),
      `order-alert-${order.sessionId}`,
      order.customerEmail
    )
  );

  if (retrying) {
    throw new Error(`Printful order for ${order.sessionId} not made yet, Stripe will retry: ${result.reason}`);
  }

  // Whether an email may have said "failed, retrying". Unknown (null) without Redis. Once it has,
  // any outcome but "sent" ends in the give-up email, so a paid order never goes quiet.
  const toldRetrying = await hasRunOnce(`printful-retrying:${order.sessionId}`);
  const followUp = printfulFollowUp(result, toldRetrying);
  if (followUp === "recovered") {
    await runOnce(`printful-recovered:${order.sessionId}`, () =>
      sendOwnerEmail(printfulRecoveredEmail(order, result, retryUntil, archiveKey), `printful-recovered-${order.sessionId}`)
    );
  }
  if (followUp === "gave-up") {
    // One Printful has stays there: a later run must find it again, should this email fail.
    if (!(result.status === "held" && typeof result.printful === "object")) await recordHandOff(order);
    await runOnce(`printful-gave-up:${order.sessionId}`, () =>
      sendOwnerEmail(printfulGaveUpEmail(order, result, retryUntil), `printful-gave-up-${order.sessionId}`)
    );
  }
}

/**
 * Emails the buyer what they ordered and where it's going (app/lib/order-email.ts), once per order. None goes
 * out for a payment that isn't from the shop's checkout, an order of downloads alone, or a payment refunded,
 * even in part, or disputed by then: the shop may have stopped that order, and the owner decides. When it
 * can't be sent, in two tries, or Stripe can't be read, this throws so Stripe retries, until
 * ORDER_EMAIL_RETRY_HOURS after payment; then the owner is emailed why, once, and it isn't tried again.
 */
async function emailBuyerTheirOrder(session: Stripe.Checkout.Session, lineItems: Stripe.LineItem[], order: Order, paidAt: Date) {
  if (!getsOrderEmail(order)) return;
  const hoursSincePaid = (Date.now() - paidAt.getTime()) / (60 * 60 * 1000);

  await runOnce(`order-email:${order.sessionId}`, async () => {
    try {
      // As Stripe has it now, since the checkout was read before Printful and the owner's emails.
      const moneyBack = await readPaymentProblem(order).catch(() => {
        throw new Error(PAYMENT_UNREAD_REASON);
      });
      if (moneyBack) {
        console.log(`Order email for ${order.sessionId} not sent: the payment is ${moneyBack.kind}`);
        return;
      }
      if (hoursSincePaid > ORDER_EMAIL_DAYS * 24) {
        throw new Error(`the payment is more than ${ORDER_EMAIL_DAYS} days old, and the shop has no record of having sent it`);
      }
      const receipt = readOrderReceipt(summarizeOrder(session, lineItems));
      if (!receipt) throw new Error("the shop couldn't read the order's items and amounts");
      if (!order.customerEmail) throw new Error("the order has no email address");
      const email = buyerOrderEmail(order, receipt);
      const key = `order-email-${order.sessionId}`;
      await sendBuyerEmail(order.customerEmail, email, key).catch(async () => {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        await sendBuyerEmail(order.customerEmail, email, key);
      });
      console.log(`Order email sent for ${order.sessionId}: ${receipt.lines.length} line(s)`);
    } catch (error) {
      console.error(`Order email for ${order.sessionId} not sent:`, errorForLog(error));
      if (hoursSincePaid < ORDER_EMAIL_RETRY_HOURS) throw error;
      const problem = maskEmails(error instanceof Error ? error.message : String(error));
      await sendOwnerEmail(buyerNotEmailedEmail(order, problem), `order-email-failed-${order.sessionId}`, order.customerEmail);
    }
  });
}

function handedOffKey(order: Order) {
  return printfulHandOffKey(order);
}

/**
 * Records that the owner is being told to place this order by hand, under the order's Printful lock,
 * so a run that is between its hand-off check and creating the order finishes first. A busy lock
 * throws, and Stripe retries the run before any email goes out.
 */
async function recordHandOff(order: Order) {
  await withLock(printfulLockKey(order), PRINTFUL_LOCK_SECONDS, () => runOnce(handedOffKey(order), async () => {}));
}

function describeResult(result: FulfilmentResult): string {
  switch (result.status) {
    case "sent":
      return `order #${result.printfulId} (${result.printfulStatus})${result.alreadyThere ? ", made earlier" : ""}`;
    case "failed":
      return `failed${result.retry ? " (will retry)" : ""}: ${result.reason}`;
    case "by-hand":
      return `by hand: ${result.reasons.join("; ")}`;
    case "off":
      return `off: ${result.reason}`;
    case "held":
      return `${result.problem.kind}, ${typeof result.printful === "object" ? `order #${result.printful.id} is at Printful` : "not sent"}`;
    case "nothing-to-ship":
      return "nothing to ship";
  }
}

/**
 * Make sure the customer gets Stripe's payment receipt. If the Dashboard's
 * "Successful payments" customer email is on, Stripe has already set
 * receipt_email on the charge and we leave it alone to avoid a duplicate.
 */
async function ensureCustomerReceipt(stripeClient: Stripe, session: Stripe.Checkout.Session) {
  const email = session.customer_details?.email;
  const paymentIntent = session.payment_intent;
  if (!email || !paymentIntent || typeof paymentIntent === "string") return;

  const charge = paymentIntent.latest_charge;
  if (charge && typeof charge !== "string" && charge.receipt_email) return;

  await stripeClient.paymentIntents.update(paymentIntent.id, {
    receipt_email: email,
  });
  console.log(`Stripe receipt requested for checkout session ${session.id}`);
}

/**
 * Email the store owner. Throws on failure so Stripe retries. Resend drops a repeat of the same
 * idempotency key within 24 hours; a repeat with different content (the Printful status can change
 * between retries) is refused with 409, which means it was already sent.
 */
async function sendOwnerEmail(email: OwnerEmail, idempotencyKey: string, replyTo?: string) {
  // The same rule as the build log's line (ownerEmailLine), so the two can't disagree.
  const missing = missingOwnerEmailSettings();
  if (missing.length > 0) {
    throw new Error(`Owner order email not sent: ${missing.join(" and ")} must be set`);
  }
  const apiKey = process.env.RESEND_API_KEY;

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({
      from: process.env.ORDER_EMAIL_FROM || "A-OK <orders@a-ok.ai>",
      to: ownerEmailRecipients(),
      reply_to: replyTo || undefined,
      subject: email.subject,
      html: email.html,
      text: email.text,
    }),
  });

  if (response.status === 409) {
    console.warn(`Owner email ${idempotencyKey} was already sent`);
    return;
  }
  if (!response.ok) {
    throw new Error(`Resend owner email failed: ${response.status} ${await response.text()}`);
  }
  console.log(`Owner email sent: ${idempotencyKey}`);
}

function formatOrderItems(items: any[] = []) {
  return items.map((item: any) => {
    const metadata = item.price?.product?.metadata || item.metadata || {};
    const description = item.description || item.title || item.handle || item.name || "A-OK item";
    const quantity = item.quantity || 1;
    let itemStr = `${description} x${quantity}`;

    if (metadata.size) itemStr += ` (Size: ${metadata.size})`;
    if (metadata.color) itemStr += ` (Color: ${metadata.color})`;
    if (item.variantId) itemStr += ` (${item.variantId})`;

    return itemStr;
  });
}

function generateOrderEmailText(orderData: any, storeName: string) {
  const lines = [
    `Thanks for your ${storeName} order.`,
    "",
    `Order ID: ${String(orderData.sessionId || orderData.paymentIntentId || "").slice(-12)}`,
    `Order Total: ${formatAmount(orderData.amountTotal)}`,
  ];

  if (orderData.amountTax > 0) {
    lines.push(`Tax: ${formatAmount(orderData.amountTax)}`);
  }

  if (orderData.amountShipping > 0) {
    lines.push(`Shipping: ${formatAmount(orderData.amountShipping)}`);
  }

  const items = formatOrderItems(orderData.items);
  if (items.length > 0) {
    lines.push("", "Items:", ...items.map((item) => `- ${item}`));
  }

  const downloads: OrderDownload[] = orderData.downloads ?? [];
  for (const file of downloads) {
    lines.push("", `Download your ${file.title}: ${file.url}`);
  }
  // An order of downloads alone has nothing made or delivered.
  if (!orderData.downloadsOnly) {
    lines.push("", orderEmailDeliveryLine(orderData.placingDays, orderData.shipsTo));
  }

  return lines.join("\n");
}

function generateOrderEmailHTML(orderData: any, storeName: string) {
  const items = formatOrderItems(orderData.items);
  const downloads: OrderDownload[] = orderData.downloads ?? [];
  const itemList = items.length > 0
    ? `<ul>${items.map((item) => `<li>${item}</li>`).join("")}</ul>`
    : "";

  return `
    <div style="font-family: Arial, sans-serif; color: #111; line-height: 1.5;">
      <h1 style="font-size: 22px;">Thanks for your ${storeName} order.</h1>
      <p><strong>Order ID:</strong> ${String(orderData.sessionId || orderData.paymentIntentId || "").slice(-12)}</p>
      <p><strong>Order Total:</strong> ${formatAmount(orderData.amountTotal)}</p>
      ${orderData.amountTax > 0 ? `<p><strong>Tax:</strong> ${formatAmount(orderData.amountTax)}</p>` : ""}
      ${orderData.amountShipping > 0 ? `<p><strong>Shipping:</strong> ${formatAmount(orderData.amountShipping)}</p>` : ""}
      ${itemList}
      ${downloads.map((file) => `<p>Download your ${file.title}: <a href="${file.url}">${file.url}</a></p>`).join("")}
      ${orderData.downloadsOnly ? "" : `<p>${orderEmailDeliveryLine(orderData.placingDays, orderData.shipsTo)}</p>`}
    </div>
  `;
}

/**
 * Emails a cart order's buyer where to get their download: a link to their order page (downloadEmail).
 * Nothing for an order without one, or refunded meanwhile: its page has no download to give any more.
 * Throws if Resend refuses it, or isn't set up, so the caller logs it.
 */
async function sendDownloadEmail(order: Order, session: Stripe.Checkout.Session, lineItems: Stripe.LineItem[]) {
  const variantIds = order.items.map((item) => item.variantId);
  const downloads = cartDownloads(variantIds);
  if (downloads.length === 0 || !isPaidOrder(session)) return;
  if (!order.customerEmail) {
    console.warn(`Download email for ${order.sessionId} not sent: no email on the order`);
    return;
  }
  const email = downloadEmail({
    order: order.sessionId,
    titles: downloads.map((download) => download.title),
    downloadsOnly: cartDownloadsOnly(variantIds),
    receipt: readOrderReceipt(summarizeOrder(session, lineItems)),
  });
  await sendBuyerEmail(order.customerEmail, { ...email, replyTo: SITE_CONTACT_EMAIL }, `download-email-${order.sessionId}`);
  console.log(`Download email sent for ${order.sessionId}: ${downloads.length} download(s)`);
}

/** Emails the agent's customer their order confirmation. Throws if Resend refuses it. */
async function sendConfirmationEmail(orderData: any) {
  if (!orderData.customerEmail) {
    console.warn("Skipping confirmation email because customerEmail is missing");
    return;
  }

  // Determine the store name based on source
  const storeName = orderData.source === "monthly-deals"
    ? "A-OK Monthly Deal"
    : "A-OK";
  const subject = `Your ${storeName} Order Confirmation`;

  // Only the Stripe id and a count: never the buyer's email, name, address or what they bought.
  const orderRef = orderData.paymentIntentId || orderData.sessionId;
  const itemCount = Array.isArray(orderData.items) ? orderData.items.length : 0;

  if (!process.env.RESEND_API_KEY) {
    console.warn(`Confirmation email for ${orderRef} not sent: RESEND_API_KEY is not configured`);
    return;
  }

  // A link to the printable gift card (app/lib/gift-card.ts), after the order details. Not for an order
  // of downloads alone: nothing is on its way.
  const giftCard = orderData.downloadsOnly ? null : giftCardEmailLine(orderData.paymentIntentId || orderData.sessionId);

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
      // Resend drops a repeat within 24 hours, should a retry get past runOnce.
      "Idempotency-Key": `mpp-confirmation-${orderData.paymentIntentId || orderData.sessionId}`,
    },
    body: JSON.stringify({
      from: process.env.ORDER_EMAIL_FROM || "A-OK <orders@a-ok.ai>",
      to: orderData.customerEmail,
      subject,
      html: generateOrderEmailHTML(orderData, storeName) + (giftCard?.html ?? ""),
      text: [generateOrderEmailText(orderData, storeName), giftCard?.text].filter(Boolean).join("\n\n"),
    }),
  });

  if (response.status === 409) return; // already sent with this idempotency key
  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`Resend email failed: ${response.status} ${errorBody}`);
  }
  console.log(`Confirmation email sent for ${orderRef}: ${itemCount} item(s)`);
}


/** An agent order's items, from its payment's metadata (one value, or one per line for a long order). */
function parseMPPItems(metadata: Stripe.Metadata | null | undefined): MPPItem[] {
  return agentItemsFromMetadata(metadata) as MPPItem[];
}

/**
 * Reads the payment from Stripe, as checkouts do. Throws unless it is this agent order, paid in full, so
 * Stripe delivers it again.
 */
async function readMPPPayment(stripeClient: Stripe, event: Stripe.PaymentIntent): Promise<Stripe.PaymentIntent> {
  const payment = await stripeClient.paymentIntents.retrieve(event.id, { expand: ["customer", "latest_charge"] });
  const isPaid = payment.status === "succeeded" && payment.amount_received === payment.amount;
  const isAsExpected =
    payment.metadata?.source === "mpp-agent" && payment.amount === event.amount && payment.currency === event.currency;
  if (!isPaid || !isAsExpected) throw new Error(`Stripe doesn't show ${event.id} as a paid agent order`);
  return payment;
}

/** The buyer's email, from the payment with its customer and charge (readMPPPayment). */
function resolveMPPCustomerEmail(paymentIntent: Stripe.PaymentIntent) {
  if (paymentIntent.metadata?.customerEmail) {
    return paymentIntent.metadata.customerEmail;
  }

  if (paymentIntent.receipt_email) {
    return paymentIntent.receipt_email;
  }

  const customer = paymentIntent.customer;
  if (customer && typeof customer !== "string" && !customer.deleted && customer.email) {
    return customer.email;
  }

  const latestCharge = paymentIntent.latest_charge;
  if (latestCharge && typeof latestCharge !== "string") {
    return latestCharge.billing_details?.email || undefined;
  }

  return undefined;
}

/**
 * Handle successful MPP agent payment: confirm to the agent's customer, then fulfil the order
 * like any other (Printful, then the owner's email).
 */
async function handleMPPPaymentSucceeded(stripeClient: Stripe, event: Stripe.PaymentIntent, paidAt: Date) {
  const paymentIntent = await readMPPPayment(stripeClient, event);
  const customerEmail = resolveMPPCustomerEmail(paymentIntent);
  console.log('[MPP] Processing successful payment:', paymentIntent.id, 'agent:', paymentIntent.metadata?.agentId || 'unknown-agent');

  // Once per order, so webhook retries don't email the customer again. A failed send is logged
  // and doesn't hold up the order; the next retry, if there is one, tries it again.
  if (customerEmail) {
    const items = parseMPPItems(paymentIntent.metadata);
    // A download (the machine-payable sticker) is handed over in the email too, as a link to its file.
    const downloads = orderDownloads(items);
    const confirmation = {
      paymentIntentId: paymentIntent.id,
      source: 'mpp-agent',
      customerEmail,
      amountTotal: paymentIntent.amount,
      amountTax: 0,
      amountShipping: 0,
      items,
      // A cart with a US-only item (app/lib/us-only.ts) could only ship to the US: its email names the US time alone.
      // An order to a European country (app/lib/europe.ts) names that country's time.
      shipsTo: mppShippingCountries(items, paymentIntent.shipping?.address?.country),
      // The wait to place the order drops out only when every item can reach Printful with nobody placing it.
      placingDays: mppPlacingDays(paymentIntent),
      downloads,
      // Nothing to make or deliver: the email names no delivery time.
      downloadsOnly: items.length > 0 && items.every((item) => downloads.some((file) => file.handle === item.handle)),
    };
    await runOnce(`mpp-confirmation:${paymentIntent.id}`, () => sendConfirmationEmail(confirmation)).catch((error) =>
      console.error('[MPP] Confirmation email not sent:', errorForLog(error))
    );
  } else {
    console.warn('[MPP] No customer email found for payment:', paymentIntent.id);
  }

  // Outside the catch above: a failed alert must fail the webhook so Stripe retries it.
  await fulfilPaidOrder(toMPPOrder(paymentIntent, customerEmail ?? ""), paidAt);
}

/** An agent order item's product, variant and colour, from the shop's catalog. */
function mppCatalogItem(item: MPPItem) {
  const product = getProductByHandle(item.handle, { includeArchived: true });
  const variant = product?.variants.edges.find((edge) => isSameId(edge.node.id, item.variantId))?.node;
  const color = variant?.selectedOptions?.find((option) => option.name.toLowerCase() === "color")?.value;
  return { product, variant, color };
}

/**
 * The countries an agent order's cart could ship to, by the same rule as its purchase (app/lib/us-only.ts),
 * or the European country it is going to: the purchase took one only while its setting was on (europe.ts).
 */
function mppShippingCountries(items: MPPItem[], country?: string | null): string[] {
  if (isEuropeCountry(country)) return [country];
  const known = items.filter((item) => item && typeof item === "object" && typeof item.handle === "string");
  return cartShippingCountries(
    known.map((item) => ({ handle: item.handle, color: mppCatalogItem(item).color, size: item.size }))
  );
}

/**
 * The placing wait for an agent order, judged on the very order that fulfilment will plan (toMPPOrder):
 * the agent's own size, which can differ from its variant's, and the real shipping address, which the
 * planner sends to the owner when it is incomplete. An order that can't be read counts as placed by hand.
 */
function mppPlacingDays(paymentIntent: Stripe.PaymentIntent): number {
  try {
    return orderPlacingDays(toMPPOrder(paymentIntent, ""));
  } catch {
    return PLACING_BUSINESS_DAYS;
  }
}

/** Shapes an MPP payment like a Checkout order, so the owner alert has the address, sizes and totals. */
function toMPPOrder(paymentIntent: Stripe.PaymentIntent, customerEmail: string): Order {
  const items: OrderItem[] = parseMPPItems(paymentIntent.metadata).map((item: MPPItem) => {
    const { product, variant, color } = mppCatalogItem(item);
    return {
      name: product?.title ?? item.handle,
      quantity: item.quantity,
      size: item.size ?? "",
      color: color ?? "",
      variantId: item.variantId,
      sku: variant?.sku ?? "",
      amountTotal: Math.round(parseFloat(variant?.price.amount ?? "0") * 100) * item.quantity,
    };
  });
  const amountSubtotal = items.reduce((sum, item) => sum + item.amountTotal, 0);

  return {
    sessionId: paymentIntent.id,
    paymentIntentId: paymentIntent.id,
    source: "mpp-agent",
    createdAt: new Date(paymentIntent.created * 1000),
    customerName: paymentIntent.metadata?.agentId ?? "",
    customerEmail,
    customerPhone: paymentIntent.shipping?.phone ?? "",
    shippingName: paymentIntent.shipping?.name ?? "",
    shippingAddress: paymentIntent.shipping?.address ?? null,
    items,
    amountSubtotal,
    amountShipping: Math.max(paymentIntent.amount - amountSubtotal, 0),
    amountTax: 0,
    amountTotal: paymentIntent.amount,
    livemode: paymentIntent.livemode,
  };
}
