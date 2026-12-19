/*
 * Shipping to Europe: the United Kingdom, the Netherlands, Germany and Norway, each behind its own
 * setting, every one off unless the owner sets it to "true" (and redeploys):
 *
 *   NEXT_PUBLIC_SHIP_TO_UK            the United Kingdom (GB)
 *   NEXT_PUBLIC_SHIP_TO_NETHERLANDS   the Netherlands (NL)
 *   NEXT_PUBLIC_SHIP_TO_GERMANY       Germany (DE)
 *   NEXT_PUBLIC_SHIP_TO_NORWAY        Norway (NO)
 *
 * With every setting off, nothing anywhere changes: no shopper or agent can pick a European
 * address, and every page reads as before (tests/europe-off.test.ts checks 548 outputs).
 *
 * With a country on, an order goes there only as an order for that country alone: the shopper (or
 * agent) picks it before Stripe's page opens, and that checkout takes addresses in that country only,
 * at that country's own shipping charge and with its own delivery time. Only the products and colors
 * in EUROPE_COLORS can go. Selling in any of these countries brings tax duties, so turning one on is
 * the owner's decision.
 *
 * Two weeks first: a country opens only if an order can reach it within two weeks at worst, counting
 * the days an order waits to be placed with Printful (europePlacingBusinessDays, app/lib/placing.ts)
 * and Printful's slowest time there. While orders are placed by hand (2 business days), Norway (7-10
 * business days from Printful, 12 in all, about 16 calendar days) stays closed even with its setting
 * "true", and the server log says so once per run (the build log included). It opens by itself at
 * the first deploy after automatic Printful orders are fully on for every product and color in
 * EUROPE_COLORS (europePlacingDays, app/lib/placing-days.ts): the wait is then 0, with no code change.
 * The UK, the Netherlands and Germany fit, at 10 business days exactly.
 *
 * The settings start NEXT_PUBLIC_ so the browser (the cart's "Ship to" choice, the product page's
 * shipping line, the agent tools) reads the same value as checkout. Next.js reads them when it
 * builds the site, so a change in Vercel takes effect at the next deploy.
 *
 * Kept free of catalog imports so the browser can read it.
 */

import { europePlacingBusinessDays } from "@/app/lib/placing";

export const EUROPE_COUNTRIES = ["GB", "NL", "DE", "NO"] as const;

export type EuropeCountry = (typeof EUROPE_COUNTRIES)[number];

export type EuropeRule = {
  /**
   * The setting that opens this country: "true" opens it, if an order can get there within two weeks
   * (fitsTwoWeeks); anything else (or nothing) keeps it closed.
   */
  setting: string;
  /** For sentences: "the UK", "Norway". */
  name: string;
  /** For a list to pick from: "United Kingdom". */
  label: string;
  /**
   * Printful's published delivery time there, in business days with printing included, read on
   * 9 December 2026 from Printful's product pages, at size 2XL, for every garment and color in
   * EUROPE_COLORS.
   */
  fastestBusinessDays: number;
  slowestBusinessDays: number;
  /** Shipping per order, in US cents, under `freeFromCents`. */
  flatShippingCents: number;
  /** Orders from this subtotal ship free (US cents); null when shipping is always charged. */
  freeFromCents: number | null;
};

/*
 * Shipping charges, from what Printful charges the shop to send there (first item / each extra item,
 * read 9 December 2026), against the US (tee $4.95 / $2.20, hoodie $8.79 / $2.50):
 * - UK: tee $4.79 / $1.50, hoodie or sweatshirt $7.29 / $2.40. Netherlands and Germany: tee $4.99 /
 *   $1.45, hoodie or sweatshirt $7.29 / $2.40. No dearer than the US, so the US rule: $9.99 under
 *   $50, free from $50.
 * - Norway: tee $10.39 / $1.10, hoodie or sweatshirt $11.39 / $2.20, and Printful adds Norway's 25%
 *   VAT on the retail shipping charge as well as the price. $15.99 on every order: after that VAT
 *   ($4.00) and the card fee (about $0.70) about $11.29 is left, which pays Printful's charge for one
 *   tee or two, and within $0.10 for one hoodie. Free shipping would cost the shop about $11-16 an order.
 * Prices of the products themselves are the same everywhere, in US dollars.
 */
export const EUROPE: Readonly<Record<EuropeCountry, EuropeRule>> = {
  GB: {
    setting: "NEXT_PUBLIC_SHIP_TO_UK",
    name: "the UK",
    label: "United Kingdom",
    // 4-6 for most colors; Natural tees, Gold, Sand and Dark Chocolate hoodies and Team Royal 5-8.
    fastestBusinessDays: 4,
    slowestBusinessDays: 8,
    flatShippingCents: 999,
    freeFromCents: 5000,
  },
  NL: {
    setting: "NEXT_PUBLIC_SHIP_TO_NETHERLANDS",
    name: "the Netherlands",
    label: "Netherlands",
    fastestBusinessDays: 5,
    slowestBusinessDays: 8,
    flatShippingCents: 999,
    freeFromCents: 5000,
  },
  DE: {
    setting: "NEXT_PUBLIC_SHIP_TO_GERMANY",
    name: "Germany",
    label: "Germany",
    fastestBusinessDays: 5,
    slowestBusinessDays: 8,
    flatShippingCents: 999,
    freeFromCents: 5000,
  },
  NO: {
    setting: "NEXT_PUBLIC_SHIP_TO_NORWAY",
    name: "Norway",
    label: "Norway",
    fastestBusinessDays: 7,
    slowestBusinessDays: 10,
    flatShippingCents: 1599,
    freeFromCents: null,
  },
};

export type EuropeSettings = Partial<Record<EuropeCountry, string | undefined>>;

/**
 * The four settings as they stand. Each is read by its literal name, so Next.js can put the value
 * into the browser's copy of this file too (it can't for a name worked out at run time).
 */
export function europeSettings(): EuropeSettings {
  return {
    GB: process.env.NEXT_PUBLIC_SHIP_TO_UK,
    NL: process.env.NEXT_PUBLIC_SHIP_TO_NETHERLANDS,
    DE: process.env.NEXT_PUBLIC_SHIP_TO_GERMANY,
    NO: process.env.NEXT_PUBLIC_SHIP_TO_NORWAY,
  };
}

/** Two calendar weeks, in business days: the longest the shop lets a delivery take. */
export const TWO_WEEKS_BUSINESS_DAYS = 10;

/*
 * For tests only: the placing wait that the country check reads, so a test can try the shop as it
 * will be once orders reach Printful on their own (0). Nothing in the shop sets it.
 */
let placingDaysForTests: number | undefined;

/** Tests only: check countries as if orders waited this many business days to be placed; undefined undoes it. */
export function setPlacingDaysForTests(days: number | undefined): void {
  placingDaysForTests = days;
}

function placingDaysNow(): number {
  return placingDaysForTests ?? europePlacingBusinessDays();
}

/**
 * True when an order to this country arrives within two weeks at worst: the wait before it is placed
 * with Printful, then Printful's slowest time there.
 */
export function fitsTwoWeeks(country: EuropeCountry, placingDays: number = placingDaysNow()): boolean {
  return Math.max(0, placingDays) + EUROPE[country].slowestBusinessDays <= TWO_WEEKS_BUSINESS_DAYS;
}

const isOn = (value: string | undefined) => value?.trim().toLowerCase() === "true";

/** Countries whose setting is "true" that stay closed, as they can't be reached within two weeks. */
export function heldEuropeCountries(
  settings: EuropeSettings = europeSettings(),
  placingDays: number = placingDaysNow()
): EuropeCountry[] {
  return EUROPE_COUNTRIES.filter((country) => isOn(settings[country]) && !fitsTwoWeeks(country, placingDays));
}

/** One sentence on why these countries stay closed though their setting is "true". */
export function heldEuropeWarning(held: readonly EuropeCountry[], placingDays: number = placingDaysNow()): string {
  const settings = held.map((country) => EUROPE[country].setting).join(", ");
  const times = held.map((country) => `${EUROPE[country].slowestBusinessDays} business days in ${EUROPE[country].name}`).join(", ");
  return (
    `[europe] ${settings} ${held.length === 1 ? "is" : "are"} "true", but ${europeNames(held)} ${held.length === 1 ? "stays" : "stay"} closed: ` +
    `orders wait up to ${placingDays} business days to be placed with Printful, then take up to ${times}, ` +
    `over two weeks (${TWO_WEEKS_BUSINESS_DAYS} business days). ${held.length === 1 ? "It opens" : "They open"} at the first deploy after ` +
    `automatic Printful orders are fully on for every piece that ships to Europe (app/lib/placing-days.ts).`
  );
}

let heldWarned = false;

/**
 * The European countries open now, in the shop's usual order: each whose setting is "true" and that
 * an order can reach within two weeks. Empty unless a setting is "true".
 */
export function openEuropeCountries(settings?: EuropeSettings, placingDays: number = placingDaysNow()): EuropeCountry[] {
  const current = settings ?? europeSettings();
  if (settings === undefined && !heldWarned && typeof window === "undefined") {
    const held = heldEuropeCountries(current, placingDays);
    if (held.length > 0) {
      heldWarned = true;
      console.warn(heldEuropeWarning(held, placingDays));
    }
  }
  return EUROPE_COUNTRIES.filter((country) => isOn(current[country]) && fitsTwoWeeks(country, placingDays));
}

export function isEuropeCountry(code: unknown): code is EuropeCountry {
  return typeof code === "string" && (EUROPE_COUNTRIES as readonly string[]).includes(code);
}

/*
 * The products and colors that may ship to these four countries: every one whose garment and color
 * Printful makes in Europe and delivers there within two weeks (5-8 business days to the Netherlands
 * and Germany, 4-8 to the UK, 7-10 to Norway, read 9 December 2026 at size 2XL). That is every
 * Bella + Canvas 3001 tee and Gildan 18500 hoodie color the shop sells, the Natural, Oat, Gold
 * (Yellow), Sand (Beige) and Dark Chocolate colors that are too slow for Canada included.
 *
 * Left out, so they never ship to Europe: the six all-over prints (11-19 business days), the Fuzzy
 * Spectrum sweatshirt (Khaki, 16-23), the Blueprint sweatshirt (read on the Cotton Heritage M2480; on the
 * Gildan 18000 since 14 December 2026, not read for Europe), the Operator Turnaround hoodie (6-15 at 2XL; L and XL read
 * 5-8, S and M unread), the three older products (Hallucinated Keystrokes and 2034 Prophecy, on the 3001 and
 * 18500 since 14 December 2026, and Ape-ocalypse), not read for Europe, the Mixture of
 * Apes tee (its Gray and Green, Printful's Asphalt and Sage, have no Europe time read), the Baby Ape
 * tee (on the Bella + Canvas 3001 since 10 December 2026, not yet added here), the monthly
 * deal hoodie (garment unrecorded), the sticker and the embroidered cap (sold in the US only, not
 * read for Europe). A product added to the shop later ships to Europe
 * only once it is added here: tests/europe.test.ts checks every entry's Printful variants against
 * the ones read for Europe.
 *
 * Keyed by product handle; colors as in the catalog's Color option.
 */
export const EUROPE_COLORS: Readonly<Record<string, readonly string[]>> = {
  "same-vibes-but-more": ["Black", "Beige"],
  "a-ok-recursive-monk-tee": ["Black"],
  "a-ok-march-of-the-agents-tee": ["Red", "White", "Blue"],
  "hallucination-club-inference-error-edition": ["Green", "Red", "White"],
  "a-ok-for-america": ["Black", "Dark Chocolate"],
  "a-ok-all-angles-tee": ["White", "Natural", "Yellow"],
  "a-ok-transformer-unit-exploded-view-tee": ["Black"],
  "hallucination-club-2026-edition": ["Navy", "Green", "Oat"],
  "a-ok-local-minimum-tee": ["Red", "Yellow", "Blue", "Green", "Black", "White", "Navy"],
  "a-ok-insert-token-tee": ["Red", "Blue", "Green", "Black", "Navy"],
  "a-ok-scaled-up-tee": ["Red", "Blue", "Green", "Black", "Navy"],
  "a-ok-temperature-zero-tee": ["Black"],
  "a-ok-out-of-distribution-tee": ["Red", "Yellow", "Black", "White"],
  "a-ok-sharded-tee": ["Red", "Blue", "Green", "Black", "Navy"],
  "a-ok-world-model-tee": ["Red", "Yellow", "Green", "Black", "White"],
  "a-ok-drift-tee": ["Red", "Yellow", "Green", "White"],
  "a-ok-ai-powered-tee": ["Red", "Blue", "Black", "Navy"],
  "a-ok-escape-key-hoodie": ["Black", "Navy"],
  "a-ok-long-context-tee": ["Black", "White", "Navy"],
  "a-ok-fine-tuning-tee": ["Red", "Blue", "Green", "Black", "Navy"],
  "a-ok-drift-hoodie": ["Red", "Yellow", "Green", "White"],
  "a-ok-voice-mode-tee": ["Red", "Yellow", "Green", "White"],
  "a-ok-runtime-tee": ["Red", "Black", "White"],
  "a-ok-flops-tee": ["Red", "Yellow", "Green", "Black", "White"],
  "a-ok-deepfake-tee": ["Red", "Yellow", "Black", "White", "Navy"],
  "a-ok-deepfake-hoodie": ["Red", "Green", "Black", "White", "Navy"],
  "a-ok-drag-and-drop-tee": ["Black", "Navy"],
  "a-ok-deep-learning-tee": ["Red", "Yellow", "Green", "White"],
  "a-ok-pinned-tee": ["Red", "Yellow", "Green", "Black", "White"],
  "a-ok-neural-net-tee": ["Yellow", "White"],
  "a-ok-mechanical-tee": ["Red", "Blue", "Green"],
  "a-ok-similarity-search-tee": ["Yellow", "Black", "White"],
  "a-ok-serverless-tee": ["Red", "Blue", "Green", "Black"],
  "a-ok-virtual-machine-tee": ["White"],
  "a-ok-resharded-tee": ["Red", "Yellow", "Green", "White"],
  "a-ok-singularity-tee": ["Red", "Yellow", "Black", "White"],
  "a-ok-inpainting-tee": ["Red", "Yellow", "Black", "White"],
  "a-ok-knowledge-graph-tee": ["Red", "Black", "Navy"],
  "a-ok-key-rotation-tee": ["Red", "Yellow", "Green", "Black", "White"],
  "a-ok-embodied-tee": ["Red", "Black"],
  "a-ok-auto-compact-tee": ["Black", "White", "Navy"],
  "a-ok-long-running-tee": ["Red", "Green", "Black", "White", "Navy"],
  "a-ok-full-pads-tee": ["Red", "Yellow", "Green", "White"],
  "a-ok-sovereign-tee": ["Red", "Yellow", "White", "Black"],
  // The next drop: Bella + Canvas 3001 and Gildan 18500 variants already read for Europe. Backprop's
  // Bone (3001 Heather Natural) wasn't read, so it stays out.
  "a-ok-refusal-tee": ["Green", "Red", "Black", "Navy"],
  "a-ok-distilled-tee": ["Red", "Green", "White"],
  "a-ok-backprop-tee": ["White"],
  "a-ok-bubble-hoodie": ["Bone", "White"],
  // Self-Replicating (18 Dec 2026): 3001 White and Black, the same variants as the tees above.
  "a-ok-self-replicating-tee": ["White", "Black"],
  // The January drop: Bella + Canvas 3001 White and Yellow, variants already read for Europe.
  "a-ok-cron-job-tee": ["White", "Yellow"],
  "a-ok-ape-in-the-middle-tee": ["White"],
};

/**
 * True when this product, in this color, may ship to this European country. The same list holds for
 * all four today; the country is passed so one can differ later. A product with colors needs one.
 */
export function shipsToEurope(
  country: EuropeCountry,
  handle: string | null | undefined,
  color?: string | null
): boolean {
  if (!isEuropeCountry(country)) return false;
  const colors = handle ? EUROPE_COLORS[handle] : undefined;
  if (!colors) return false;
  const wanted = color?.trim().toLowerCase();
  return Boolean(wanted) && colors.some((value) => value.toLowerCase() === wanted);
}

/** The open European countries this product, in this color, can go to. */
export function europeCountriesFor(
  handle: string | null | undefined,
  color?: string | null,
  open: readonly EuropeCountry[] = openEuropeCountries()
): EuropeCountry[] {
  return open.filter((country) => shipsToEurope(country, handle, color));
}

/** Shipping for an order to this country, in US cents. */
export function europeShippingCents(country: EuropeCountry, subtotalCents: number): number {
  const rule = EUROPE[country];
  return rule.freeFromCents !== null && subtotalCents >= rule.freeFromCents ? 0 : rule.flatShippingCents;
}

/** "the UK, Germany and Norway". */
export function europeNames(countries: readonly EuropeCountry[]): string {
  const names = countries.map((country) => EUROPE[country].name);
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** "$15.99 on every order" or "$9.99, free from $50.00". */
export function europeShippingWords(country: EuropeCountry): string {
  const rule = EUROPE[country];
  const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;
  return rule.freeFromCents === null
    ? `${dollars(rule.flatShippingCents)} on every order`
    : `${dollars(rule.flatShippingCents)}, free from ${dollars(rule.freeFromCents)}`;
}

/**
 * Where a checkout should ship, from what a shopper or agent asked for (`ship_to`, a two-letter
 * country code). While no European country is open the field is ignored, as it always was. With one
 * open: nothing, "US" or "CA" means the usual US and Canada checkout; an open European country means
 * a checkout for it alone; anything else is refused with a plain reason.
 */
export function parseShipTo(
  value: unknown,
  open: readonly EuropeCountry[] = openEuropeCountries()
): { shipTo?: EuropeCountry } | { error: string } {
  if (open.length === 0) return {};
  if (value === undefined || value === null || value === "") return {};
  const code = typeof value === "string" ? value.trim().toUpperCase() : "";
  if (code === "US" || code === "CA") return {};
  // "UK" is what people type; the standard code is GB.
  const country = code === "UK" ? "GB" : code;
  if (isEuropeCountry(country) && open.includes(country)) return { shipTo: country };
  return {
    error: `We can't ship to ${isEuropeCountry(country) ? EUROPE[country].name : "that country"} yet. We ship to the US and Canada, and to ${europeNames(open)}: set ship_to to ${["US", "CA", ...open].join(", ")}`,
  };
}

/** One calm sentence on why a cart can't go to a European country, naming what keeps it. */
export function europeNote(country: EuropeCountry, names: readonly string[]): string {
  const unique = Array.from(new Set(names));
  const shown = unique.slice(0, 3);
  const more = unique.length - shown.length;
  const list =
    more > 0
      ? `${shown.join(", ")} and ${more} more`
      : shown.length <= 1
        ? shown.join("")
        : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
  return `We can't yet promise delivery to ${EUROPE[country].name} within two weeks for ${list}, so ${unique.length === 1 ? "it" : "they"} can't go there. Remove ${unique.length === 1 ? "it" : "them"}, or choose another place to ship to.`;
}

/**
 * One sentence for pages that say where the shop ships, or null while every country is closed, so
 * those pages read exactly as before: "Some pieces also ship to the UK and Norway: each piece's page
 * says which."
 */
export function europeAlsoSentence(open: readonly EuropeCountry[] = openEuropeCountries()): string | null {
  if (open.length === 0) return null;
  return `Most tees and hoodies also ship to ${europeNames(open)}, at ${open.length === 1 ? "its" : "each country's"} own shipping charge: each piece's page says which.`;
}
