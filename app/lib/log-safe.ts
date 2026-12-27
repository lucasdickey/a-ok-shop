/**
 * Helpers that keep buyers' details out of the server logs, which Vercel keeps and more people can
 * read than the orders themselves. A log line about an order names its Stripe id and counts, never
 * a buyer's name, email or address.
 *
 * Error text from Stripe, Printful or Resend can quote what we sent them (a bad email, say), so an
 * error is logged through `errorForLog`, which masks any email address in it.
 */

const EMAIL = /[^\s@"'<>()[\],;:]+@[^\s@"'<>()[\],;:]+\.[^\s@"'<>()[\],;:]+/g;

/** The text with every email address in it replaced by "[email]". */
export function maskEmails(text: string): string {
  return text.replace(EMAIL, "[email]");
}

/**
 * The text with each secret in it, as written or URL-encoded, replaced by its label (like "<key>").
 * Longest first, so a secret that holds another is masked whole. An unset or empty secret is
 * skipped. For error text from a service we send a key to: it may quote the key back.
 */
export function maskSecrets(text: string, secrets: ReadonlyArray<readonly [label: string, value: string | undefined]>): string {
  const hidden = secrets
    .flatMap(([label, value]) => (value ? [[value, label] as const, [encodeURIComponent(value), label] as const] : []))
    .sort((a, b) => b[0].length - a[0].length);
  return hidden.reduce((masked, [value, label]) => masked.split(value).join(label), text);
}

/** What a text from outside may repeat of a buyer: as in an order (app/lib/printful.ts, FulfilmentOrder). */
type Buyer = {
  shippingName?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  shippingAddress?: { line1?: string | null; line2?: string | null; city?: string | null; state?: string | null; postal_code?: string | null } | null;
};

/** Between two words or digits of a detail: anything but a letter or digit, also when written for a link ("%20"). */
const GAP = String.raw`(?:%[0-9a-f]{2}|[^\p{L}\p{N}])+`;

/** Finds a detail as whole words, in any case and spacing. One of up to two letters only in capitals: "OR", not "or". */
function detailPattern(value: string): RegExp | null {
  const words = value.normalize("NFC").match(new RegExp(String.raw`[\p{L}\p{N}]+`, "gu"));
  if (!words) return null;
  const isShort = words.join("").length <= 2;
  const pattern = words.map((word) => (isShort ? word.toUpperCase() : word)).join(GAP);
  return new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, isShort ? "gu" : "giu");
}

/** Finds a phone number however its digits are set apart, with or without its country code. */
function phonePattern(phone: string): RegExp | null {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 7) return null;
  const spaced = (some: string) => Array.from(some).join(String.raw`[\s().+/-]*`);
  return new RegExp(String.raw`\+?(?<!\d)(?:${spaced(digits)}|${spaced(digits.slice(-10))})(?!\d)`, "g");
}

/**
 * The text with the buyer's name, each word of it, their address and their phone number masked, as the order has them.
 * A name that is also a word of the text ("Will") hides that word too. The country stays, as it can be the reason.
 */
export function maskBuyer(text: string, buyer: Buyer): string {
  const { line1, line2, city, state, postal_code } = buyer.shippingAddress ?? {};
  const names = [buyer.shippingName, buyer.customerName].flatMap((name) => (name ? [name, ...name.split(/\s+/)] : []));
  const places = [line1, line2, city, state, postal_code, postal_code?.split("-")[0]];
  const patterns: Array<[label: string, pattern: RegExp | null]> = [
    ["[phone]", phonePattern(buyer.customerPhone ?? "")],
    ...places.map((place): [string, RegExp | null] => ["[address]", place ? detailPattern(place) : null]),
    ...names.map((name): [string, RegExp | null] => ["[name]", detailPattern(name)]),
  ];
  // JSON may write a letter by its code: "Jos\\u00e9".
  const plain = text.replace(/\\u([0-9a-f]{4})/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16))).normalize("NFC");
  const stretches = patterns.flatMap(([label, pattern]) =>
    pattern ? Array.from(plain.matchAll(pattern), (match) => ({ start: match.index, end: match.index + match[0].length, label })) : []
  );
  return hideStretches(plain, stretches);
}

/**
 * JSON.parse's error quotes up to ten characters either side of where it stopped, like
 * `Unexpected token 'x', ..."buyer@exam"... is not valid JSON`: part of an email that
 * maskEmails can't recognise. The quote is replaced by "[text]".
 */
const JSON_QUOTE = /, (?:\.\.\.)?"[\s\S]*?"(?:\.\.\.)? is not valid JSON/g;

function maskForLog(text: string): string {
  return maskEmails(text.replace(JSON_QUOTE, ", [text] is not valid JSON"));
}

/**
 * An error as one log string: its stack (or name and message) and its code, if any, with email
 * addresses and the text a JSON error quotes masked. Logs no other fields, since an error object
 * can carry the request we sent.
 */
export function errorForLog(error: unknown): string {
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    const text = error.stack || `${error.name}: ${error.message}`;
    return maskForLog(typeof code === "string" && code ? `${text}\n(code: ${code})` : text);
  }
  return maskForLog(String(error));
}

/** A stretch of text to hide, from `start` up to `end`, shown as `label`. */
export type HiddenStretch = { start: number; end: number; label: string };

/** Each place `form` stands in `text`, overlapping ones too, as stretches shown as `label`. */
export function stretchesOf(text: string, form: string, label: string): HiddenStretch[] {
  const found: HiddenStretch[] = [];
  if (!form) return found;
  for (let at = text.indexOf(form); at !== -1; at = text.indexOf(form, at + 1)) {
    found.push({ start: at, end: at + form.length, label });
  }
  return found;
}

/**
 * The text with each stretch replaced by its label. Stretches that overlap are hidden together, as
 * one, under the label of the one listed first: so two things found in the same text, like a buyer's
 * note and a secret, are each hidden whole however they overlap, which hiding one after the other
 * can't promise (the first change can stop the second from matching, or split it).
 */
export function hideStretches(text: string, stretches: readonly HiddenStretch[]): string {
  const sorted = stretches
    .map((stretch, rank) => ({ ...stretch, rank }))
    .filter((stretch) => stretch.end > stretch.start)
    .sort((a, b) => a.start - b.start || a.rank - b.rank);
  let out = "";
  let at = 0;
  for (let i = 0; i < sorted.length; ) {
    const { start } = sorted[i];
    let { end, label, rank } = sorted[i];
    for (i++; i < sorted.length && sorted[i].start < end; i++) {
      end = Math.max(end, sorted[i].end);
      if (sorted[i].rank < rank) ({ label, rank } = sorted[i]);
    }
    out += text.slice(at, start) + label;
    at = end;
  }
  return out + text.slice(at);
}
