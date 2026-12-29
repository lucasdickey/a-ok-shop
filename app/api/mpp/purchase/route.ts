import { getProductByHandle, isSameId, isShopOnlyDownload, orderDownloads } from '@/app/lib/catalog';
import { getStripeClient } from '@/app/lib/stripe-client';
import { chargeErrorForLog, createStripePaymentFromSPT, findStripePayment, parsePaymentAuthorization } from '@/app/lib/mpp-payment-verifier';
import { getOrder, saveOrder, type MPPOrder } from '@/app/lib/mpp-order-store';
import { errorForLog } from '@/app/lib/log-safe';
import { refuseExtraCheckout } from '@/app/lib/checkout-limit';
import { MAX_AGENT_ORDER_LINES, MAX_ITEM_ID_LENGTH } from '@/app/lib/mpp-items-metadata';
import {
  CHALLENGE_LIFETIME_MS,
  PROBLEM_TYPES,
  canonicalJson,
  echoedCents,
  isWholeChallenge,
  issueChallenge,
  issuedAt,
  paymentReceipt,
  verifyChallenge,
  wwwAuthenticate,
  type Problem,
} from '@/app/lib/mpp-challenge';
import { SITE_URL } from '@/app/lib/site';
import { createHash } from 'crypto';
import { getClothingSizes, isClothing, sizesInColor } from '@/app/lib/sizes';
import { SHIPPING_COUNTRIES } from '@/app/lib/store-checkout';
import { FLAT_SHIPPING_CENTS, FREE_SHIPPING_THRESHOLD_CENTS, shipsTo } from '@/app/lib/shipping';
import { cartShippingCountries, isUsOnly, usOnlyLineName, usOnlyNote } from '@/app/lib/us-only';
import { readDryRunValue } from '@/app/lib/checkout-labels';
import { anyValue, fieldsOf, listOf, quoteFields, unknownFields } from '@/app/lib/request-fields';
import {
  europeNote,
  europeShippingCents,
  isEuropeCountry,
  openEuropeCountries,
  shipsToEurope,
} from '@/app/lib/europe';
import type { MPPItem, MPPOrderConfirmation, MPPPaymentChallenge, MPPPurchaseRequest, MPPShipping } from '@/app/types/mpp';
import { NextRequest, NextResponse } from 'next/server';

/**
 * Seconds. While Stripe can be reached, longer than all the time limits of one purchase together: the
 * order store's (1 s for each read or save), and those for Stripe's record and the charge
 * (app/lib/mpp-payment-verifier.ts).
 */
export const maxDuration = 300;

const MAX_QUANTITY_PER_ITEM = 20;

/** How long an order sent without a payment request id is taken for a repeat of the same one: as long as the order store keeps it. */
const SAME_ORDER_MS = 30 * 24 * 60 * 60 * 1000;

/** Stripe knows a repeat of a payment by its key for at least 24 hours; an hour is left for clocks that differ. */
const REPEAT_KNOWN_MS = 23 * 60 * 60 * 1000;

const NEW_REQUEST_HINT =
  "To pay with another card, send the order without payment to get a new payment request, and send its id back in your credential's challenge field.";

const DRY_RUN_NAMES = ['dry_run', 'dryRun'];

/**
 * Other names an agent might give a test flag, in lower case with only letters and digits.
 * Any name holding "dryrun" counts too. These are refused, never ignored: an ignored test
 * flag next to a real payment credential would be a real charge.
 */
const TEST_FLAG_LOOKALIKES = new Set([
  'test', 'tests', 'testing', 'testmode', 'istest', 'sandbox', 'sandboxmode', 'simulate',
  'simulated', 'simulation', 'mock', 'livemode', 'nocharge', 'dontcharge', 'donotcharge',
]);

function looksLikeTestFlag(name: string): boolean {
  if (DRY_RUN_NAMES.includes(name)) return false;
  const plain = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  return plain.includes('dryrun') || TEST_FLAG_LOOKALIKES.has(plain);
}

/**
 * Words that ask not to charge for real, in lower case with only letters and digits. A header
 * can't be refused wholesale (browsers, proxies and Vercel add their own), so these are looked
 * for where a test guess would sit: as a header's name (X-Test-Run, X-Validate-Only), in Prefer
 * (Prefer: dry-run), and as the value of a header named like a mode or an environment
 * (X-Mode: test, X-Payment-Mode: sandbox, X-Env: test).
 */
const TEST_WORDS = new Set([
  'test', 'tests', 'testing', 'testmode', 'testrun', 'sandbox', 'sandboxmode', 'dry', 'dryrun',
  'simulate', 'simulated', 'simulation', 'mock', 'fake', 'demo', 'trial', 'noop', 'practice',
  'validate', 'validateonly', 'validation', 'checkonly', 'nocharge', 'nopayment',
]);

/** Test words that may be run together inside one longer word: XStripeTestmode, nocharge... */
const TEST_WORD_PARTS = [
  'dryrun', 'testmode', 'testrun', 'sandbox', 'livemode', 'nocharge', 'dontcharge', 'donotcharge',
  'nopayment', 'validateonly', 'checkonly',
];

/** The words of a name or value, in lower case: "X-Stripe-Test-Mode" gives x, stripe, test, mode. */
const wordsOf = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

/**
 * Whether a name or value holds a test word as one of its words (X-Stripe-Test-Mode, X-Use-Sandbox,
 * "test_mode"), as the whole of it run together (X-ValidateOnly), or run into a longer word
 * (X-Testmode-Flag). Words that only contain one, like "attestation" or "contest", don't count.
 */
function hasTestWord(text: string): boolean {
  const words = wordsOf(text);
  const plain = words.join('');
  return words.some((word) => TEST_WORDS.has(word)) || TEST_WORDS.has(plain) || TEST_WORD_PARTS.some((part) => plain.includes(part));
}

/**
 * A header named like a test flag: X-Test-Run, X-Stripe-Test-Mode, X-Use-Sandbox, X-Noop,
 * X-Stripe-Livemode, X-Live... The shop reads no flag from a header, so any of these would be
 * ignored next to a real payment credential.
 */
function isTestHeaderName(name: string): boolean {
  const unprefixed = name.replace(/^x-/i, '');
  return hasTestWord(unprefixed) || wordsOf(unprefixed).includes('live');
}

/** Headers named like a mode or an environment: X-Mode, X-Payment-Mode, X-Env, X-Stage... */
const MODE_HEADER_WORDS = new Set(['mode', 'env', 'environment', 'stage']);

/** Prefer: dry-run, or a mode or environment header set to a test word (X-Mode: test). */
function hasTestLookingValue(name: string, value: string): boolean {
  const lower = name.toLowerCase();
  // Preferences are comma-separated, each "name" or "name=value", with ;-separated parameters.
  if (lower === 'prefer') return hasTestWord(value);
  const words = wordsOf(lower.replace(/^x-/, ''));
  const named = words.some((word) => MODE_HEADER_WORDS.has(word)) || /(mode|env|environment)$/.test(words.join(''));
  return named && hasTestWord(value);
}

/** Every key of a parsed JSON body, at any depth, with where it sits (like shipping.address.city). */
function bodyKeys(value: unknown, at = ''): Array<{ name: string; path: string }> {
  if (Array.isArray(value)) return value.flatMap((entry, i) => bodyKeys(entry, `${at}[${i}]`));
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([name, entry]) => {
    const path = at ? `${at}.${name}` : name;
    return [{ name, path }, ...bodyKeys(entry, path)];
  });
}

/**
 * Reads the dry-run flag: `dry_run` or `dryRun`, once, at the top of the JSON body or in the
 * query string. Anything that could be a test flag the shop would otherwise miss is refused
 * before any charge, because missing it means a real payment:
 * - a value it can't read (2, "maybe", null, a list), rather than reading it as "no";
 * - a misspelt or other test-flag name (dryrun, DRY_RUN, dry-run, test_mode, sandbox, an
 *   X-Dry-Run header...), in the body at any depth, the query string or the headers;
 * - the flag given more than once (twice in the query, in both body and query, both
 *   spellings, or a key repeated in the JSON text, of which JSON.parse keeps only the last),
 *   or not at the top of the body.
 */
function readDryRun(
  rawBody: string,
  body: Record<string, unknown>,
  query: URLSearchParams,
  headers: Headers
): boolean | { error: string } {
  const refuse = (why: string) => ({ error: `${why} Nothing was charged.` });
  const quoted = (name: string) => JSON.stringify(name.slice(0, 40));

  for (const { name, path } of bodyKeys(body)) {
    if (looksLikeTestFlag(name)) {
      return refuse(`Unknown flag ${quoted(path)}: the test flag is dry_run (true or false).`);
    }
    if (DRY_RUN_NAMES.includes(name) && path !== name) {
      return refuse(`dry_run goes at the top of the body, not in ${quoted(path)}.`);
    }
  }
  for (const name of Array.from(new Set(query.keys()))) {
    if (looksLikeTestFlag(name)) {
      return refuse(`Unknown query flag ${quoted(name)}: the test flag is dry_run (true or false).`);
    }
  }
  for (const [name, value] of Array.from(headers.entries())) {
    if (looksLikeTestFlag(name.replace(/^x-/, '')) || isTestHeaderName(name)) {
      return refuse(`Unknown header ${quoted(name)}: send the test flag as dry_run, in the body or the query string.`);
    }
    if (hasTestLookingValue(name, value)) {
      return refuse(
        `Header ${quoted(`${name}: ${value}`)} looks like a test flag, but the shop reads none from headers: send dry_run, in the body or the query string.`
      );
    }
  }

  const given: unknown[] = [];
  for (const name of DRY_RUN_NAMES) {
    if (Object.prototype.hasOwnProperty.call(body, name)) given.push(body[name]);
  }
  const inBody = given.length;
  for (const name of DRY_RUN_NAMES) given.push(...query.getAll(name));
  // JSON.parse keeps only the last of a repeated key, so count the keys as written.
  const unescaped = rawBody.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  const written = (unescaped.match(/"(?:dry_run|dryRun)"\s*:/g) ?? []).length;
  if (given.length > 1 || written > inBody) {
    return refuse('dry_run was sent more than once. Send it once, in the body or the query string.');
  }
  if (given.length === 0) return false;

  const dryRun = readDryRunValue(given[0]);
  return dryRun ?? refuse('dry_run must be true or false.');
}

/** Every field the purchase reads. Anything else is refused before any charge, never ignored. */
const PURCHASE_FIELDS = fieldsOf({
  items: listOf(fieldsOf({ handle: anyValue, variantId: anyValue, quantity: anyValue, size: anyValue, color: anyValue })),
  email: anyValue,
  currency: anyValue,
  shipping: fieldsOf({
    name: anyValue,
    address: fieldsOf({
      line1: anyValue,
      line2: anyValue,
      city: anyValue,
      state: anyValue,
      postal_code: anyValue,
      country: anyValue,
    }),
  }),
  agentId: anyValue,
  dry_run: anyValue,
  dryRun: anyValue,
});

const KNOWN_FIELDS_HINT =
  'The purchase takes items ({ handle, variantId, quantity, size, color }), email, shipping ({ name, address: { line1, line2, city, state, postal_code, country } }), agentId, currency ("USD") and dry_run. To test without paying, send "dry_run": true.';

/**
 * Query parameters that say nothing about the order: Vercel's preview access, which a preview
 * deployment's link may carry. Tracking tags (utm_source and the like) are not let through: #94
 * refuses every one, and a tag can't be told apart from a test label (utm_source=smoketest), so
 * they stay refused with nothing charged, and the agent is told to send the order without them.
 */
const HARMLESS_QUERY_PARAMETERS = new Set(['x-vercel-protection-bypass', 'x-vercel-set-bypass-cookie']);

function isHarmlessQueryParameter(name: string): boolean {
  return HARMLESS_QUERY_PARAMETERS.has(name.toLowerCase());
}

/**
 * The extras an agent may add, checked so they never mislead: `currency` must be USD, the only
 * one the shop charges in, and each item's `color`, if given, must be a name. Returns each item's
 * color, in order, or why the request is refused. The color isn't kept on the order: its variant
 * decides what is printed, so a retry with or without it is still the same order.
 */
function readExtras(body: Record<string, unknown>): { colors: Array<string | undefined> } | { error: string } {
  const { currency } = body;
  if (currency !== undefined && currency !== null && !(typeof currency === 'string' && currency.trim().toUpperCase() === 'USD')) {
    return { error: 'The shop charges in US dollars only: send "currency": "USD", or leave it out. Nothing was charged.' };
  }
  const colors: Array<string | undefined> = [];
  const items = Array.isArray(body.items) ? body.items : [];
  for (let i = 0; i < items.length; i++) {
    const color = (items[i] as Record<string, unknown> | null)?.color;
    if (color === undefined || color === null) {
      colors.push(undefined);
    } else if (typeof color === 'string') {
      colors.push(color.trim() || undefined);
    } else {
      return { error: `items[${i}].color must be a color name, like "White", or left out. Nothing was charged.` };
    }
  }
  return { colors };
}

type VariantOptions = { id: string; availableForSale?: boolean; selectedOptions?: Array<{ name: string; value: string }> };

const optionOf = (variant: VariantOptions, name: string) =>
  variant.selectedOptions?.find((option) => option.name.toLowerCase() === name)?.value;

/**
 * An item's color is optional, since its variant already decides what is printed. When given, it
 * must be that variant's color (in any capitals). A clash is refused, naming the variant to use,
 * rather than settled by a guess: this purchase charges at once, so a guess could pay for the
 * wrong shirt. Returns the refusal, or null.
 */
function colorClash(
  product: { title: string; options?: Array<{ name: string; values: string[] }>; variants: { edges: Array<{ node: VariantOptions }> } },
  variant: VariantOptions,
  color: string | undefined,
  size: string | undefined,
  index: number
): string | null {
  if (!color) return null;
  const wanted = color.toLowerCase();
  const variantColor = optionOf(variant, 'color');
  if (variantColor?.toLowerCase() === wanted) return null;

  const shown = JSON.stringify(color.slice(0, 30));
  const colors = product.options?.find((option) => option.name.toLowerCase() === 'color')?.values ?? [];
  if (!variantColor && colors.length === 0) {
    return `${product.title} has no color to choose: leave out items[${index}].color. Nothing was charged.`;
  }
  const variantSize = size ?? optionOf(variant, 'size');
  const inColor = product.variants.edges
    .map((edge) => edge.node)
    .filter((node) => node.availableForSale !== false && optionOf(node, 'color')?.toLowerCase() === wanted);
  const match = inColor.find((node) => !variantSize || !optionOf(node, 'size') || optionOf(node, 'size') === variantSize) ?? inColor[0];
  if (match) {
    return `items[${index}]: variant ${variant.id} is ${product.title} in ${variantColor ?? 'its only color'}, not ${shown}. For ${optionOf(match, 'color')}, send variantId ${match.id}. Nothing was charged.`;
  }
  return `items[${index}]: ${product.title} comes in ${colors.join(', ')}; ${shown} isn't one of them. Nothing was charged.`;
}

/**
 * Refuses a body field or query parameter the purchase doesn't read. readDryRun runs first, so a
 * misspelt test flag gets its own message; this catches every other guess (test_run, preview,
 * "mode": "test", ?validate_only=1...), which would otherwise be ignored and the order charged.
 */
function refuseUnknownFields(body: unknown, query: URLSearchParams): { error: string } | null {
  const inBody = unknownFields(body, PURCHASE_FIELDS);
  if (inBody.length > 0) {
    const what = inBody.length === 1 ? 'Unknown field' : 'Unknown fields';
    return { error: `${what} ${quoteFields(inBody)}. ${KNOWN_FIELDS_HINT} Nothing was charged.` };
  }
  const inQuery = Array.from(new Set(query.keys())).filter(
    (name) => !DRY_RUN_NAMES.includes(name) && !isHarmlessQueryParameter(name)
  );
  if (inQuery.length > 0) {
    const what = inQuery.length === 1 ? 'Unknown query parameter' : 'Unknown query parameters';
    return {
      error: `${what} ${quoteFields(inQuery)}: the only one the purchase reads is dry_run (Vercel's preview-access parameters are let through; tracking tags like utm_source are not, so send the order without them). Nothing was charged.`,
    };
  }
  return null;
}

/** One priced line of an agent order. */
type PricedLine = {
  handle: string;
  variantId: string;
  quantity: number;
  price: number;
  title: string;
  size?: string;
  color?: string;
};

/** Checks the request shape, keeping only the fields we use. */
function parsePurchaseRequest(raw: unknown): MPPPurchaseRequest | { error: string } {
  if (!raw || typeof raw !== 'object') return { error: 'Request body must be a JSON object' };
  const { items, agentId, email } = raw as Record<string, unknown>;
  const shapeError = {
    error: `\`items\` must be a non-empty array of { handle, variantId, quantity (1-${MAX_QUANTITY_PER_ITEM}), size }; tees and hoodies need a size`,
  };
  if (!Array.isArray(items) || items.length === 0) return shapeError;
  // Stripe keeps the order's lines with its payment, one key each for a long order (mpp-items-metadata.ts).
  if (items.length > MAX_AGENT_ORDER_LINES) {
    return { error: `An order can have at most ${MAX_AGENT_ORDER_LINES} lines. Nothing was charged.` };
  }

  const parsedItems: MPPItem[] = [];
  for (const entry of items) {
    if (!entry || typeof entry !== 'object') return shapeError;
    const { handle, variantId, quantity, size } = entry as Record<string, unknown>;
    if (typeof handle !== 'string' || !handle || typeof variantId !== 'string' || !variantId) return shapeError;
    // Real handles and variant ids are far shorter: a longer one is no product of ours.
    if (handle.length > MAX_ITEM_ID_LENGTH || variantId.length > MAX_ITEM_ID_LENGTH) {
      return { error: `\`handle\` and \`variantId\` are at most ${MAX_ITEM_ID_LENGTH} characters, as the catalog gives them. Nothing was charged.` };
    }
    if (typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY_PER_ITEM) {
      return shapeError;
    }
    parsedItems.push({ handle, variantId, quantity, size: typeof size === 'string' && size ? size : undefined });
  }

  const parsedShipping = parseShipping((raw as Record<string, unknown>).shipping);
  if (parsedShipping && 'error' in parsedShipping) return parsedShipping;

  return {
    items: parsedItems,
    agentId: typeof agentId === 'string' && agentId ? agentId.slice(0, 100) : undefined,
    email: typeof email === 'string' && email ? email.slice(0, 254) : undefined,
    shipping: parsedShipping,
  };
}

const SHIPPING_ERROR =
  `\`shipping\` must be { name, address: { line1, line2?, city, state, postal_code, country } } with country ${SHIPPING_COUNTRIES.join(' or ')}`;

/** Where an agent may send an order: the US and Canada, and any European country whose setting is on (europe.ts). */
function shippingCountries(): string[] {
  return [...SHIPPING_COUNTRIES, ...openEuropeCountries()];
}

/** The address rule in words. While no European country is open it is SHIPPING_ERROR, as it always was. */
function shippingError(): string {
  const countries = shippingCountries();
  if (countries.length === SHIPPING_COUNTRIES.length) return SHIPPING_ERROR;
  return `\`shipping\` must be { name, address: { line1, line2?, city, state (US and CA), postal_code, country } } with country ${countries.slice(0, -1).join(', ')} or ${countries[countries.length - 1]}`;
}

/**
 * The three-letter codes (ISO 3166-1 alpha-3) of the countries the shop can ship to, the US and Canada
 * and each European country it has a setting for (europe.ts), so an agent that sends "USA" or "CAN" is
 * read as US or CA. Whether a European country is open is checked after, as for its two-letter code.
 */
const THREE_LETTER_CODES: Readonly<Record<string, string>> = {
  USA: 'US',
  CAN: 'CA',
  GBR: 'GB',
  NLD: 'NL',
  DEU: 'DE',
  NOR: 'NO',
};

/**
 * The address's country as a two-letter code, read whole: " us " is US, "UK" is GB (the standard
 * code), and the three-letter code of a country we can ship to is its two-letter one ("USA" is US).
 * Anything else, like a country's name, is null, never cut to its first two letters: "Northern
 * Ireland" isn't Norway (NO), nor "Denmark" Germany (DE), nor "Cambodia" Canada.
 * Undefined when no country was sent.
 */
function parseCountry(value: unknown): string | null | undefined {
  if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) return undefined;
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  if (Object.hasOwn(THREE_LETTER_CODES, code)) return THREE_LETTER_CODES[code];
  if (!/^[A-Z]{2}$/.test(code)) return null;
  return code === 'UK' ? 'GB' : code;
}

/** Checks the shipping address. Returns undefined when none was sent. */
function parseShipping(raw: unknown): MPPShipping | { error: string } | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object') return { error: shippingError() };
  const { name, address } = raw as Record<string, unknown>;
  if (!address || typeof address !== 'object') return { error: shippingError() };
  const fields = address as Record<string, unknown>;

  // Trimmed, non-empty, and short enough for Stripe's address fields.
  const text = (value: unknown, max: number) =>
    typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined;

  const parsed = {
    name: text(name, 100),
    line1: text(fields.line1, 200),
    line2: text(fields.line2, 200),
    city: text(fields.city, 100),
    state: text(fields.state, 100),
    postal_code: text(fields.postal_code, 20),
  };
  const country = parseCountry(fields.country);
  if (country === null) {
    const allowed = shippingCountries();
    return {
      error: `\`shipping.address.country\` must be a two-letter country code, not a name: ${allowed.slice(0, -1).join(', ')} or ${allowed[allowed.length - 1]}`,
    };
  }
  const { name: shipName, line1, city, state, postal_code } = parsed;
  // A state or province is needed for the US and Canada; European addresses (europe.ts) have none to give,
  // and Printful takes them without one.
  const needsState = !(isEuropeCountry(country) && openEuropeCountries().includes(country));
  if (!shipName || !line1 || !city || (needsState && !state) || !postal_code || !country) return { error: shippingError() };
  const allowed = shippingCountries();
  if (!allowed.includes(country)) {
    return { error: `We only ship to ${allowed.slice(0, -1).join(allowed.length > 2 ? ', ' : ' ')}${allowed.length > 2 ? ',' : ''} and ${allowed[allowed.length - 1]}` };
  }

  return {
    name: shipName,
    address: { line1, line2: parsed.line2, city, state: state ?? '', postal_code, country },
  };
}

/**
 * MPP Purchase Endpoint (Machine Payments Protocol)
 *
 * Implements the proper MPP flow per paymentauth.org spec:
 *
 * 1. Client sends POST with items
 * 2. Server validates and returns 402 with WWW-Authenticate header
 * 3. Client obtains SPT (Shared Payment Token) from wallet
 * 4. Client retries with Authorization: Payment header (base64url-encoded SPT)
 * 5. Server creates/confirms PaymentIntent and returns 200 with order
 *
 * Dry run: `"dry_run": true` in the body (or `?dry_run=1`) runs the same checks and pricing,
 * and answers 200 with what the order would cost. With an Authorization header it also says
 * whether the credential would be accepted. Nothing is charged, saved or emailed, and Stripe
 * is never called.
 */

export async function POST(request: NextRequest) {
  try {
    // Read as text first, so readDryRun can see a flag written twice.
    const rawBody = await request.text().catch(() => '');
    let body: unknown = null;
    try {
      body = JSON.parse(rawBody);
    } catch {
      body = null;
    }
    // Listing checks (MPPScan) probe with an empty POST and expect the 402 before any check of
    // the body. An empty order gets a sample payment request, for one machine-payable sticker.
    const sample = !request.headers.get('Authorization') && isEmptyOrder(rawBody, body) ? sampleOrder() : null;
    if (sample) body = sample;
    // Listing checks follow MPPScan's spec: "Registration probes must reach a 402 challenge before
    // body/query validation rejects the request". A probe may send a made-up order built from the
    // schema (handle "string"). So an order that names no product the shop has ever listed, sent
    // with no credential and no dry run, is refused with the sample payment request, which names
    // the refusal. A credential sent back with that order meets the same refusal before any charge,
    // and a dry run gets it as before. An order naming a product of ours, archived ones included,
    // is a shopper's: its refusals stay a 400 or 404 that says what to change.
    const unpaidProbe =
      !request.headers.get('Authorization') &&
      !namesAProductOfOurs(body) &&
      readDryRun(rawBody, isObject(body) ? body : {}, request.nextUrl.searchParams, request.headers) !== true;
    const refuseOrder = async (error: string, status: 400 | 404) =>
      (unpaidProbe ? await sampleChallengeFor(error) : null) ?? NextResponse.json({ error }, { status });
    const parsed = parsePurchaseRequest(body);
    if ('error' in parsed) {
      return refuseOrder(parsed.error, 400);
    }

    // Before anything else: a test flag the shop can't read, or misses, must never turn
    // into a real charge.
    const dryRun = readDryRun(rawBody, body as Record<string, unknown>, request.nextUrl.searchParams, request.headers);
    if (typeof dryRun === 'object') {
      return refuseOrder(dryRun.error, 400);
    }
    // Then any other field it doesn't read: a guessed test field must not be ignored and paid.
    const unknown = refuseUnknownFields(body, request.nextUrl.searchParams);
    if (unknown) {
      return refuseOrder(unknown.error, 400);
    }
    // Then the extras it accepts but doesn't need: a currency other than USD, or a color that
    // isn't the variant's, would mislead the agent about what it pays for.
    const extras = readExtras(body as Record<string, unknown>);
    if ('error' in extras) {
      return refuseOrder(extras.error, 400);
    }
    const { items, agentId = 'unknown-agent', email } = parsed;
    let { shipping } = parsed;

    console.log('[MPP] Purchase request from agent:', agentId, 'items:', items.length);

    // Validate items and calculate total
    let totalAmount = 0;
    const lineItems: PricedLine[] = [];
    // Digital goods have nothing to ship. Tracked so a fifty-cent download
    // doesn't get $9.99 of freight bolted onto it (see the shipping rule below).
    let requiresShipping = false;
    // Where each line can ship, from the catalog's product and variant color (us-only.ts).
    const shippingLines: Array<{ handle: string; color?: string; size?: string }> = [];
    const lineTitles: string[] = [];
    // Digital lines ship nothing, so they never keep an order from a country.
    const lineDigital: boolean[] = [];
    const usOnlyItems: string[] = [];

    for (const item of items) {
      const product = getProductByHandle(item.handle);
      if (!product) {
        console.warn('[MPP] Product not found:', item.handle);
        return refuseOrder(`Product not found: ${item.handle}`, 404);
      }
      // A download kept in the private archive is handed over on the shop's own thank-you page, after a
      // checkout there (app/lib/downloads.ts): agents can't buy it, and its file has no open link to give.
      if (isShopOnlyDownload(item.handle)) {
        return refuseOrder(`${product.title} is sold on a-ok.ai only, through the shop's own checkout.`, 400);
      }

      let variant = product.variants?.edges?.find(
        (edge: any) => isSameId(edge.node.id, item.variantId)
      )?.node;

      if (!variant) {
        console.warn('[MPP] Variant not found:', item.variantId);
        return refuseOrder(`Variant not found: ${item.variantId}`, 404);
      }

      const clash = colorClash(product, variant, extras.colors[items.indexOf(item)], item.size, items.indexOf(item));
      if (clash) {
        return NextResponse.json({ error: clash }, { status: 400 });
      }

      // Tees and hoodies are printed to order, so an order without a size can't be filled.
      // Each garment blank has its own sizes (some sweatshirts start at S), as in the store checkout.
      if (isClothing(product.productType, product.tags)) {
        const sizes = getClothingSizes(product);
        // The size is sent apart from the variant, so check it is sold in this variant's color
        // (White XS is off sale while Printful is out of it): app/lib/sizes.ts, sizesInColor.
        // Every message below names only those sizes, so none offers one that is then refused.
        const optionOf = (node: any, name: string): string | undefined =>
          node.selectedOptions?.find((option: { name: string; value: string }) => option.name.toLowerCase() === name)?.value;
        const color = optionOf(variant, 'color');
        const inColor = sizesInColor(
          sizes,
          product.variants.edges.map((edge: any) => ({
            color: optionOf(edge.node, 'color'),
            size: optionOf(edge.node, 'size'),
            available: edge.node.availableForSale,
          })),
          color
        );
        const where = color ? ` in ${color}` : '';
        // A color off sale in every size (Bone on the Backprop tee) has no sizes to offer.
        if (inColor.length === 0) {
          return NextResponse.json({ error: `${product.title}${where} isn't on sale in any size` }, { status: 400 });
        }
        if (!item.size) {
          return NextResponse.json({ error: `Choose a size for ${product.title}${where}: ${inColor.join(', ')}` }, { status: 400 });
        }
        if (!sizes.includes(item.size)) {
          return NextResponse.json(
            { error: `${product.title}${where} comes in ${inColor.join(', ')}; ${item.size.slice(0, 10)} isn't one of them` },
            { status: 400 }
          );
        }
        if (!inColor.includes(item.size)) {
          return NextResponse.json(
            { error: `${product.title}${where} comes in ${inColor.join(', ')}` },
            { status: 400 }
          );
        }
        // Use the variant of this color in the size chosen, as the store checkout does, so the
        // order's variant, SKU and size agree and Printful can take it without a hand order
        // (planPrintfulOrder refuses a line whose variant is another size). A product whose
        // variants carry no size keeps the variant sent.
        const sized = product.variants.edges.find(
          (edge: any) => optionOf(edge.node, 'color') === color && optionOf(edge.node, 'size') === item.size
        )?.node;
        if (sized && !isSameId(sized.id, variant.id)) {
          variant = sized;
          item.variantId = sized.id;
        }
      } else {
        delete item.size;
      }

      if (!variant.availableForSale) {
        console.warn('[MPP] Variant not available:', item.variantId);
        return NextResponse.json({ error: `Variant not available: ${item.variantId}` }, { status: 400 });
      }

      const isDigital = (product.tags || []).some(
        (tag: string) => tag.toLowerCase() === 'digital'
      );
      if (!isDigital) {
        requiresShipping = true;
      }

      const variantColor = variant.selectedOptions?.find(
        (option: { name: string; value: string }) => option.name.toLowerCase() === 'color'
      )?.value;
      // The size Printful will make (checked above): some sizes reach Canada in time only in some colors.
      shippingLines.push({ handle: product.handle, color: variantColor, size: item.size });
      lineTitles.push(product.title);
      lineDigital.push(isDigital);
      if (isUsOnly(product.handle, variantColor, item.size)) {
        usOnlyItems.push(usOnlyLineName(product.title, product.handle, variantColor, item.size));
      }

      const price = parseFloat(variant.price.amount);
      const itemTotal = price * item.quantity;
      totalAmount += itemTotal;

      lineItems.push({
        handle: item.handle,
        variantId: item.variantId,
        quantity: item.quantity,
        price,
        title: product.title,
        size: item.size,
        color: variant.selectedOptions?.find((option: { name: string }) => option.name.toLowerCase() === 'color')?.value,
      });
    }

    // Add shipping. Orders that are entirely digital ship nothing and are
    // charged nothing for freight — otherwise the $0.50 machine-payable sticker
    // would settle at $10.49 and stop being a cheap way to exercise the protocol.
    // A physical order without an address can't be fulfilled; digital orders don't keep one.
    if (requiresShipping && !shipping) {
      return NextResponse.json({ error: `This order ships, so it needs a shipping address. ${shippingError()}` }, { status: 400 });
    }
    if (!requiresShipping) shipping = undefined;
    // A European address (only possible while its setting is on): every line must be one that may go
    // there, and the order pays that country's shipping, the same rule as the Stripe checkout.
    const europe = shipping && isEuropeCountry(shipping.address.country) ? shipping.address.country : null;
    if (europe) {
      const refused = shippingLines
        .map((line, i) => ({ ...line, title: lineTitles[i], digital: lineDigital[i] }))
        .filter((line) => !line.digital && !shipsToEurope(europe, line.handle, line.color))
        .map((line) => (line.color ? `${line.title} in ${line.color}` : line.title));
      if (refused.length > 0) return NextResponse.json({ error: europeNote(europe, refused) }, { status: 400 });
    }
    // Printful takes a state or province as its code, and nobody can ask the agent for it once it has paid.
    // Only checked, never rewritten: the address is part of the order's id, which keeps a repeat from being charged twice.
    const stateError =
      shipping && !europe && !/^[A-Z]{2}$/i.test(shipping.address.state)
        ? '`shipping.address.state` must be the two-letter code of the state or province, not its name: "TX" for Texas, "ON" for Ontario. Nothing was charged.'
        : undefined;
    // Same rule as the Stripe checkout: a color we can't get to Canada within two weeks ships to the US only.
    if (shipping && !europe && !shipsTo(shipping.address.country, cartShippingCountries(shippingLines))) {
      return NextResponse.json({ error: usOnlyNote(usOnlyItems) }, { status: 400 });
    }

    const shippingCost = europe
      ? europeShippingCents(europe, Math.round(totalAmount * 100)) / 100
      : requiresShipping && Math.round(totalAmount * 100) < FREE_SHIPPING_THRESHOLD_CENTS ? FLAT_SHIPPING_CENTS / 100 : 0;
    const amountInCents = Math.round((totalAmount + shippingCost) * 100);
    console.log('[MPP] Order totals - items:', totalAmount.toFixed(2), 'shipping:', shippingCost.toFixed(2));

    // Check for Authorization: Payment header (second step of flow)
    const authHeader = request.headers.get('Authorization');

    // Sent with a payment, the order may be a repeat of one paid when a state's name was still taken.
    // handlePaymentAuthorization looks for that payment before it refuses: told only to send the code,
    // the agent would pay again, as a new order.
    if (stateError && (dryRun || !authHeader)) {
      return NextResponse.json({ error: stateError }, { status: 400 });
    }

    // A dry run stops here, before Stripe: it only reports what would happen.
    if (dryRun) {
      return dryRunAnswer(lineItems, items, totalAmount, shippingCost, amountInCents, email, shipping, authHeader);
    }

    if (authHeader) {
      console.log('[MPP] Payment authorization header received, processing payment');
      return handlePaymentAuthorization(request, authHeader, items, lineItems, amountInCents, agentId, email, shipping, stateError);
    }

    // First step: return 402 Payment Required with payment challenge
    console.log('[MPP] Returning 402 Payment Required challenge');
    return handlePaymentChallenge(items, amountInCents, agentId, sample ? SAMPLE_PROBLEM : undefined);
  } catch (error) {
    console.error('[MPP] Error in purchase endpoint:', errorForLog(error));
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

/** The sticker a sample payment request is for: the cheapest thing an agent can buy. */
const SAMPLE_HANDLE = 'a-ok-machine-payable-sticker';

const SAMPLE_PROBLEM: Problem = {
  type: PROBLEM_TYPES.paymentRequired,
  title: 'Payment Required',
  detail: `No order was sent, so this is a sample payment request, for one A-OK Machine-Payable Sticker. To buy, send your order: { "items": [{ "handle", "variantId", "quantity", "size" }], "email", "shipping" }, with products from ${SITE_URL}/api/mpp/products. Add "dry_run": true to price it without paying.`,
};

/** An order with nothing in it: no body, or an empty JSON object. */
function isEmptyOrder(rawBody: string, body: unknown): boolean {
  if (!rawBody.trim()) return true;
  return Boolean(body && typeof body === 'object' && !Array.isArray(body) && Object.keys(body).length === 0);
}

/** The order a sample payment request is for, or null if the sticker is off sale. */
function sampleOrder(): MPPPurchaseRequest | null {
  const variant = getProductByHandle(SAMPLE_HANDLE)?.variants.edges.find((edge) => edge.node.availableForSale)?.node;
  return variant ? { items: [{ handle: SAMPLE_HANDLE, variantId: variant.id, quantity: 1 }] } : null;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** Whether any line of the body names, by its handle, a product the shop sells or once sold. */
function namesAProductOfOurs(body: unknown): boolean {
  const items = isObject(body) && Array.isArray(body.items) ? body.items : [];
  return items.some(
    (item) => isObject(item) && typeof item.handle === 'string' && getProductByHandle(item.handle, { includeArchived: true }) !== null
  );
}

/**
 * The sample payment request, for one sticker, sent in place of a refusal to an order without a
 * credential (see unpaidProbe in POST). Its detail, and `error`, say why the order itself was
 * refused. The sticker is a download, so its price is the whole charge, as for an empty POST.
 * Null if the sticker is off sale, or no payment request can be made (Stripe not set up): the
 * refusal is then sent as it is.
 */
async function sampleChallengeFor(error: string): Promise<NextResponse | null> {
  const sample = sampleOrder();
  const variant = sample && getProductByHandle(SAMPLE_HANDLE)?.variants.edges.find((edge) => isSameId(edge.node.id, sample.items[0].variantId))?.node;
  if (!sample || !variant) return null;
  const refusal = /Nothing was charged\.?$/.test(error) ? error : `${error.replace(/\.?$/, '.')} Nothing was charged.`;
  const challenge = await handlePaymentChallenge(sample.items, Math.round(parseFloat(variant.price.amount) * 100), 'unknown-agent', {
    type: PROBLEM_TYPES.paymentRequired,
    title: 'Payment Required',
    detail: `This order can't be bought as sent: ${refusal} So this is a sample payment request, for one A-OK Machine-Payable Sticker. It pays for nothing else: sent back with the order above, a credential meets the same refusal and nothing is charged. Products and their variant ids are at ${SITE_URL}/api/mpp/products; add "dry_run": true to check an order without paying.`,
    error: refusal,
  });
  return challenge.status === 402 ? challenge : null;
}

/**
 * The 402 answer: a new payment request for this order (mpp-challenge.ts), in WWW-Authenticate and
 * in an RFC 9457 problem body that also carries its fields. Also the answer to a credential whose
 * payment request is bad (`problem` says why), so the agent can pay the new one. Nothing is charged.
 */
async function handlePaymentChallenge(
  items: MPPPurchaseRequest['items'],
  amountInCents: number,
  agentId: string,
  problem?: Problem & { error?: string }
) {
  try {
    const stripe = await getStripeClient();
    if (!stripe) {
      console.error('[MPP] Stripe client not configured');
      return NextResponse.json({ error: 'Stripe not configured' }, { status: 500 });
    }

    const amount = amountInCents;

    // Get Stripe network ID (required for link-cli mpp decode to work properly)
    const networkId = process.env.STRIPE_NETWORK_ID?.trim();
    if (!networkId) {
      console.error('[MPP] STRIPE_NETWORK_ID environment variable not configured');
      return NextResponse.json({ error: 'Server misconfiguration: STRIPE_NETWORK_ID not set' }, { status: 500 });
    }

    const description = `Purchase ${items.length} item(s) from a-ok.ai`;
    // The charge request: amount in cents as a string, currency, and the Stripe network ID that
    // link-cli mpp decode reads. The items say what is being paid for; the shop prices them itself.
    // Nothing here changes between two 402s for the same order: wallets such as link-cli fetch a
    // fresh one after their owner approves and refuse to pay if anything but id and expires
    // differs. Freshness is the signed expires, and what makes each 402 its own is in its id.
    const requestDetails = {
      amount: amount.toString(),
      currency: 'usd',
      // Who is paid. A Stripe charge's payee is the seller's Stripe network profile, the networkId
      // below: Stripe's link-cli names it the payee in its spending checks. The core draft's
      // recipient field is optional for Stripe; MPPScan's check asks for it, so it names the same.
      recipient: networkId,
      description,
      items,
      agentId,
      methodDetails: {
        networkId,
        paymentMethodTypes: ['card'],
      },
    };

    const challenge = issueChallenge(requestDetails);
    if (!challenge) {
      console.error('[MPP] STRIPE_SECRET_KEY not set: cannot sign a payment request');
      return NextResponse.json({ error: 'Stripe not configured' }, { status: 500 });
    }

    const why = problem ?? {
      type: PROBLEM_TYPES.paymentRequired,
      title: 'Payment Required',
      detail: `Pay ${(amount / 100).toFixed(2)} USD for this order, then send it again with an Authorization: Payment credential that echoes this payment request.`,
    };
    const body: MPPPaymentChallenge & Problem & { status: 402; expires?: string; error?: string } = {
      ...why,
      status: 402,
      id: challenge.id,
      request: challenge.request,
      expires: challenge.expires,
      amount,
      currency: 'USD',
      description,
      paymentMethods: {
        stripe: {
          method: 'stripe',
          intent: 'charge',
        },
      },
    };

    console.log('[MPP] Payment challenge created:', challenge.id, 'networkId:', networkId);

    return NextResponse.json(body, {
      status: 402,
      headers: {
        'WWW-Authenticate': wwwAuthenticate(challenge),
        'Cache-Control': 'no-store',
        'Content-Type': 'application/problem+json',
      },
    });
  } catch (error) {
    console.error('[MPP] Error creating payment challenge:', errorForLog(error));
    return NextResponse.json({ error: 'Failed to create payment challenge' }, { status: 500 });
  }
}

/**
 * Why a payment request echoed whole can't pay for this order, or null if it can: it must be one
 * this shop issued, unaltered and unexpired (mpp-challenge.ts), and issued for these very items
 * at this total. So one payment request pays for one order, once: a repeat of the same order is
 * the same order, which is never charged twice.
 */
function challengeProblem(echo: Record<string, unknown>, items: MPPPurchaseRequest['items'], amountInCents: number): Problem | null {
  const check = verifyChallenge(echo);
  if (!check.ok) return check.problem;
  const { request } = check;
  if (request.amount !== String(amountInCents) || request.currency !== 'usd' || canonicalJson(request.items) !== canonicalJson(items)) {
    return {
      type: PROBLEM_TYPES.invalidChallenge,
      title: 'Invalid Challenge',
      detail: 'This payment request was issued for another order (other items or another total).',
    };
  }
  return null;
}

/**
 * Handle payment authorization with SPT (second step)
 * Creates PaymentIntent, confirms with SPT, and returns order confirmation.
 * An order with a `refusedBecause` is never charged: it gets its earlier payment's answer, or the refusal.
 */
async function handlePaymentAuthorization(
  request: NextRequest,
  authHeader: string,
  items: MPPPurchaseRequest['items'],
  lineItems: PricedLine[],
  amountInCents: number,
  agentId: string,
  email?: string,
  shipping?: MPPShipping,
  refusedBecause?: string
): Promise<NextResponse> {
  try {
    // Parse the SPT from base64url-encoded Authorization header
    const { method, spt, challengeId, challenge } = parsePaymentAuthorization(authHeader);

    if (method !== 'stripe-link' || !spt) {
      console.warn('[MPP] Invalid authorization method or missing SPT:', method);
      return NextResponse.json({ error: 'Invalid payment authorization' }, { status: 400 });
    }

    console.log('[MPP] Processing SPT payment for agent:', agentId);

    // A payment request echoed whole, as the protocol has it, is checked before any charge. A bad
    // one is answered with a new one, once it is known that this order wasn't already paid. An agent
    // that echoes only the id is taken as before: the shop prices every order itself, so no echo can
    // change what is charged.
    const echoed = isWholeChallenge(challenge) ? challenge : null;
    const problem = echoed && challengeProblem(echoed, items, amountInCents);

    const refusal = problem ? null : needsPaymentRequestId(challengeId, email, shipping);
    if (refusal) {
      return NextResponse.json({ error: refusal }, { status: 400 });
    }

    // The order id comes from our 402 payment request and the exact order. An agent that
    // tries again after a timeout or an error gets the same order id, even with a new token.
    // The order id is also the key Stripe uses to spot a repeat, so a repeat returns the
    // first payment (or is refused) instead of charging the card a second time.
    // A payment request that can't be paid now is looked up at its own total: prices may have changed.
    const orderCents = (problem && echoedCents(echoed)) || amountInCents;
    const orderId = buildOrderId(challengeId, orderCents, items, email, shipping);

    const alreadyPaid = (paymentId: string, paidCents: number, paidAtMs: number) => {
      console.log('[MPP] Repeat of a completed order, not charging again:', orderId);
      return orderConfirmation(orderId, paymentId, paidCents, items, paidAtMs, {
        repeat: true,
        message: challengeId
          ? 'Already paid: this is the order from your first try. Nothing new was charged.'
          : 'Already paid: an order with the same items, email and address was paid before, so nothing new was charged. If that was your first try, this is its order. To buy the same items again, send the id of a new payment request (from a fresh 402 answer) in the credential\'s challenge field.',
      });
    };
    const existing = await getOrder(orderId);
    if (existing && existing.status === 'completed') {
      return alreadyPaid(existing.paymentIntentId, existing.amount, Date.parse(existing.createdAt) || Date.now());
    }

    // An earlier try may have been charged without its answer arriving, so this says only what this
    // request did, and that sending the same one again is safe.
    const tooMany = await refuseExtraCheckout(request, {
      body: {
        error:
          'Too many checkouts were tried from this network in the last minute. This request charged nothing. If an earlier try of this order was paid, that payment stands. Wait a minute, then send this same request again, unchanged: an order is never charged twice that way.',
        orderId,
      },
    });
    if (tooMany) return tooMany;

    // The store may have lost the order, or not have answered, so Stripe's own record decides. Only a
    // payment request that can still be paid needs no look here: it is under 30 minutes old, and Stripe
    // knows a repeat of any payment made with it for at least 24 hours (its idempotency key, below).
    // For the same reason, while the record can't be read, an id issued within the day can still pay.
    // A whole payment request says since when it could be paid (with as long again to spare, for clocks).
    // With less than that, and without Stripe's search, the look goes a month back, as in the order store,
    // or to when the id was issued if that is longer ago.
    const issuedMs = issuedAt(challengeId) ?? NaN;
    const age = Date.now() - issuedMs;
    const repeatKnown = age < REPEAT_KNOWN_MS && age > -CHALLENGE_LIFETIME_MS;
    const monthAgo = Date.now() - SAME_ORDER_MS;
    const wholeSince = echoed ? Date.parse(String(echoed.expires)) - 2 * CHALLENGE_LIFETIME_MS : NaN;
    const since = wholeSince || Math.min(monthAgo, issuedMs - CHALLENGE_LIFETIME_MS || monthAgo);
    const answerFromStripe = async (canPayUnread = false): Promise<NextResponse | null> => {
      try {
        const paid = await findStripePayment(orderId, since);
        // Matched on its contents alone, the same order a month later is a new one.
        if (!paid || (!challengeId && paid.created * 1000 < monthAgo)) return null;
        return alreadyPaid(paid.id, paid.amount, paid.created * 1000);
      } catch (error) {
        console.error('[MPP] Could not read the payment record:', orderId, errorForLog(error));
        return canPayUnread ? null : paymentUnclear(orderId);
      }
    };
    if (problem || !echoed || refusedBecause) {
      const answer = await answerFromStripe(!problem && !refusedBecause && repeatKnown);
      if (answer) return answer;
    }
    if (refusedBecause) {
      return NextResponse.json({ error: refusedBecause }, { status: 400 });
    }
    if (problem) {
      console.warn('[MPP] Payment request refused:', problem.type);
      const detail = `${problem.detail} Nothing was charged: pay the new payment request in this answer.`;
      return handlePaymentChallenge(items, amountInCents, agentId, { ...problem, detail });
    }

    // Create and confirm PaymentIntent with SPT
    const paymentResult = await createStripePaymentFromSPT(
      spt,
      amountInCents,
      agentId,
      orderId,
      email,
      items,
      shipping
    );

    if (!paymentResult.verified) {
      if (paymentResult.unclear) {
        console.error('[MPP] No clear answer from Stripe:', orderId, chargeErrorForLog(paymentResult.error, shipping));
        return paymentUnclear(orderId);
      }
      if (paymentResult.alreadyUsed) {
        const answer = await answerFromStripe();
        if (answer) return answer;
        console.warn('[MPP] Payment request reused with different payment details:', orderId);
        return NextResponse.json({ error: paymentResult.error, orderId }, { status: 409 });
      }
      if (paymentResult.inProgress) {
        console.warn('[MPP] Same order already being charged:', orderId);
        return NextResponse.json(
          { error: paymentResult.error, orderId },
          { status: 409, headers: { 'Retry-After': '2' } }
        );
      }
      console.error('[MPP] Payment verification failed:', chargeErrorForLog(paymentResult.error, shipping));
      // Stripe remembers this result under the order's key, so another card needs a new key.
      return NextResponse.json(
        { error: `${paymentResult.error || 'Payment failed'}. ${NEW_REQUEST_HINT}`, orderId },
        { status: 401 }
      );
    }

    console.log('[MPP] Payment verified successfully:', paymentResult.paymentId);

    // Save order record
    const order: MPPOrder = {
      orderId,
      paymentIntentId: paymentResult.paymentId,
      agentId,
      email,
      items,
      shipping,
      amount: amountInCents,
      currency: 'USD',
      paymentMethod: 'stripe-spt',
      status: 'completed',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      metadata: {
        lineItemCount: lineItems.length.toString(),
      },
    };

    // The card has been charged by now, so a failed save must not turn into a "failed"
    // answer: the agent would try again. The payment and its webhook still record the
    // order in Stripe and email the owner.
    try {
      await saveOrder(order);
      console.log('[MPP] Order saved:', orderId);
    } catch (saveError) {
      console.error('[MPP] Charged but could not save order record:', orderId, errorForLog(saveError));
    }

    return orderConfirmation(orderId, paymentResult.paymentId, amountInCents, items, paymentResult.timestamp);
  } catch (error) {
    console.error('[MPP] Error processing payment authorization:', errorForLog(error));
    return NextResponse.json({ error: 'Payment processing failed' }, { status: 500 });
  }
}

/** The answer while Stripe can't say whether the order was paid: never "failed", and no new payment request. */
function paymentUnclear(orderId: string): NextResponse {
  return NextResponse.json(
    {
      error:
        "The shop couldn't confirm with Stripe whether this order is paid. Don't pay again: send this same request again in a few seconds, unchanged. If the order was paid, the answer will be that order.",
      orderId,
    },
    { status: 503, headers: { 'Retry-After': '5' } }
  );
}

/**
 * What ties a payment to one order. Normally our 402 payment request id, which the payment
 * protocol has the agent send back. An agent that leaves it out (some send only the payment
 * token) is matched on the order itself: the same items, sizes, email and address. The token
 * is never part of it, so an agent that times out and retries with a new token reaches the
 * same order and isn't charged twice. Buying the same order again then needs the id of a new
 * payment request.
 */
function paymentRefFor(challengeId: string | undefined): string {
  return challengeId ? `challenge:${challengeId}` : 'order-contents';
}

/**
 * Without our payment request id, an order is matched on its contents, which must then say
 * who is buying (an email or an address); otherwise two agents buying the same digital item
 * would be taken for one. Returns the refusal, or null when the order can go ahead.
 */
function needsPaymentRequestId(challengeId: string | undefined, email?: string, shipping?: MPPShipping): string | null {
  if (challengeId || email || shipping) return null;
  return 'Send back the id of our payment request in your credential\'s challenge field (or include an email), so a retry is never charged twice. Nothing was charged.';
}

/**
 * Same payment request and same order always give the same id; anything different gives a new one.
 * The total isn't part of the order when the payment request's id says when it was issued, as the shop's
 * do: a repeat is still the same order after a price has changed. Without such an id it is.
 */
function buildOrderId(
  challengeId: string | undefined,
  amountInCents: number,
  items: MPPPurchaseRequest['items'],
  email?: string,
  shipping?: MPPShipping
): string {
  const digest = createHash('sha256')
    // The email in lower case, so a retry that changes its capitals is still the same order.
    .update(JSON.stringify([paymentRefFor(challengeId), issuedAt(challengeId) === null ? amountInCents : null, items, (email ?? '').trim().toLowerCase(), shipping ?? null]))
    .digest('hex');
  return `mpp_${digest.slice(0, 32)}`;
}

function orderConfirmation(
  orderId: string,
  paymentId: string,
  amountInCents: number,
  items: MPPPurchaseRequest['items'],
  paidAtMs: number,
  repeat?: { repeat: true; message: string }
): NextResponse {
  // A download (the machine-payable sticker) is handed over here, in the first answer and in every
  // repeat of it: the link to its file, in `downloads` and in the message.
  const downloads = orderDownloads(items);
  const message = repeat?.message ?? 'Order completed successfully.';
  const confirmation: MPPOrderConfirmation = {
    orderId,
    status: 'completed',
    amount: amountInCents / 100,
    currency: 'USD',
    paymentMethod: 'stripe-spt',
    paymentId,
    items,
    message: downloads.length > 0 ? `${message} Download: ${downloads.map((file) => file.url).join(' ')}` : message,
    ...(repeat ? { repeat: true } : {}),
    ...(downloads.length > 0 ? { downloads } : {}),
  };

  return NextResponse.json(confirmation, {
    status: 200,
    headers: {
      // base64url JSON: method, reference (the PaymentIntent), status and timestamp.
      'Payment-Receipt': paymentReceipt(paymentId, paidAtMs),
      'Cache-Control': 'private',
      'Content-Type': 'application/json',
    },
  });
}

/**
 * The answer to a dry run: what the order would cost and, if the agent sent its payment
 * credential, whether it would be accepted and which order it would be. Calls nothing outside.
 */
function dryRunAnswer(
  lineItems: PricedLine[],
  items: MPPPurchaseRequest['items'],
  subtotal: number,
  shippingCost: number,
  amountInCents: number,
  email: string | undefined,
  shipping: MPPShipping | undefined,
  authHeader: string | null
): NextResponse {
  const subtotalCents = Math.round(subtotal * 100);
  const quote = {
    dry_run: true,
    would_create: authHeader ? 'stripe_payment' : 'payment_request',
    currency: 'usd',
    line_items: lineItems.map((line) => ({
      name: line.title,
      handle: line.handle,
      quantity: line.quantity,
      unit_amount_cents: Math.round(line.price * 100),
      variant_id: line.variantId,
      ...(line.size ? { size: line.size } : {}),
      ...(line.color ? { color: line.color } : {}),
    })),
    subtotal_cents: subtotalCents,
    shipping_cents: Math.round(shippingCost * 100),
    // No tax is added on this route: this is the amount the payment request asks for.
    total_cents: amountInCents,
    shipping_countries: shippingCountries(),
    ships_to: shipping ? shipping.address.country : null,
  };

  if (!authHeader) {
    return NextResponse.json({
      ...quote,
      note: 'Dry run: nothing was charged, saved or emailed. Send the same request without dry_run to get the 402 payment request, then pay it with an Authorization: Payment header. To test that step too, send the header with dry_run.',
    });
  }

  const { method, spt, challengeId, challenge } = parsePaymentAuthorization(authHeader);
  const refusal = method === 'stripe-link' && spt ? needsPaymentRequestId(challengeId, email, shipping) : null;
  if (refusal) {
    return NextResponse.json({ dry_run: true, error: refusal }, { status: 400 });
  }
  if (method !== 'stripe-link' || !spt) {
    return NextResponse.json(
      {
        dry_run: true,
        error: 'Invalid payment authorization: expected Authorization: Payment <base64url JSON with "challenge" (our payment request id) and "payload": { "spt": "spt_..." }>',
      },
      { status: 400 }
    );
  }

  // A payment request echoed whole is checked as the real payment would check it.
  const problem = isWholeChallenge(challenge) ? challengeProblem(challenge, items, amountInCents) : null;
  if (problem) {
    return NextResponse.json({ dry_run: true, error: problem.detail, problem: problem.type }, { status: 400 });
  }

  return NextResponse.json({
    ...quote,
    payment: {
      // Only the credential's form is checked here; Stripe checks the card itself when you pay.
      credential_format_ok: true,
      payment_request_id_sent: Boolean(challengeId),
      order_id: buildOrderId(challengeId, amountInCents, items, email, shipping),
      ...(challengeId
        ? {}
        : {
            warning:
              'No payment request id in the credential. The order is matched on its contents instead, so a retry is never charged twice, but buying the same order again needs the id of a new payment request in the challenge field.',
          }),
    },
    note: "Dry run: the credential's form was checked but the credential was not used, so the card itself wasn't checked. Nothing was charged, saved or emailed. Send the same request without dry_run to pay; if this order was already paid, that returns it instead of charging again.",
  });
}
