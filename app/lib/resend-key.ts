import { ownerEmailRecipients } from "@/app/lib/paid-orders";

/*
 * Whether Resend, which sends the shop's emails, accepts RESEND_API_KEY. The build log says so
 * (scripts/automatic-orders-line.ts), from one read-only request that sends no email.
 */

type Env = Record<string, string | undefined>;
type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** "refused" is Resend saying no to the key itself; "no-answer" says nothing about the key. */
export type ResendKeyCheck =
  | { kind: "unset" }
  | { kind: "accepted"; access: "full" | "sending only" }
  | { kind: "refused"; status: number }
  | { kind: "no-answer"; why: "timed-out" | "unreachable" | number };

/** Short, so the build never waits long on it. */
export const RESEND_KEY_TIMEOUT_MS = 5_000;

/** Resend's error names for a key it won't take (https://resend.com/docs/api-reference/errors). */
const REFUSALS = new Set(["missing_api_key", "invalid_api_key", "restricted_api_key", "suspended_api_key"]);

/**
 * Asks Resend for the account's list of domains (GET /domains), which changes nothing and sends nothing.
 * A key with full access gets the list. A working key that may only send gets a 401 named
 * "restricted_api_key"; the same name with a 403 is a key that isn't active. A wrong or deleted key gets
 * a "validation_error" whose message says the API key is invalid. Any other answer, such as a rate limit
 * or an outage, is not about the key. Never throws, and keeps nothing Resend wrote except a status number.
 */
export async function checkResendKey(
  env: Env = process.env,
  options: { fetch?: Fetch; timeoutMs?: number } = {}
): Promise<ResendKeyCheck> {
  const key = env.RESEND_API_KEY?.trim();
  if (!key) return { kind: "unset" };
  const signal = AbortSignal.timeout(options.timeoutMs ?? RESEND_KEY_TIMEOUT_MS);
  try {
    const response = await (options.fetch ?? fetch)("https://api.resend.com/domains", {
      method: "GET",
      // Resend turns away requests without a User-Agent before it looks at the key.
      headers: { Authorization: `Bearer ${key}`, "User-Agent": "a-ok-shop" },
      cache: "no-store",
      signal,
    });
    const { status } = response;
    if (response.ok) {
      await response.body?.cancel().catch(() => {});
      return { kind: "accepted", access: "full" };
    }
    const text = await response.text();
    const { name, message } = errorIn(text);
    if (status === 401 && name === "restricted_api_key") return { kind: "accepted", access: "sending only" };
    if (REFUSALS.has(name) || (name === "validation_error" && /\bapi key\b/i.test(message))) return { kind: "refused", status };
    return { kind: "no-answer", why: status };
  } catch {
    return { kind: "no-answer", why: signal.aborted ? "timed-out" : "unreachable" };
  }
}

/** The name and message of Resend's error, or empty strings when the answer isn't one. */
function errorIn(text: string): { name: string; message: string } {
  try {
    const body = JSON.parse(text) as { name?: unknown; message?: unknown } | null;
    return {
      name: typeof body?.name === "string" ? body.name : "",
      message: typeof body?.message === "string" ? body.message : "",
    };
  } catch {
    return { name: "", message: "" };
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
