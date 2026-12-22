import { NO_DELIVERY_TIME, PLACING_BUSINESS_DAYS, SLOWEST_BUSINESS_DAYS } from "@/app/lib/christmas-delivery";
import { europePlacingBusinessDays } from "@/app/lib/placing";
import {
  EUROPE,
  EUROPE_COUNTRIES,
  europeAlsoSentence,
  europeShippingWords,
  openEuropeCountries,
  type EuropeCountry,
} from "@/app/lib/europe";
import {
  EXPRESS_EXTRA_HEAVY_CENTS,
  EXPRESS_EXTRA_TEE_CENTS,
  EXPRESS_SHIPPING_CENTS,
  SHIPPING_COUNTRIES,
  isDownloadHandle,
  type ShippingCountry,
} from "@/app/lib/shipping";

/*
 * Every delivery time the shop tells a buyer, built from two figures so they can't drift apart:
 *   - The wait before an order is placed with Printful: PLACING_BUSINESS_DAYS while it is placed by hand.
 *   - Printful's published times, printing included: FASTEST_BUSINESS_DAYS to SLOWEST_BUSINESS_DAYS.
 * Each function takes the wait as an argument. The server works it out per order from the shop's own
 * settings (placingBusinessDays in app/lib/placing-days.ts): 0 once automatic Printful orders are
 * fully on and every item in the order can go by itself. The checkout note, the order email, both
 * thank-you pages and the agents and team pages pass that figure in, so the wait drops out of each
 * without a code change. Left out, the wait for placing by hand applies, as it does in the browser.
 * Where an order can go to the US only (app/lib/us-only.ts), pass its countries, and the wording
 * names the US time alone: nothing about Canada for an order that can't go there. An order to a
 * European country (app/lib/europe.ts, each off unless the owner turns it on) passes that country
 * alone, and the wording names that country's own time.
 *
 * Kept free of catalog imports so the browser can read it.
 */

/** Printful's fastest published time, in business days with printing included (read 8 December 2026). */
export const FASTEST_BUSINESS_DAYS: Readonly<Record<ShippingCountry, number>> = { US: 7, CA: 6 };

/** What a business day is, for the shipping page: said once, beside the times that count them. */
export const BUSINESS_DAYS_LINE = "Business days are Monday to Friday, not counting public holidays.";

/** "within 1-2 business days", or null when orders reach Printful the moment they are paid. */
export function placingWait(placingDays: number = PLACING_BUSINESS_DAYS): string | null {
  if (placingDays <= 0) return null;
  return placingDays === 1 ? "within 1 business day" : `within 1-${placingDays} business days`;
}

/** A country an order can go to: the US and Canada always, a European one once its setting is on. */
export type DeliveryCountry = ShippingCountry | EuropeCountry;

const PLACE_NAMES: Readonly<Record<ShippingCountry, string>> = { US: "the US", CA: "Canada" };

const placeName = (country: DeliveryCountry) =>
  country === "US" || country === "CA" ? PLACE_NAMES[country] : EUROPE[country].name;

/** Printful's published times there, in business days with printing included. */
function fastestDays(country: DeliveryCountry): number {
  return country === "US" || country === "CA" ? FASTEST_BUSINESS_DAYS[country] : EUROPE[country].fastestBusinessDays;
}
function slowestDays(country: DeliveryCountry): number {
  return country === "US" || country === "CA" ? SLOWEST_BUSINESS_DAYS[country] : EUROPE[country].slowestBusinessDays;
}

/** The countries to name, in the shop's usual order; the US and Canada when the list names none we ship to. */
function namedCountries(countries: readonly string[]): DeliveryCountry[] {
  const named: DeliveryCountry[] = [
    ...SHIPPING_COUNTRIES.filter((country) => countries.includes(country)),
    ...EUROPE_COUNTRIES.filter((country) => countries.includes(country)),
  ];
  return named.length > 0 ? named : [...SHIPPING_COUNTRIES];
}

/** "12 business days in the US and 11 in Canada": the unit said once, after the first figure. */
function perCountry(countries: readonly string[], figure: (country: DeliveryCountry) => string): string {
  const parts = namedCountries(countries).map(
    (country, i) => `${figure(country)}${i === 0 ? " business days" : ""} in ${placeName(country)}`
  );
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** "about 7-10 business days in the US and 6-9 in Canada", or "about 7-10 business days in the US" */
export function printfulTime(countries: readonly string[] = SHIPPING_COUNTRIES): string {
  return `about ${perCountry(countries, (country) => `${fastestDays(country)}-${slowestDays(country)}`)}`;
}

/** The longest an order can take from payment, per country: the wait plus Printful's slowest time. */
export function longestBusinessDays(
  country: DeliveryCountry,
  placingDays: number = PLACING_BUSINESS_DAYS
): number {
  return Math.max(0, placingDays) + slowestDays(country);
}

/**
 * One open European country's charge and time: "Norway: shipping $15.99 on every order. Allow up to
 * 10 business days." The wait is the one the country check reads (europePlacingBusinessDays,
 * app/lib/placing.ts), so a country is never shown open with a time over two weeks.
 */
export function europeShortLine(country: EuropeCountry, placingDays: number = europePlacingBusinessDays()): string {
  const name = EUROPE[country].name;
  return `${name.charAt(0).toUpperCase()}${name.slice(1)}: shipping ${europeShippingWords(country)}. Allow up to ${longestBusinessDays(
    country,
    placingDays
  )} business days.`;
}

/** The pages' "also ships to" sentence with each open country's charge and time, or null while all are closed. */
export function europeAlsoLines(open: readonly EuropeCountry[] = openEuropeCountries()): string | null {
  const also = europeAlsoSentence(open);
  return also === null ? null : [also, ...open.map((country) => europeShortLine(country))].join(" ");
}

/**
 * The delivery time in plain sentences, with the sum done for the buyer:
 * "We place your order with our print partner within 1-2 business days; from then, delivery takes
 * about 7-10 business days in the US and 6-9 in Canada. In all, allow up to 12 business days in
 * the US and 11 in Canada." For an order that ships to the US only, pass ["US"]: "... delivery takes
 * about 7-10 business days in the US. In all, allow up to 12 business days in the US."
 */
export function deliveryTime(
  placingDays: number = PLACING_BUSINESS_DAYS,
  countries: readonly string[] = SHIPPING_COUNTRIES
): string {
  const wait = placingWait(placingDays);
  if (!wait) return `Delivery takes ${printfulTime(countries)}.`;
  return (
    `We place your order with our print partner ${wait}; from then, delivery takes ${printfulTime(countries)}. ` +
    `In all, allow up to ${perCountry(countries, (country) => String(longestBusinessDays(country, placingDays)))}.`
  );
}

/**
 * Stripe Checkout's note above the Pay button (Stripe allows up to 1200 characters). An express
 * checkout (`express`), which ships to the US only, gives the express time instead.
 */
export function checkoutDeliveryNote(
  placingDays: number = PLACING_BUSINESS_DAYS,
  countries: readonly string[] = SHIPPING_COUNTRIES,
  express: boolean = false
): string {
  if (express) return `Made to order. ${expressDeliveryTime(placingDays)}`;
  return `Made to order. ${deliveryTime(placingDays, countries)}`;
}

/** The delivery line in the order confirmation email: the US time alone for a US-only order. */
export function orderEmailDeliveryLine(
  placingDays: number = PLACING_BUSINESS_DAYS,
  countries: readonly string[] = SHIPPING_COUNTRIES
): string {
  return `Your items are made to order. ${deliveryTime(placingDays, countries)}`;
}

/** The thank-you page's steps on delivery, one per line: the US time alone for a US-only order. */
export function thankYouDeliverySteps(
  placingDays: number = PLACING_BUSINESS_DAYS,
  countries: readonly string[] = SHIPPING_COUNTRIES
): string[] {
  const wait = placingWait(placingDays);
  if (!wait) return [`Delivery takes ${printfulTime(countries)}, printing or embroidery included`];
  return [
    `We place your order with our print partner ${wait}`,
    `From then, delivery takes ${printfulTime(countries)}, printing or embroidery included`,
  ];
}

/** What the agents and team-orders pages tell a buyer about delivery. */
export function agentDeliveryLines(placingDays: number = PLACING_BUSINESS_DAYS): string[] {
  const wait = placingWait(placingDays);
  if (!wait) return ["Each piece is made for your order.", `Delivery takes ${printfulTime()}, printing or embroidery included.`];
  return [
    `Each piece is made for your order. We place it with our print partner ${wait}.`,
    `From then, delivery takes ${printfulTime()}, printing or embroidery included.`,
  ];
}

/* ------------------------------------------------------------------ express */

/*
 * Express: a paid choice at checkout, for US addresses only (price in app/lib/shipping.ts). Printful
 * makes the order in 2-5 business days, then ships it in 1-3, door to door 3-8. Read on Printful's
 * shipping page and its help article on US express, 11 December 2026. As with standard, every stated
 * time adds the wait before an order is placed.
 *
 * Printful offers no express on the embroidered cap or the Operator Turnaround hoodie (its draft
 * orders quoted none, alone or with a tee, 11 December 2026), so no cart that holds either offers it.
 * Nor does the Fuzzy Spectrum sweatshirt: it has no usable print file, so the owner places it by hand
 * once its original art is found, and the express total (placing wait plus Printful's express) can't
 * be promised for it.
 */

/** Printful's express to US addresses, in business days, making included. */
export const EXPRESS_BUSINESS_DAYS = { fastest: 3, slowest: 8 } as const;

/**
 * Products that never go express: two that Printful won't ship express (the embroidered cap, and the
 * Operator Turnaround hoodie, whose Stanley/Stella Chaser blank gets no express offer), and the Fuzzy
 * Spectrum sweatshirt, which has no usable print file to place in time, and the three long-sleeve tees,
 * whose express price Printful hasn't quoted. Kept here, not read from the
 * catalog, so the browser can use it; a test checks it against the catalog's embroidered products.
 */
export const NO_EXPRESS_HANDLES: ReadonlySet<string> = new Set([
  "a-ok-cap",
  "a-ok-operator-turnaround-hoodie",
  // Off sale since 14 December 2026 until its original art and a fair-made blank are in; kept for its return.
  "a-ok-fuzzy-spectrum-sweatshirt",
  // The Bella + Canvas 3501 long sleeves: Printful's express price for this blank isn't public and
  // wasn't quoted, so they go standard only until a quote shows what express charges covers it.
  "a-ok-long-context-long-sleeve-tee",
  "a-ok-long-running-long-sleeve-tee",
  "a-ok-deepfake-long-sleeve-tee",
]);

/**
 * Whether express can be offered for these products (a cart's lines, or one product): not for no
 * lines, a line with no Printful delivery time on record (app/lib/christmas-delivery.ts), where no
 * express time can be promised, or a line Printful won't ship express (NO_EXPRESS_HANDLES). A download
 * (isDownloadHandle) ships nothing, so it is left out: it neither offers express alone nor stops it.
 */
export function expressFor(handles: readonly (string | null | undefined)[]): boolean {
  const shipped = handles.filter((handle) => !isDownloadHandle(handle));
  if (shipped.length === 0) return false;
  return shipped.every((handle) => Boolean(handle) && !NO_DELIVERY_TIME.has(handle!) && !NO_EXPRESS_HANDLES.has(handle!));
}

/** The longest an express order can take from payment: the wait to place it plus Printful's slowest express time. */
export function expressLongestBusinessDays(placingDays: number = PLACING_BUSINESS_DAYS): number {
  return Math.max(0, placingDays) + EXPRESS_BUSINESS_DAYS.slowest;
}

/** "$12.99" */
function dollars(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

/** The express price rule: "$12.99 for the first piece, plus $2.50 for each more tee and $6.99 for each more hoodie or sweatshirt". */
export function expressPriceWords(): string {
  // One template literal: the build's minifier dropped " for each more tee " when two were joined with +.
  const [first, tee, heavy] = [EXPRESS_SHIPPING_CENTS, EXPRESS_EXTRA_TEE_CENTS, EXPRESS_EXTRA_HEAVY_CENTS].map(dollars);
  return `${first} for the first piece, plus ${tee} for each more tee and ${heavy} for each more hoodie or sweatshirt`;
}

/** The express price, for the shipping page and the Terms. */
export function expressCostLine(): string {
  return (
    `Express shipping, for US addresses only, is ${expressPriceWords()} (in an order with both, a hoodie or ` +
    "sweatshirt counts as the first piece). It is charged even on orders that ship free with standard shipping. " +
    "You choose it in your cart before checkout, which then asks for a phone number for the carrier. It isn't " +
    // The Operator Turnaround hoodie, also never shipped express, is off sale until its art is redrawn: when it is
    // back, say "the embroidered cap or the Operator Turnaround hoodie" again. The Fuzzy Spectrum sweatshirt, also
    // never express, is off sale until its original art and a fair-made blank are in: when it is back, add
    // "or with the Fuzzy Spectrum sweatshirt, which we can't place with our print partner in time for express" again.
    // The long sleeves (NO_EXPRESS_HANDLES) have no express price quoted by Printful, so they ship standard only.
    "offered on orders with the embroidered cap, which our print partner doesn't ship express, or with a " +
    "long-sleeve tee, which ships by standard shipping only."
  );
}

/**
 * The express time in plain sentences, for pages that cover every item: "With express, we place your
 * order with our print partner within 1-2 business days; from then, delivery takes about 3-8 business
 * days. In all, allow up to 10 business days."
 */
export function expressDeliveryTime(placingDays: number = PLACING_BUSINESS_DAYS): string {
  const time = `about ${EXPRESS_BUSINESS_DAYS.fastest}-${EXPRESS_BUSINESS_DAYS.slowest} business days`;
  const wait = placingWait(placingDays);
  if (!wait) return `With express, delivery takes ${time}.`;
  return (
    `With express, we place your order with our print partner ${wait}; from then, delivery takes ${time}. ` +
    `In all, allow up to ${expressLongestBusinessDays(placingDays)} business days.`
  );
}

/** One short line for a product page: "Express to US addresses: from $12.99, chosen in your cart. Allow up to 10 business days in all." */
export function expressShortLine(placingDays: number = PLACING_BUSINESS_DAYS): string {
  return `Express to US addresses: from ${dollars(EXPRESS_SHIPPING_CENTS)}, chosen in your cart. Allow up to ${expressLongestBusinessDays(
    placingDays
  )} business days in all.`;
}

/** Standard delivery in one short line for a product page, beside express's: "Standard delivery: allow up to 12 business days in the US and 11 in Canada." */
export function standardShortLine(
  countries: readonly string[] = SHIPPING_COUNTRIES,
  placingDays: number = PLACING_BUSINESS_DAYS
): string {
  return `Standard delivery: allow up to ${perCountry(countries, (country) => String(longestBusinessDays(country, placingDays)))}.`;
}

/** What the cart says under its Express choice: the price rule, the time, and the phone number. */
export function expressCartLine(placingDays: number = PLACING_BUSINESS_DAYS): string {
  return (
    `${expressPriceWords()}. Allow up to ${expressLongestBusinessDays(placingDays)} business days in all. ` +
    "Checkout then takes US addresses only and asks for a phone number."
  );
}

/* ------------------------------------------------------- search data (schema.org) */

/** A range of days in schema.org's form, as Google reads it in a product's shipping details. */
function dayRange(minValue: number, maxValue: number) {
  return { "@type": "QuantitativeValue", minValue, maxValue, unitCode: "DAY" } as const;
}

/** The days the shop's figures count: Monday to Friday. */
const BUSINESS_DAYS = {
  "@type": "OpeningHoursSpecification",
  dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"].map((day) => `https://schema.org/${day}`),
} as const;

/**
 * One shipping option's delivery time for a product's search data, from the same figures as the
 * sentences above: the handling time is the wait before the order is placed ("within 1-2 business
 * days"), the transit time is the print partner's, printing included. So the longest total is the
 * "allow up to" figure the pages state.
 */
function deliveryTimeData(transitFastest: number, transitSlowest: number, placingDays: number) {
  const wait = Math.max(0, placingDays);
  return {
    "@type": "ShippingDeliveryTime",
    businessDays: BUSINESS_DAYS,
    handlingTime: dayRange(Math.min(1, wait), wait),
    transitTime: dayRange(transitFastest, transitSlowest),
  };
}

/** Standard delivery to one country, for a product's search data. */
export function deliveryTimeJsonLd(country: DeliveryCountry, placingDays: number = PLACING_BUSINESS_DAYS) {
  return deliveryTimeData(fastestDays(country), slowestDays(country), placingDays);
}

/** Express delivery (US addresses only), for a product's search data. */
export function expressDeliveryTimeJsonLd(placingDays: number = PLACING_BUSINESS_DAYS) {
  return deliveryTimeData(EXPRESS_BUSINESS_DAYS.fastest, EXPRESS_BUSINESS_DAYS.slowest, placingDays);
}

/**
 * A span of business days as the store-wide shipping policy gives it (schema.org ServicePeriod). Google's
 * shipping-policy guide lists the days as plain day names, where a product's offer wraps them in opening
 * hours (BUSINESS_DAYS above): the same Monday to Friday.
 */
function servicePeriod(minValue: number, maxValue: number) {
  return {
    "@type": "ServicePeriod",
    duration: dayRange(minValue, maxValue),
    businessDays: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"],
  } as const;
}

/** The wait before an order is placed, for the store-wide shipping policy: the handling time each offer gives. */
export function storeHandlingTimeJsonLd(placingDays: number = PLACING_BUSINESS_DAYS) {
  const { minValue, maxValue } = deliveryTimeData(0, 0, placingDays).handlingTime;
  return servicePeriod(minValue, maxValue);
}

/** Standard transit to one country, for the store-wide shipping policy: the transit time each offer gives. */
export function storeTransitTimeJsonLd(country: DeliveryCountry) {
  return servicePeriod(fastestDays(country), slowestDays(country));
}
