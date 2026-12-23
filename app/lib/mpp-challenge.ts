import { createHmac, randomBytes, timingSafeEqual } from 'crypto';

/**
 * The payment request (challenge) and receipt of the Machine Payments Protocol's "Payment" HTTP
 * auth scheme, as the paymentauth.org drafts set them out (core scheme, charge intent, Stripe
 * charge method), for the agent purchase route (app/api/mpp/purchase/route.ts).
 *
 * - The request is JSON in canonical form (JCS), sent base64url without padding.
 * - Its id is "<issued>.<random>.<HMAC>": the second it was issued, a random part that makes every
 *   payment request its own, and an HMAC over both, realm, method, intent, request and expires, so
 *   the shop can tell a payment request it issued, unaltered and unexpired, from any other.
 * - The receipt is base64url JSON: method, reference (the PaymentIntent), status and timestamp.
 */

export const MPP_REALM = 'a-ok.ai';
export const MPP_METHOD = 'stripe';
export const MPP_INTENT = 'charge';

/** How long a payment request can be paid: long enough for a wallet to ask its owner first. */
export const CHALLENGE_LIFETIME_MS = 30 * 60 * 1000;

/** Problem types for RFC 9457 bodies, from the core draft. */
export const PROBLEM_TYPES = {
  paymentRequired: 'https://paymentauth.org/problems/payment-required',
  invalidChallenge: 'https://paymentauth.org/problems/invalid-challenge',
  paymentExpired: 'https://paymentauth.org/problems/payment-expired',
} as const;

export type Problem = { type: string; title: string; detail: string };

/** The auth-params of one payment request, as sent in WWW-Authenticate and echoed in a credential. */
export interface ChallengeParams {
  id: string;
  realm: string;
  method: string;
  intent: string;
  request: string;
  expires?: string;
  digest?: string;
  opaque?: string;
}

/**
 * JSON in canonical form (RFC 8785, JCS) for the plain values the shop sends: keys sorted, no
 * spaces. Numbers here are whole, so JSON.stringify writes them as JCS does.
 */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry === undefined ? null : entry)).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

const toBase64url = (text: string) => Buffer.from(text, 'utf8').toString('base64url');

/**
 * The key that signs payment request ids, derived from the Stripe secret key as Stripe's own
 * MPP sample does, so no new setting is needed. Null when Stripe isn't set up.
 */
function signingKey(): Buffer | null {
  const secret = process.env.STRIPE_SECRET_KEY?.trim();
  if (!secret) return null;
  return createHmac('sha256', secret).update('mpp-challenge-signing').digest();
}

/** A payment request's id: its own part, "<issued>.<random>", then the HMAC. */
const ID_FORM = /^((\d{10})\.[\w-]{12})\.[\w-]{43}$/;

/**
 * The id binding: HMAC-SHA256 of "own|realm|method|intent|request|expires|digest|opaque", base64url,
 * after the id's own part. The first ids the shop issued have no own part, only the HMAC; they still pay.
 */
function bindingId(own: string | undefined, params: Omit<ChallengeParams, 'id'>, key: Buffer): string {
  const input = [params.realm, params.method, params.intent, params.request, params.expires ?? '', params.digest ?? '', params.opaque ?? ''];
  const hmac = createHmac('sha256', key).update((own ? [own, ...input] : input).join('|')).digest('base64url');
  return own ? `${own}.${hmac}` : hmac;
}

/**
 * When a payment request was issued, in ms, as its id says. Null for an id without that: one issued
 * before ids had it, or an agent's own.
 */
export function issuedAt(id: string | undefined): number | null {
  const issued = ID_FORM.exec(id ?? '')?.[2];
  return issued ? Number(issued) * 1000 : null;
}

/** RFC 3339, to the second. */
const rfc3339 = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

/** A new payment request for the given request object, or null when Stripe isn't set up. */
export function issueChallenge(request: Record<string, unknown>, now = Date.now()): ChallengeParams | null {
  const key = signingKey();
  if (!key) return null;
  const params = {
    realm: MPP_REALM,
    method: MPP_METHOD,
    intent: MPP_INTENT,
    request: toBase64url(canonicalJson(request)),
    expires: rfc3339(now + CHALLENGE_LIFETIME_MS),
  };
  const own = `${Math.floor(now / 1000)}.${randomBytes(9).toString('base64url')}`;
  return { id: bindingId(own, params, key), ...params };
}

/** The WWW-Authenticate header value for a payment request. */
export function wwwAuthenticate(challenge: ChallengeParams): string {
  const params: Array<[string, string | undefined]> = [
    ['id', challenge.id],
    ['realm', challenge.realm],
    ['method', challenge.method],
    ['intent', challenge.intent],
    ['request', challenge.request],
    ['expires', challenge.expires],
  ];
  return `Payment ${params.filter(([, value]) => value !== undefined).map(([name, value]) => `${name}="${value}"`).join(', ')}`;
}

/** Whether a credential echoes a whole payment request (not only its id), so it can be checked. */
export function isWholeChallenge(echo: unknown): echo is Record<string, unknown> {
  return Boolean(echo && typeof echo === 'object' && typeof (echo as { request?: unknown }).request === 'string');
}

/**
 * The total, in cents, that a payment request echoed whole asked for, or null if it can't be read.
 * Not checked in any way: only for finding an order already paid at that total, never for a charge.
 */
export function echoedCents(echo: Record<string, unknown>): number | null {
  try {
    const cents = Number(JSON.parse(Buffer.from(String(echo.request), 'base64url').toString('utf8'))?.amount);
    return Number.isSafeInteger(cents) ? cents : null;
  } catch {
    return null;
  }
}

export type ChallengeCheck =
  | { ok: true; request: Record<string, unknown> }
  | { ok: false; problem: Problem };

const invalid = (detail: string): ChallengeCheck => ({
  ok: false,
  problem: { type: PROBLEM_TYPES.invalidChallenge, title: 'Invalid Challenge', detail },
});

/**
 * Checks a payment request echoed whole in a credential: issued by this shop, unaltered, for this
 * realm, method and intent, and not expired. Returns its decoded request object.
 */
export function verifyChallenge(echo: Record<string, unknown>, now = Date.now()): ChallengeCheck {
  const text = (name: string) => (typeof echo[name] === 'string' ? (echo[name] as string) : undefined);
  const params = {
    realm: text('realm') ?? '',
    method: text('method') ?? '',
    intent: text('intent') ?? '',
    request: text('request') ?? '',
    expires: text('expires'),
    digest: text('digest'),
    opaque: text('opaque'),
  };
  const id = text('id');
  const key = signingKey();
  if (!id || !key) return invalid('This payment request was not issued by this shop.');

  const expected = Buffer.from(bindingId(ID_FORM.exec(id)?.[1], params, key));
  const given = Buffer.from(id);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    return invalid('This payment request was not issued by this shop, or was changed after.');
  }
  if (params.realm !== MPP_REALM || params.method !== MPP_METHOD || params.intent !== MPP_INTENT) {
    return invalid(`This shop takes only realm "${MPP_REALM}", method "${MPP_METHOD}", intent "${MPP_INTENT}".`);
  }
  const expires = params.expires ? Date.parse(params.expires) : NaN;
  if (!Number.isFinite(expires) || expires <= now) {
    return {
      ok: false,
      problem: { type: PROBLEM_TYPES.paymentExpired, title: 'Payment Expired', detail: 'This payment request has expired.' },
    };
  }
  try {
    const request: unknown = JSON.parse(Buffer.from(params.request, 'base64url').toString('utf8'));
    if (request && typeof request === 'object' && !Array.isArray(request)) return { ok: true, request: request as Record<string, unknown> };
  } catch {
    // Falls through: our own signed request always parses.
  }
  return invalid('This payment request could not be read.');
}

/** The Payment-Receipt header value for a Stripe payment that succeeded. */
export function paymentReceipt(paymentIntentId: string, paidAtMs: number): string {
  return toBase64url(
    canonicalJson({ method: MPP_METHOD, reference: paymentIntentId, status: 'success', timestamp: rfc3339(paidAtMs) })
  );
}
