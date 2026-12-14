import { MIN_WEBHOOK_SECRET_LENGTH } from "@/app/lib/printful-shipments";
import { printfulFetch, PrintfulError, type PrintfulSettings } from "@/app/lib/printful";

/*
 * Points Printful's "package shipped" webhook at the shop (app/api/printful/webhook), from the shop's
 * own server, so nobody has to run scripts/register-printful-webhook.mjs with the token and secret
 * on a computer of their own. Used by app/api/printful/webhook/setup.
 *
 * It only ever moves Printful towards one state: the shop's own address, with the current secret,
 * listing "package_shipped" (plus any events already on that address). It never replaces another
 * address: Printful's v1 API keeps one webhook address per store, so that stays a person's choice.
 * It reads Printful back after a change, and says what Printful lists. It writes only when Printful's
 * answer reads clearly as "no address set" or the shop's own: an answer in any other shape is an
 * error, and nothing is changed. The secret and the key never leave this file: answers carry the
 * address without its query, an error's reason is the shop's own words, and Printful's text goes
 * only into `detail`, for the server log, with both masked.
 */

export const SHIPPED_EVENT = "package_shipped";

const REQUEST_TIMEOUT_MS = 15_000;

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export type WebhookSetupResult =
  /** Printful already sent shipped events to the shop: nothing changed. */
  | { status: "already"; address: string; events: string[] }
  /** Printful now sends shipped events to the shop, as read back from Printful. */
  | { status: "registered"; address: string; events: string[] }
  /** Printful sends events to another address. Nothing changed: replacing it is a person's choice. */
  | { status: "other-address"; events: string[] }
  /** The shop lacks a setting it needs. Nothing was asked of Printful. */
  | { status: "not-configured"; reason: string }
  /**
   * Printful refused, didn't answer, gave an answer that can't be read, or didn't keep the change.
   * `reason` is the shop's own words, safe to show anyone. `detail` is for the server log only: it
   * may hold Printful's text, with the key and the secret masked.
   */
  | { status: "error"; reason: string; detail: string };

type PrintfulWebhook = { url: string; types: string[] };

/** The address Printful calls: the shop's webhook, with the secret as its token. */
export function shopWebhookUrl(siteUrl: string, secret: string): string {
  return `${siteUrl.replace(/\/+$/, "")}/api/printful/webhook?token=${encodeURIComponent(secret)}`;
}

function withoutQuery(url: string): string {
  return url.split(/[?#]/)[0];
}

/** A failed step: `reason` is the shop's own words for anyone, `detail` is for the log. */
class SetupError extends Error {
  readonly reason: string;
  readonly detail: string;

  constructor(reason: string, detail: string) {
    super(detail);
    this.reason = reason;
    this.detail = detail;
  }
}

/**
 * Printful v1's webhook answer: `{ result: { url: string | null, types: string[] } }`. Anything else,
 * an OK status with no body, HTML or another shape included, is null, so the caller changes nothing.
 * A url of null or "" means no address is set.
 */
export function readWebhookAnswer(json: unknown): PrintfulWebhook | null {
  if (!json || typeof json !== "object") return null;
  const result = (json as { result?: unknown }).result;
  if (!result || typeof result !== "object" || Array.isArray(result)) return null;
  const { url, types } = result as { url?: unknown; types?: unknown };
  if (url !== null && typeof url !== "string") return null;
  if (!Array.isArray(types) || !types.every((type) => typeof type === "string")) return null;
  return { url: url ?? "", types };
}

/**
 * Sets Printful's webhook to the shop's address for shipped packages, unless it already is, and
 * never over another address. Safe to call any number of times.
 */
export async function ensureShippedWebhook(
  settings: Pick<PrintfulSettings, "token" | "storeId" | "siteUrl">,
  secret: string | undefined,
  fetchImpl: FetchLike = fetch
): Promise<WebhookSetupResult> {
  const token = settings.token;
  if (!token) return { status: "not-configured", reason: "PRINTFUL_API_TOKEN isn't set" };
  if (!secret || secret.length < MIN_WEBHOOK_SECRET_LENGTH) {
    return { status: "not-configured", reason: `PRINTFUL_WEBHOOK_SECRET isn't set, or is under ${MIN_WEBHOOK_SECRET_LENGTH} characters` };
  }
  if (!settings.siteUrl.startsWith("https://")) {
    return { status: "not-configured", reason: "the site address doesn't start with https://" };
  }

  const url = shopWebhookUrl(settings.siteUrl, secret);
  const address = withoutQuery(url);
  // Longest first, so a value that holds another is masked whole.
  const hidden = [secret, encodeURIComponent(secret), token, encodeURIComponent(token)].sort((a, b) => b.length - a.length);
  const mask = (text: string) =>
    hidden.reduce((masked, value) => masked.split(value).join(value === token || value === encodeURIComponent(token) ? "<key>" : "<secret>"), text);

  async function printful(method: "GET" | "POST", body?: PrintfulWebhook): Promise<unknown> {
    let response: Response;
    try {
      response = await printfulFetch(settings, fetchImpl, "/webhooks", {
        method,
        body: body ? JSON.stringify(body) : undefined,
        timeoutMs: REQUEST_TIMEOUT_MS,
      });
    } catch (error) {
      if (error instanceof PrintfulError) {
        const reason = error.status === 0 ? "Printful didn't answer" : "The shop couldn't tell which Printful store to use";
        throw new SetupError(reason, `Printful store lookup: ${mask(error.message)}`);
      }
      throw new SetupError("Printful didn't answer", `Printful didn't answer ${method} /webhooks: ${mask((error as Error).message)}`);
    }
    const text = await response.text().catch(() => "");
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      // Not JSON: left null, and read as no answer.
    }
    if (!response.ok) {
      throw new SetupError(
        `Printful refused the request (HTTP ${response.status})`,
        `Printful answered ${method} /webhooks with ${response.status}: ${mask(text).slice(0, 200)}`
      );
    }
    return json;
  }

  /** Reads Printful's webhook, or stops with an error when the answer doesn't read clearly. */
  async function readWebhook(reason: string): Promise<PrintfulWebhook> {
    const json = await printful("GET");
    const webhook = readWebhookAnswer(json);
    if (!webhook) {
      throw new SetupError(reason, `Printful answered GET /webhooks with an unreadable webhook: ${mask(JSON.stringify(json) ?? "").slice(0, 200)}`);
    }
    return webhook;
  }

  try {
    const current = await readWebhook("Printful's answer couldn't be read, so nothing was changed");
    const sameAddress = current.url !== "" && withoutQuery(current.url) === address;
    if (current.url !== "" && !sameAddress) return { status: "other-address", events: current.types };
    if (current.url === url && current.types.includes(SHIPPED_EVENT)) {
      return { status: "already", address, events: current.types };
    }

    // Keeps events already on the shop's address; an old secret there is replaced by the current one.
    const types = Array.from(new Set([...(sameAddress ? current.types : []), SHIPPED_EVENT]));
    await printful("POST", { url, types });

    const after = await readWebhook("Printful answered the change, but its webhook couldn't be read back");
    if (after.url !== url || !after.types.includes(SHIPPED_EVENT)) {
      return {
        status: "error",
        reason: "Printful answered the change, but doesn't list the shop's address for shipped packages",
        detail: `Printful lists ${withoutQuery(after.url) || "no address"} for [${after.types.join(", ")}]`,
      };
    }
    return { status: "registered", address, events: after.types };
  } catch (error) {
    if (error instanceof SetupError) return { status: "error", reason: error.reason, detail: error.detail };
    throw error;
  }
}
