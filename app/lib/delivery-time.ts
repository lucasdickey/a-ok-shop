import { NO_DELIVERY_TIME, PLACING_BUSINESS_DAYS, SLOWEST_BUSINESS_DAYS } from "@/app/lib/christmas-delivery";
import {
  EUROPE,
  EUROPE_COUNTRIES,
  europeAlsoSentence,
  europeShippingWords,
  openEuropeCountries,
  type EuropeCountry,
} from "@/app/lib/europe";
import { EXPRESS_SHIPPING_CENTS, SHIPPING_COUNTRIES, type ShippingCountry } from "@/app/lib/shipping";

/*
 * Every delivery time the shop tells a buyer, built from two figures so they can't drift apart:
 *   - PLACING_BUSINESS_DAYS: the wait before an order is placed with Printful (by hand for now).
 *   - Printful's published times, printing included: FASTEST_BUSINESS_DAYS to SLOWEST_BUSINESS_DAYS.
 * Once every paid order reaches Printful on its own, set PLACING_BUSINESS_DAYS to 0 and the wait
 * drops out of the checkout note, the order email, both thank-you pages and the agents and team
 * pages at once. Each function takes the wait as an argument only so the tests can try 0.
 * Where an order can go to the US only (app/lib/us-only.ts), pass its countries, and the wording
 * names the US time alone: nothing about Canada for an order that can't go there. An order to a
 * European country (app/lib/europe.ts, each off unless the owner turns it on) passes that country
 * alone, and the wording names that country's own time.
 *
 * Kept free of catalog imports so the browser can read it.
 */

/** Printful's fastest published time, in business days with printing included (read 8 December 2026). */
export const FASTEST_BUSINESS_DAYS: Readonly<Record<ShippingCountry, number>> = { US: 7, CA: 6 };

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

/** One open European country's charge and time: "Norway: shipping $15.99 on every order. Allow up to 12 business days." */
export function europeShortLine(country: EuropeCountry, placingDays: number = PLACING_BUSINESS_DAYS): string {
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
 * Stripe Checkout's note above the Pay button (Stripe allows up to 1200 characters). When the checkout
 * offers express (`express`), it adds that time too, for the cart's own products.
 */
export function checkoutDeliveryNote(
  placingDays: number = PLACING_BUSINESS_DAYS,
  countries: readonly string[] = SHIPPING_COUNTRIES,
  express: { embroidered: boolean } | null = null
): string {
  const standard = `Made to order. ${deliveryTime(placingDays, countries)}`;
  if (!express) return standard;
  return `${standard} Express, US addresses only: allow up to ${expressLongestBusinessDays(
    express.embroidered,
    placingDays
  )} business days in all.`;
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
 * makes the order in 2-5 business days (embroidery 2-7), then ships it in 1-3, door to door 3-8
 * (the embroidered cap 3-10). Read on Printful's shipping page and its help article on US express,
 * 11 December 2026. As with standard, every stated time adds the wait before an order is placed.
 */

/** Printful's express to US addresses, in business days, making included. */
export const EXPRESS_BUSINESS_DAYS = { fastest: 3, slowest: 8, slowestEmbroidered: 10 } as const;

/**
 * Products Printful embroiders, which take longer to make. Kept here, not read from the catalog, so
 * the browser can use it; a test checks it against the catalog's print placements.
 */
export const EMBROIDERED_HANDLES: ReadonlySet<string> = new Set(["a-ok-cap"]);

/**
 * Whether express can be offered for these products (a cart's lines, or one product), and whether
 * any is embroidered; null when it can't: no lines, or a line with no Printful delivery time on
 * record (app/lib/christmas-delivery.ts), where no express time can be promised.
 */
export function expressFor(handles: readonly (string | null | undefined)[]): { embroidered: boolean } | null {
  if (handles.length === 0) return null;
  if (handles.some((handle) => !handle || NO_DELIVERY_TIME.has(handle))) return null;
  return { embroidered: handles.some((handle) => EMBROIDERED_HANDLES.has(handle as string)) };
}

/** Printful's slowest express time for an order, in business days, making included. */
export function expressSlowestDays(embroidered: boolean): number {
  return embroidered ? EXPRESS_BUSINESS_DAYS.slowestEmbroidered : EXPRESS_BUSINESS_DAYS.slowest;
}

/** The longest an express order can take from payment: the wait to place it plus Printful's slowest express time. */
export function expressLongestBusinessDays(embroidered: boolean, placingDays: number = PLACING_BUSINESS_DAYS): number {
  return Math.max(0, placingDays) + expressSlowestDays(embroidered);
}

/** "$19.99" */
function dollars(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

/** The express price, for the shipping page and the Terms. */
export function expressCostLine(): string {
  return (
    `Express shipping, for US addresses only, is ${dollars(EXPRESS_SHIPPING_CENTS)} per order, whatever the order's ` +
    "size, including orders that ship free with standard shipping. Checkout offers it beside standard shipping."
  );
}

/**
 * The express time in plain sentences, for pages that cover every item: "With express, we place your
 * order with our print partner within 1-2 business days; from then, delivery takes about 3-8 business
 * days (3-10 for the embroidered cap). In all, allow up to 10 business days (12 for the cap)."
 */
export function expressDeliveryTime(placingDays: number = PLACING_BUSINESS_DAYS): string {
  const { fastest, slowest, slowestEmbroidered } = EXPRESS_BUSINESS_DAYS;
  const time = `about ${fastest}-${slowest} business days (${fastest}-${slowestEmbroidered} for the embroidered cap)`;
  const wait = placingWait(placingDays);
  if (!wait) return `With express, delivery takes ${time}.`;
  return (
    `With express, we place your order with our print partner ${wait}; from then, delivery takes ${time}. ` +
    `In all, allow up to ${expressLongestBusinessDays(false, placingDays)} business days (${expressLongestBusinessDays(
      true,
      placingDays
    )} for the cap).`
  );
}

/**
 * One short line for a product page or the cart: "Express to US addresses: $19.99 at checkout. Allow
 * up to 10 business days in all." The time is for these products: the cap's when one is embroidered.
 */
export function expressShortLine(embroidered: boolean, placingDays: number = PLACING_BUSINESS_DAYS): string {
  return `Express to US addresses: ${dollars(EXPRESS_SHIPPING_CENTS)} at checkout. Allow up to ${expressLongestBusinessDays(
    embroidered,
    placingDays
  )} business days in all.`;
}
