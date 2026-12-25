import { ownerEmailRecipients } from "@/app/lib/paid-orders";

/*
 * Whether Resend, which sends the shop's emails, accepts RESEND_API_KEY. The build log says so
 * (scripts/automatic-orders-line.ts), from one read-only request that sends no email.
 */

type Env = Record<string, string | undefined>;
type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * "unsendable" is a key that no request can carry; "refused" is Resend saying no to the key itself;
 * "no-answer" says nothing about the key.
 */
export type ResendKeyCheck =
  | { kind: "unset" }
  | { kind: "unsendable" }
  | { kind: "accepted"; access: "full" | "sending only" }
  | { kind: "refused"; status: number }
  | { kind: "no-answer"; why: "timed-out" | "unreachable" | number };

/** When the check stops waiting. A connection that stalls while opening can hold the script a few seconds longer. */
export const RESEND_KEY_TIMEOUT_MS = 5_000;
/** Far more than a list of domains or an error needs; a longer answer isn't read to its end. */
export const RESEND_ANSWER_MAX_BYTES = 256 * 1024;

/** Resend's error names for a key it won't take (https://resend.com/docs/api-reference/errors). */
const REFUSALS = new Set(["missing_api_key", "invalid_api_key", "restricted_api_key", "suspended_api_key"]);

/**
 * Asks Resend for the account's list of domains (GET /domains), which changes nothing and sends nothing.
 * The key goes exactly as it is set, as the shop's emails send it, so a stray character counts here too.
 * A key with full access gets the list. A working key that may only send gets a 401 named
 * "restricted_api_key"; the same name with a 403 is a key that isn't active. A wrong or deleted key gets
 * a "validation_error" whose message says the API key is invalid. Any other answer, such as a rate limit,
 * an outage, a redirect (not followed) or a page that isn't the list, is not about the key. Never throws,
 * and keeps nothing Resend wrote except a status number.
 */
export async function checkResendKey(
  env: Env = process.env,
  options: { fetch?: Fetch; timeoutMs?: number } = {}
): Promise<ResendKeyCheck> {
  const key = env.RESEND_API_KEY;
  if (!key?.trim()) return { kind: "unset" };
  const headers = headersWith(key);
  if (!headers) return { kind: "unsendable" };
  const signal = AbortSignal.timeout(options.timeoutMs ?? RESEND_KEY_TIMEOUT_MS);
  try {
    const response = await (options.fetch ?? fetch)("https://api.resend.com/domains", {
      method: "GET",
      headers,
      cache: "no-store",
      redirect: "manual",
      signal,
    });
    const { status } = response;
    const { data, name, message } = await readAnswer(response);
    if (response.ok) return Array.isArray(data) ? { kind: "accepted", access: "full" } : { kind: "no-answer", why: status };
    if (status === 401 && name === "restricted_api_key") return { kind: "accepted", access: "sending only" };
    if (REFUSALS.has(name) || (name === "validation_error" && /\bapi key\b/i.test(message))) return { kind: "refused", status };
    return { kind: "no-answer", why: status };
  } catch {
    return { kind: "no-answer", why: signal.aborted ? "timed-out" : "unreachable" };
  }
}

/** The request's headers with this key, or null when it holds a character that fetch won't send in one. */
function headersWith(key: string): Headers | null {
  try {
    // Resend turns away requests without a User-Agent before it looks at the key.
    const headers = new Headers({ Authorization: `Bearer ${key}`, "User-Agent": "a-ok-shop" });
    // Headers lets control characters through, and fetch then refuses them.
    return /[^\t\x20-\x7e\x80-\xff]/.test(headers.get("Authorization") ?? "") ? null : headers;
  } catch {
    // The error's own words can hold the key, so they go no further.
    return null;
  }
}

/** Resend's answer: a list's data, or an error's name and message. Empty when it is neither, or too long. */
async function readAnswer(response: Response): Promise<{ data?: unknown; name: string; message: string }> {
  const text = await readUpTo(response, RESEND_ANSWER_MAX_BYTES);
  try {
    const body = JSON.parse(text) as { data?: unknown; name?: unknown; message?: unknown } | null;
    return {
      data: body?.data,
      name: typeof body?.name === "string" ? body.name : "",
      message: typeof body?.message === "string" ? body.message : "",
    };
  } catch {
    return { name: "", message: "" };
  }
}

/** The answer's text, or "" once it passes the limit, so that an endless one can't fill the memory. */
async function readUpTo(response: Response, maxBytes: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    bytes += value.byteLength;
    if (bytes > maxBytes) {
      reader.cancel().catch(() => {});
      return "";
    }
    text += decoder.decode(value, { stream: true });
  }
}

/** Whether the owner's alert addresses end in @a-ok.ai: yes, no, or some of them. Never an address. */
function alertsGoToShopDomain(env: Env): string {
  const addresses = ownerEmailRecipients(env);
  if (addresses.length === 0) return "not set";
  const atShop = addresses.filter((address) => /@a-ok\.ai>?$/i.test(address)).length;
  return atShop === 0 ? "no" : atShop === addresses.length ? "yes" : "some of them";
}

function keyWords(check: ResendKeyCheck): string {
  switch (check.kind) {
    case "unset":
      return "not set, so nothing was checked";
    case "unsendable":
      return "UNUSABLE, it holds a character that no request can carry, such as a line break or an invisible mark, so no email can be sent with it";
    case "accepted":
      return `ACCEPTED by Resend (${check.access === "full" ? "full access" : "may only send"})`;
    case "refused":
      return `REFUSED by Resend (${check.status})`;
    case "no-answer":
      if (check.why === "timed-out") return `couldn't tell, Resend didn't answer within ${RESEND_KEY_TIMEOUT_MS / 1000} seconds`;
      if (check.why === "unreachable") return "couldn't tell, Resend couldn't be reached";
      return `couldn't tell, Resend's answer (${check.why}) wasn't about the key`;
  }
}

/** One plain line for the build log. Never the key, any part of it, or an address. */
export function resendKeyLine(check: ResendKeyCheck, env: Env = process.env): string {
  return `Email key (RESEND_API_KEY): ${keyWords(check)}. ORDER_NOTIFICATION_EMAIL ends in @a-ok.ai: ${alertsGoToShopDomain(env)}.`;
}
