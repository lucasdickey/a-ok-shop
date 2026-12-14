import { MIN_WEBHOOK_SECRET_LENGTH } from "@/app/lib/printful-shipments";
import type { PrintfulSettings } from "@/app/lib/printful";

/*
 * Points Printful's "package shipped" webhook at the shop (app/api/printful/webhook), from the shop's
 * own server, so nobody has to run scripts/register-printful-webhook.mjs with the token and secret
 * on a computer of their own. Used by app/api/printful/webhook/setup.
 *
 * It only ever moves Printful towards one state: the shop's own address, with the current secret,
 * listing "package_shipped" (plus any events already on that address). It never replaces another
 * address: Printful's v1 API keeps one webhook address per store, so that stays a person's choice.
 * It reads Printful back after a change, and says what Printful lists. The secret never leaves this
 * file: answers carry the address without its query, and Printful's error text has it masked.
 */

export const SHIPPED_EVENT = "package_shipped";

const PRINTFUL_API = "https://api.printful.com";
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
  /** Printful refused or didn't answer, or didn't keep the change. */
  | { status: "error"; reason: string };

type PrintfulWebhook = { url: string; types: string[] };

/** The address Printful calls: the shop's webhook, with the secret as its token. */
export function shopWebhookUrl(siteUrl: string, secret: string): string {
  return `${siteUrl.replace(/\/+$/, "")}/api/printful/webhook?token=${encodeURIComponent(secret)}`;
}

function withoutQuery(url: string): string {
  return url.split(/[?#]/)[0];
}

class PrintfulError extends Error {}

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
  const mask = (text: string) => text.split(secret).join("<secret>").split(encodeURIComponent(secret)).join("<secret>");

  async function printful(method: "GET" | "POST", body?: PrintfulWebhook): Promise<PrintfulWebhook> {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (settings.storeId) headers["X-PF-Store-Id"] = settings.storeId;
    if (body) headers["Content-Type"] = "application/json";
    let response: Response;
    try {
      response = await fetchImpl(`${PRINTFUL_API}/webhooks`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      throw new PrintfulError(`Printful didn't answer ${method} /webhooks: ${(error as Error).message}`);
    }
    const json = (await response.json().catch(() => null)) as {
      result?: { url?: unknown; types?: unknown } | string | null;
      error?: { message?: unknown } | null;
    } | null;
    if (!response.ok) {
      const detail = typeof json?.error?.message === "string" ? json.error.message : typeof json?.result === "string" ? json.result : "";
      throw new PrintfulError(`Printful answered ${method} /webhooks with ${response.status}${detail ? `: ${mask(detail).slice(0, 200)}` : ""}`);
    }
    const result = json && typeof json.result === "object" && json.result ? json.result : {};
    return {
      url: typeof result.url === "string" ? result.url : "",
      types: Array.isArray(result.types) ? result.types.filter((type): type is string => typeof type === "string") : [],
    };
  }

  try {
    const current = await printful("GET");
    const sameAddress = current.url !== "" && withoutQuery(current.url) === address;
    if (current.url !== "" && !sameAddress) return { status: "other-address", events: current.types };
    if (current.url === url && current.types.includes(SHIPPED_EVENT)) {
      return { status: "already", address, events: current.types };
    }

    // Keeps events already on the shop's address; an old secret there is replaced by the current one.
    const types = Array.from(new Set([...(sameAddress ? current.types : []), SHIPPED_EVENT]));
    await printful("POST", { url, types });

    const after = await printful("GET");
    if (after.url !== url || !after.types.includes(SHIPPED_EVENT)) {
      return { status: "error", reason: "Printful answered the change, but doesn't list the shop's address for shipped packages" };
    }
    return { status: "registered", address, events: after.types };
  } catch (error) {
    if (error instanceof PrintfulError) return { status: "error", reason: mask(error.message) };
    throw error;
  }
}
