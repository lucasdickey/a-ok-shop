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
export type Buyer = {
  shippingName?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  shippingAddress?: { line1?: string | null; line2?: string | null; city?: string | null; state?: string | null; postal_code?: string | null } | null;
};

/** Between two words or digits of a detail: anything but a letter or digit, also when written for a link ("%20"). */
const GAP = String.raw`(?:%[0-9a-f]{2}|[^\p{L}\p{N}])`;

const wordsOf = (value: string): string[] => value.normalize("NFC").match(new RegExp(String.raw`[\p{L}\p{N}]+`, "gu")) ?? [];
const wholeWords = (pattern: string, flags: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${pattern})(?![\\p{L}\\p{N}])`, flags);

/**
 * Finds two or more words in a row, whole and in any case, as `words.join(`${GAP}+`)` would: the same places, in the same
 * order. A "%20" can be a gap, or a "%" and the word "20", so a text can be read in very many ways. This tries
 * each word at each place once at most.
 */
class WordsInARow extends RegExp {
  private readonly words: readonly string[];

  constructor(words: readonly string[]) {
    super(wholeWords(words.join(`${GAP}+`), "giu"));
    this.words = words;
  }

  *[Symbol.matchAll](text: string): Generator<RegExpExecArray, undefined> {
    const last = this.words.length - 1;
    const first = new RegExp(String.raw`(?<![\p{L}\p{N}])${this.words[0]}`, "giu");
    const wordHere = this.words.map((word, i) => new RegExp(i === last ? String.raw`${word}(?![\p{L}\p{N}])` : word, "iuy"));
    const signHere = [String.raw`[^\p{L}\p{N}]`, "%[0-9a-f]{2}"].map((sign) => new RegExp(sign, "iuy"));
    /** The least room each word and those after it take up, with one sign between them. */
    const room = this.words.map((_, i) => this.words.slice(i).join(" ").length);
    const endOf = (pattern: RegExp, at: number) => {
      pattern.lastIndex = at;
      return pattern.test(text) ? pattern.lastIndex : -1;
    };
    /** Past one more sign, with this word next: the reading to try first comes last. */
    const pastSign = (next: number, at: number) =>
      signHere.map((sign) => ({ next, at: endOf(sign, at) })).filter((step) => step.at !== -1);

    const tried = new Set<number>();
    let from = 0;
    for (const start of Array.from(text.matchAll(first))) {
      if (start.index < from) continue;
      const steps = pastSign(1, start.index + start[0].length);
      for (let step = steps.pop(); step; step = steps.pop()) {
        const { next, at } = step;
        if (next > last) {
          yield Object.assign([text.slice(start.index, at)] as [string], { index: start.index, input: text });
          from = at;
          break;
        }
        const key = at * this.words.length + next;
        if (tried.has(key) || at + room[next] > text.length) continue;
        tried.add(key);
        const end = endOf(wordHere[next], at);
        if (end !== -1) steps.push(...(next === last ? [{ next: next + 1, at: end }] : pastSign(next + 1, end)));
        steps.push(...pastSign(next, at));
      }
    }
  }
}

/** Finds a word only when it starts with a capital: "Wu" and "WU", not "wu". With a digit in it, in any case: "5B", "5b". */
function capitalPattern(word: string): RegExp {
  if (/\d/.test(word)) return wholeWords(word, "giu");
  const [first, ...rest] = Array.from(word);
  return wholeWords(first.toUpperCase() + rest.map((letter) => `(?:${letter.toUpperCase()}|${letter.toLowerCase()})`).join(""), "gu");
}

/**
 * Finds a detail as whole words, in any case and spacing. One of up to two letters only with a capital: "Wu", not
 * "wu". A state's code only all in capitals: "OR", not "or" or "Or".
 */
function detailPattern(value: string, isState = false): RegExp | null {
  const words = wordsOf(value);
  if (!words.length) return null;
  if (words.join("").length > 2) return words.length > 1 ? new WordsInARow(words) : wholeWords(words[0], "giu");
  return isState ? wholeWords(words.join("").toUpperCase(), "gu") : capitalPattern(words.join(""));
}

/** Words of a street address that say nothing of whose it is, and that a reason may need. */
const COMMON_STREET_WORDS = new Set(
  "the and for street road avenue ave lane drive court place boulevard blvd way highway hwy route square terrace parkway apartment apt unit suite ste floor building bldg room box post office north south east west".split(" ")
);

/**
 * Finds parts of a street address: two or more of its words in a row in any case, and alone a number of three or
 * more digits or a word with a capital. Not a part made only of common or very short words, like "Unit 5".
 */
function partPatterns(line: string): RegExp[] {
  const words = wordsOf(line).slice(0, 12);
  const isTelling = (word: string) => word.length >= 3 && !COMMON_STREET_WORDS.has(word.toLowerCase());
  return words.flatMap((word, i) => [
    ...(isTelling(word) ? [capitalPattern(word)] : []),
    // Pairs are enough: a longer part is a row of pairs, which are hidden as one.
    ...(i > 0 && (isTelling(words[i - 1]) || isTelling(word)) ? [wholeWords(`${words[i - 1]}${GAP}+${word}`, "giu")] : []),
  ]);
}

/** Finds a postal code, and its first half alone: a US one's five digits, or a Canadian one's three signs, that one however it is spaced. */
function postcodePatterns(code: string): Array<RegExp | null> {
  const signs = wordsOf(code).join("");
  if (!/^[a-z]\d[a-z]\d[a-z]\d$/i.test(signs)) return [detailPattern(code), detailPattern(code.split("-")[0])];
  return [wholeWords(Array.from(signs).join(`${GAP}{0,3}`), "giu"), wholeWords(signs.slice(0, 3), "giu")];
}

/** Finds a phone number however its digits are set apart, with or without its country code. */
function phonePattern(phone: string): RegExp | null {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 7) return null;
  const spaced = (some: string) => Array.from(some).join(String.raw`[\s().+/-]*`);
  return new RegExp(String.raw`\+?(?<!\d)(?:${spaced(digits)}|${spaced(digits.slice(-10))})(?!\d)`, "g");
}

/** What to look for of a buyer, and the label each is shown as. */
function buyerPatterns(buyer: Buyer): Array<[label: string, pattern: RegExp | null]> {
  const { line1, line2, city, state, postal_code } = buyer.shippingAddress ?? {};
  // By their words alone, which is all detailPattern reads, and each once: a name can repeat a word.
  const names = new Set(
    [buyer.shippingName, buyer.customerName].flatMap((name) => (name ? [name, ...name.split(/\s+/)] : [])).map((name) => wordsOf(name).join(" "))
  );
  const lines = [line1, line2].flatMap((line) => (line ? [detailPattern(line), ...partPatterns(line)] : []));
  const places = [
    city ? detailPattern(city) : null,
    state ? detailPattern(state, true) : null,
    ...(postal_code ? postcodePatterns(postal_code) : []),
  ];
  return [
    ["[phone]", phonePattern(buyer.customerPhone ?? "")],
    ...[...lines, ...places].map((pattern): [string, RegExp | null] => ["[address]", pattern]),
    ...Array.from(names, (name): [string, RegExp | null] => ["[name]", detailPattern(name)]),
  ];
}

/**
 * The text with every email address, the buyer's name, each word of it, their address, telling parts of its street and
 * their phone number masked. A name that is also a word of the text ("Will") hides that word too. The country
 * stays, as it can be the reason.
 *
 * The text is read twice: as given, and with a space for each WRITTEN_ESCAPE and each code for a link ("%2C") as its
 * sign. What either reading finds is hidden, and all else stays as given.
 *
 * `ours`: words the shop itself put at the start of the text, up to and with the space after them. They stay, whatever
 * the buyer's details are: the 400 in "Printful POST /orders/7/confirm: 400 " is Printful's error number, also for a
 * buyer at 400 Main St. All after them is masked as without `ours`, also what only shows as a detail together with
 * their end. A text that doesn't start with them has none.
 */
export function maskBuyer(text: string, buyer: Buyer, ours = ""): string {
  // A detail may hold an escape itself ("O&#39;Neil"), so each is also looked for as the second reading has it.
  const given = JSON.stringify(buyer);
  const cleared: Buyer = JSON.parse(given, (_, value) => (typeof value === "string" ? withoutEscapes(value) : value));
  const patterns = (JSON.stringify(cleared) === given ? [buyer] : [buyer, cleared]).flatMap(buyerPatterns);
  // JSON may write a letter by its code: "Jos\\u00e9".
  const plain = text.replace(/\\u([0-9a-f]{4})/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16))).normalize("NFC");
  // With a space, as a text that ends with our words has none after them.
  const oursEnd = `${plain} `.startsWith(ours) ? ours.length : 0;
  const stretchesIn = (said: string): HiddenStretch[] => {
    const found = (text: string, pattern: RegExp, label: string) =>
      Array.from(text.matchAll(pattern), (match) => ({ start: match.index, end: match.index + match[0].length, label }));
    // A name inside an email address is no find of its own: it would join the words before it to the address.
    const noEmails = said.replace(EMAIL, (email) => email.replace(/[^@]/g, "x"));
    return [...found(said, EMAIL, "[email]"), ...patterns.flatMap(([label, pattern]) => (pattern ? found(noEmails, pattern, label) : []))];
  };
  /** The same in the second reading, as places in `plain`. */
  const stretchesInCodes = (): HiddenStretch[] => {
    const signs = plain.match(new RegExp(String.raw`%[0-9a-f]{2}|${WRITTEN_ESCAPE.source}|[\s\S]`, "gi")) ?? [];
    if (signs.length === plain.length) return [];
    let length = 0;
    const ends = signs.map((sign) => (length += sign.length));
    // One sign for each, so that places can be told: a letter like "é" takes two codes, and is read as two spaces.
    const read = signs.map((sign) => (sign.length === 1 ? sign : /^%[0-7]/.test(sign) ? decodeURIComponent(sign) : " ")).join("");
    return stretchesIn(read).map(({ start, end, label }) => ({ start: ends[start - 1] ?? 0, end: ends[end - 1], label }));
  };
  const stretches = [...stretchesIn(plain), ...stretchesInCodes()];
  return hideStretches(plain, stretches.map((stretch) => ({ ...stretch, start: Math.max(stretch.start, oursEnd) })));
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

/** A line break or tab as JSON writes it, or a sign as HTML does. Its letters or digits would join the word beside it. */
const WRITTEN_ESCAPE = /\\[bfnrt]|&#?\w+;/g;
const withoutEscapes = (text: string): string => text.replace(WRITTEN_ESCAPE, " ");

/**
 * A text about one order, for the log: every email address and the buyer's details masked. Never throws, as a log line
 * must not stop an order: a text that can't be masked is left out.
 */
export function orderTextForLog(text: string, buyer: Buyer): string {
  try {
    return maskBuyer(maskForLog(withoutEscapes(text)), buyer);
  } catch {
    return "[text left out: it couldn't be masked]";
  }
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
