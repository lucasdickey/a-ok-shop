import { createHash, timingSafeEqual } from "crypto";
import { runOnce } from "@/app/lib/kv";
import { errorForLog } from "@/app/lib/log-safe";
import { escapeHtml } from "@/app/lib/paid-orders";
import { maskPrintfulSecrets, printfulFetch, PrintfulError, printfulSettings, type PrintfulSettings } from "@/app/lib/printful";
import { SITE_URL } from "@/app/lib/site";

/*
 * Tells the buyer when Printful ships their package (app/api/printful/webhook).
 *
 * Printful's v1 webhooks carry no signature, so the webhook address holds a long secret
 * (PRINTFUL_WEBHOOK_SECRET), and the event itself is only a hint: the order, its shipments, the
 * tracking and the buyer's email are read back from Printful's API with the shop's own token. A
 * made-up event can at most make the shop look an order up; it can't choose who gets an email or
 * what it says.
 *
 * Once per package: each email is claimed in Redis under the Printful order and shipment ids
 * (runOnce), and Resend drops a repeat of the same idempotency key within 24 hours.
 *
 * The order is looked up by Printful's own order id, so orders the owner placed by hand in Printful
 * get the email too. One the shop sent carries its external id, which the Stripe webhook set from
 * the Stripe payment (printfulExternalId); when the event names one, it must match the order's. The
 * buyer's email is the one Printful holds for the order, which for the shop's orders came from
 * Stripe Checkout.
 *
 * Logs carry ids only: never the buyer's email, name or address. Error text from Printful or Resend
 * can quote an address, so it goes through errorForLog (app/lib/log-safe), which masks it.
 */

/** Shortest webhook secret the shop accepts: 32 characters. */
export const MIN_WEBHOOK_SECRET_LENGTH = 32;

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

/**
 * Whether the secret in the webhook address is the shop's. Compares hashes in constant time, and
 * refuses everything while the shop's secret is unset or too short to be safe.
 */
export function webhookSecretMatches(
  given: string | null | undefined,
  expected: string | undefined,
  minLength: number = MIN_WEBHOOK_SECRET_LENGTH
): boolean {
  if (!expected || expected.length < minLength || !given) return false;
  return timingSafeEqual(digest(given), digest(expected));
}

/* ------------------------------------------------------------------ the event */

export type ShippedEvent = {
  /** Printful's order id. */
  orderId: number;
  /** The shop's id for the order (the Stripe payment), set when the shop sent it; null for a hand order. */
  externalId: string | null;
  /** Printful's id for this package. */
  shipmentId: number;
};

export type ParsedEvent =
  | { kind: "shipped"; event: ShippedEvent }
  /** Another event type: nothing to do. */
  | { kind: "other"; type: string }
  | { kind: "invalid"; reason: string };

const EXTERNAL_ID = /^[A-Za-z0-9_-]{1,32}$/;

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function positiveInteger(value: unknown): number | null {
  const number = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  return typeof number === "number" && Number.isSafeInteger(number) && number > 0 ? number : null;
}

/** Reads a Printful webhook body. Only the ids are taken from it; everything else is looked up. */
export function parsePrintfulEvent(body: unknown): ParsedEvent {
  const root = record(body);
  if (!root || typeof root.type !== "string") return { kind: "invalid", reason: "no event type" };
  if (root.type !== "package_shipped") return { kind: "other", type: root.type };

  const data = record(root.data);
  const order = record(data?.order);
  const shipment = record(data?.shipment);
  const orderId = positiveInteger(order?.id);
  const shipmentId = positiveInteger(shipment?.id);
  const externalId = typeof order?.external_id === "string" && EXTERNAL_ID.test(order.external_id) ? order.external_id : null;
  if (!orderId || !shipmentId) return { kind: "invalid", reason: "no order or shipment id" };
  return { kind: "shipped", event: { orderId, externalId, shipmentId } };
}

/* ------------------------------------------------------------------ the order, as Printful has it */

export type PrintfulShipment = {
  id: number;
  carrier?: string | null;
  service?: string | null;
  tracking_number?: string | number | null;
  tracking_url?: string | null;
  items?: Array<{ item_id: number; quantity: number }> | null;
};

export type PrintfulOrderDetail = {
  id: number;
  external_id: string | null;
  status: string;
  recipient?: { name?: string | null; email?: string | null } | null;
  items?: Array<{ id: number; name?: string | null; quantity?: number | null }> | null;
  shipments?: PrintfulShipment[] | null;
};

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

const REQUEST_TIMEOUT_MS = 15_000;

/** Printful's order by its own id, or null if Printful has none. Throws when Printful can't answer. */
export async function getPrintfulOrder(
  orderId: number,
  settings: PrintfulSettings,
  fetchImpl: FetchLike = fetch
): Promise<PrintfulOrderDetail | null> {
  let response: Response;
  try {
    response = await printfulFetch(settings, fetchImpl, `/orders/${orderId}`, { method: "GET", timeoutMs: REQUEST_TIMEOUT_MS });
  } catch (error) {
    if (error instanceof PrintfulError) throw new Error(error.message);
    throw new Error(`Printful didn't answer: ${(error as Error).message}`);
  }
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Printful answered ${response.status}`);
  const json = (await response.json().catch(() => null)) as { result?: PrintfulOrderDetail } | null;
  if (!json?.result || typeof json.result.id !== "number") throw new Error("Printful's answer had no order");
  return json.result;
}

/* ------------------------------------------------------------------ the buyer's email */

/** `replyTo` is where the buyer's reply goes; without one it goes to the sender's address. */
export type BuyerEmail = { subject: string; text: string; html: string; replyTo?: string };

/** A tracking link the email may carry: https only, so a bad value can't become a strange link. */
export function safeTrackingUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/** The lines of this package: what was ordered, by name, as Printful's order lists it. */
function packageLines(order: PrintfulOrderDetail, shipment: PrintfulShipment): string[] {
  const names = new Map((order.items ?? []).map((item) => [item.id, item.name?.trim() || "Item"]));
  return (shipment.items ?? [])
    .filter((item) => names.has(item.item_id) && item.quantity > 0)
    .map((item) => `${item.quantity} × ${names.get(item.item_id)}`);
}

/**
 * The email that tells the buyer one package is on its way. Plain, like the shop. It greets nobody by name:
 * Printful holds only the recipient's, and on a gift that isn't the buyer.
 */
export function shippedEmail(order: PrintfulOrderDetail, shipment: PrintfulShipment): BuyerEmail {
  const carrier = [shipment.carrier, shipment.service].map((part) => part?.trim()).filter(Boolean);
  const carrierText = carrier.length ? carrier.join(", ") : "";
  const trackingNumber = String(shipment.tracking_number ?? "").trim();
  const trackingUrl = safeTrackingUrl(shipment.tracking_url);
  const lines = packageLines(order, shipment);
  const returnsUrl = `${SITE_URL}/returns`;
  const contact = "info@a-ok.ai";

  const trackingText = [
    carrierText && `Carrier: ${carrierText}`,
    trackingNumber && `Tracking number: ${trackingNumber}`,
    trackingUrl && `Track it: ${trackingUrl}`,
    !trackingNumber && !trackingUrl && "This package has no tracking number.",
  ].filter((line): line is string => Boolean(line));

  const text = [
    "Hi,",
    "",
    lines.length ? "Your A-OK order has shipped. This package has:" : "Your A-OK order has shipped.",
    ...lines.map((line) => `- ${line}`),
    "",
    ...trackingText,
    "",
    `Questions: ${contact}, from the address you ordered with. No order number needed. Damaged or wrong item: ${returnsUrl}`,
    "",
    "A-OK",
  ].join("\n");

  const html = `
    <div style="font-family: Arial, sans-serif; color: #111; line-height: 1.5;">
      <p>Hi,</p>
      <p>${lines.length ? "Your A-OK order has shipped. This package has:" : "Your A-OK order has shipped."}</p>
      ${lines.length ? `<ul>${lines.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul>` : ""}
      <p>
        ${carrierText ? `Carrier: ${escapeHtml(carrierText)}<br/>` : ""}
        ${trackingNumber ? `Tracking number: ${escapeHtml(trackingNumber)}<br/>` : ""}
        ${trackingUrl ? `<a href="${escapeHtml(trackingUrl)}">Track your package</a>` : ""}
        ${!trackingNumber && !trackingUrl ? "This package has no tracking number." : ""}
      </p>
      <p>Questions: <a href="mailto:${contact}">${contact}</a>, from the address you ordered with. No order number needed. Damaged or wrong item: <a href="${escapeHtml(returnsUrl)}">returns</a>.</p>
      <p>A-OK</p>
    </div>
  `;

  return { subject: "Your A-OK order has shipped", text, html };
}

/* ------------------------------------------------------------------ handling one event */

export type ShippedDeps = {
  settings?: PrintfulSettings;
  /** For Printful's API. */
  fetch?: FetchLike;
  /** Sends the buyer's email; throws on failure. Defaults to Resend. */
  sendEmail?: (to: string, email: BuyerEmail, idempotencyKey: string) => Promise<void>;
  /** Runs `fn` at most once per key. Defaults to Redis (runOnce in app/lib/kv). */
  once?: (key: string, fn: () => Promise<void>) => Promise<void>;
};

export type ShippedOutcome =
  /** The buyer was emailed now, or already had been for this package. */
  | { status: "emailed"; printfulId: number; shipmentId: number }
  /** Nothing to email, and nothing a retry would change. */
  | { status: "skipped"; reason: string }
  /** Can't be done now; Printful should send the event again. */
  | { status: "retry"; reason: string };

/** A simple email address check: enough to refuse junk, not to judge deliverability. */
const EMAIL = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;

/**
 * Emails the buyer about one shipped package, once. Never throws for an outcome it can name; a
 * failed lookup or email comes back as "retry", so the route answers with an error and Printful
 * tries again.
 */
export async function handleShippedEvent(event: ShippedEvent, deps: ShippedDeps = {}): Promise<ShippedOutcome> {
  const settings = deps.settings ?? printfulSettings();
  if (!settings.token) return { status: "retry", reason: "PRINTFUL_API_TOKEN isn't set, so the order can't be looked up" };

  let order: PrintfulOrderDetail | null;
  try {
    order = await getPrintfulOrder(event.orderId, settings, deps.fetch ?? fetch);
  } catch (error) {
    return { status: "retry", reason: `Printful order lookup failed: ${maskPrintfulSecrets(errorForLog(error), settings)}` };
  }
  if (!order || order.id !== event.orderId) return { status: "skipped", reason: `Printful has no order ${event.orderId}` };
  if (event.externalId && order.external_id !== event.externalId) {
    return { status: "skipped", reason: `Printful order ${order.id} doesn't have reference ${event.externalId}` };
  }

  const shipment = (order.shipments ?? []).find((item) => item.id === event.shipmentId);
  // The event names a package the order doesn't show yet: ask Printful to send it again later.
  if (!shipment) return { status: "retry", reason: `Printful order ${order.id} has no shipment ${event.shipmentId} yet` };

  const to = order.recipient?.email?.trim() ?? "";
  if (!EMAIL.test(to)) return { status: "skipped", reason: `Printful order ${order.id} has no usable buyer email` };

  const key = `printful-shipped:${order.id}:${shipment.id}`;
  const send = deps.sendEmail ?? sendBuyerEmail;
  const once = deps.once ?? runOnce;
  try {
    await once(key, () => send(to, shippedEmail(order!, shipment), key.replace(/:/g, "-")));
  } catch (error) {
    return { status: "retry", reason: `shipped email for ${key} not sent: ${errorForLog(error)}` };
  }
  return { status: "emailed", printfulId: order.id, shipmentId: shipment.id };
}

/** How long Resend gets to answer, so a slow one can't use up a webhook run's time. */
const EMAIL_TIMEOUT_MS = 8_000;

/**
 * Emails the buyer through Resend, with the shop's sender. Throws on failure. Resend drops a repeat
 * of the same idempotency key within 24 hours (409 for one with other content: already sent). Its other
 * 409 means the first try is still under way, which says nothing yet about how that one ends.
 */
export async function sendBuyerEmail(to: string, email: BuyerEmail, idempotencyKey: string): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error("RESEND_API_KEY isn't set");

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({
      from: process.env.ORDER_EMAIL_FROM || "A-OK <orders@a-ok.ai>",
      to: [to],
      reply_to: email.replyTo,
      subject: email.subject,
      html: email.html,
      text: email.text,
    }),
    signal: AbortSignal.timeout(EMAIL_TIMEOUT_MS),
  }).catch((error: Error) => {
    throw new Error(`Resend didn't answer (${error.message}), so the email may or may not have gone out`);
  });
  if (response.status === 409) {
    if (!(await response.text()).includes("concurrent_idempotent_requests")) return;
    throw new Error("Resend was still busy with the first try, so the email may or may not have gone out");
  }
  if (!response.ok) {
    // Resend's error text can echo the address, so only the status is kept.
    throw new Error(`Resend answered ${response.status}`);
  }
}
