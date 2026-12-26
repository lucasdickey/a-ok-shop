import { MONTHLY_DEAL_HANDLE } from "@/app/lib/monthly-deal";
import { PLACING_BUSINESS_DAYS } from "@/app/lib/placing";
import { EXPRESS_COUNTRY, SHIPPING_COUNTRIES, regionName, type ShippingCountry } from "@/app/lib/shipping";
import { cartShippingCountries } from "@/app/lib/us-only";

/*
 * The "order by" line for Christmas delivery, on product pages and in the cart.
 *
 * The rule: never promise more than the worst case. A country gets a date only when both of
 * these are on record, and the date is the earlier of the two:
 *   1. Printful's slowest published delivery time for anything that can ship there, plus the
 *      days an order can wait before it is placed with Printful, counted back from 24 December.
 *   2. Printful's own Christmas order deadline for that country, minus that same wait.
 * Business days skip Saturdays and Sundays. No public holiday falls between 1 and 24 December
 * in the US or Canada, so none is listed.
 *
 * From the day after a country's date, through 25 December, the line says plainly that an order
 * placed now may not arrive by Christmas there (no date, no promise). A country with no date of
 * its own gets that line from the day after the earliest date on record, or after its own worst
 * case, whichever comes first: Printful's deadlines fall within days of each other, and silence
 * would let a shopper assume delivery. From 26 December nothing shows until the next year's.
 *
 * Dates are calendar days in the shop's time zone (US Eastern), so the line goes at midnight
 * Eastern, three hours before Printful's own deadlines close (end of day Pacific).
 *
 * Kept free of catalog imports so the browser can read it.
 */

/** Calendar days are counted here. */
export const SHOP_TIME_ZONE = "America/New_York";

/**
 * Business days an order can wait before it is placed with Printful by hand: see app/lib/placing.ts.
 * The Christmas dates here keep it, so they never promise more than the worst case.
 */
export { PLACING_BUSINESS_DAYS };

/**
 * Printful's slowest published time, in business days with printing included, for anything on
 * sale that can ship to each country. Read from Printful's product pages on 8 December 2026:
 * US 7-10 on every blank on sale (8-10 most, 7-9 all-over prints; the embroidered cap 6-9, read
 * 9 December); Canada 6-9 on every colour still open to Canada (slower colours ship to the US
 * only: app/lib/us-only.ts).
 */
export const SLOWEST_BUSINESS_DAYS: Readonly<Record<ShippingCountry, number>> = { US: 10, CA: 9 };

/**
 * Printful's slowest express time, in business days with making included, where the shop offers express
 * (the US alone): the same figure as EXPRESS_BUSINESS_DAYS.slowest in app/lib/delivery-time.ts, which
 * imports this file, so it is repeated here and a test keeps the two equal.
 */
export const EXPRESS_SLOWEST_BUSINESS_DAYS: Readonly<Partial<Record<ShippingCountry, number>>> = { US: 8 };

/** Printful's fastest times, repeated from app/lib/delivery-time.ts for the same reason, and kept equal by the same test. */
export const FASTEST_DAYS: Readonly<Record<ShippingCountry, number>> = { US: 7, CA: 6 };
export const EXPRESS_FASTEST_DAYS: Readonly<Partial<Record<ShippingCountry, number>>> = { US: 3 };

export type ChristmasRule = {
  /** The last day a parcel may arrive, YYYY-MM-DD. */
  deliverBy: string;
  /** Printful's own last order day for Christmas, per country, YYYY-MM-DD. A country without one gets no date. */
  printfulDeadline: Partial<Record<ShippingCountry, string>>;
  /** Printful's own last order day for Christmas with express, per country, YYYY-MM-DD. Without one, express gets no date. */
  printfulExpressDeadline?: Partial<Record<ShippingCountry, string>>;
};

/**
 * One rule per year. 2026: Printful's "Holiday order deadlines 2026" page, Christmas, apparel made
 * and shipped in the US, standard shipping: 9 December (read 8 December 2026); express: 15 December
 * (read 11 December 2026). Its Canada date wasn't readable, so Canada gets no date: add it here once
 * read from Printful's page.
 */
export const CHRISTMAS_RULES: Readonly<Record<number, ChristmasRule>> = {
  2026: { deliverBy: "2026-12-24", printfulDeadline: { US: "2026-12-09" }, printfulExpressDeadline: { US: "2026-12-15" } },
};

/**
 * Products with no Printful delivery time on record, so no date is given for them anywhere:
 * the monthly-deal hoodie (linked to the Gildan 18500 since 14 December 2026, but given no dates yet, so its
 * page keeps today's wording), and the downloads, the sticker and the Desk Kit (nothing is printed or shipped,
 * so a cart's delivery lines read only its other lines: shippedLines in the cart drawer). Any other
 * garment's slowest time is in SLOWEST_BUSINESS_DAYS: Hallucinated Keystrokes (Bella + Canvas 3001) and
 * the 2034 Prophecy hoodie (Gildan 18500) left this list once #261 named their blanks, and the
 * Ape-ocalypse hoodie (Gildan 18500) once its Printful link did. A cart line with no handle yet counts
 * as unknown too.
 */
export const NO_DELIVERY_TIME: ReadonlySet<string> = new Set([
  MONTHLY_DEAL_HANDLE,
  "a-ok-machine-payable-sticker",
  "a-ok-desk-kit",
]);

/** A calendar day as YYYY-MM-DD, read in UTC so a day is a day whatever the computer's zone. */
function parseDay(day: string): Date {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date));
}

function formatDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function isWeekend(date: Date): boolean {
  const weekday = date.getUTCDay();
  return weekday === 0 || weekday === 6;
}

/** The day `count` business days after `day`, not counting `day` itself: Friday + 1 is Monday, and so is Saturday + 1. */
export function addBusinessDays(day: string, count: number): string {
  const date = parseDay(day);
  let left = count;
  while (left > 0) {
    date.setUTCDate(date.getUTCDate() + 1);
    if (!isWeekend(date)) left -= 1;
  }
  return formatDay(date);
}

/** The latest day an order can be placed and still have `count` business days end on or before `by`. */
export function latestStart(by: string, count: number): string {
  const date = parseDay(by);
  while (addBusinessDays(formatDay(date), count) > by) date.setUTCDate(date.getUTCDate() - 1);
  return formatDay(date);
}

/** Today in the shop's time zone, YYYY-MM-DD. */
export function shopToday(now: Date): string {
  // en-CA writes dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: SHOP_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** Printful's slowest time to this country, with express where it has one on record, else standard's. */
function slowestFor(country: ShippingCountry, express: boolean): number {
  return (express ? EXPRESS_SLOWEST_BUSINESS_DAYS[country] : undefined) ?? SLOWEST_BUSINESS_DAYS[country];
}

/**
 * The last day to order for Christmas delivery to this country in that year's rule, or null when there
 * is none. With `express`, by Printful's express deadline and slowest express time: null where either is
 * missing.
 */
export function christmasOrderBy(
  country: ShippingCountry,
  rule: ChristmasRule | undefined,
  placingDays: number = PLACING_BUSINESS_DAYS,
  express: boolean = false
): string | null {
  if (!rule) return null;
  const deadline = express ? rule.printfulExpressDeadline?.[country] : rule.printfulDeadline[country];
  if (!deadline || (express && EXPRESS_SLOWEST_BUSINESS_DAYS[country] === undefined)) return null;
  const bySum = latestStart(rule.deliverBy, placingDays + slowestFor(country, express));
  const byDeadline = latestStart(deadline, placingDays);
  return bySum < byDeadline ? bySum : byDeadline;
}

/** The day after `day`. */
function nextDay(day: string): string {
  const date = parseDay(day);
  date.setUTCDate(date.getUTCDate() + 1);
  return formatDay(date);
}

/**
 * The year's rule, or, for a year with none on record, Christmas with no Printful deadline: no
 * "order by" date for anyone, but the late line still shows once the worst case has passed.
 */
export function christmasRule(year: number, rules: Readonly<Record<number, ChristmasRule>> = CHRISTMAS_RULES): ChristmasRule {
  return rules[year] ?? { deliverBy: `${year}-12-24`, printfulDeadline: {} };
}

/**
 * The first day an order to this country may not arrive by Christmas: the day after its own date,
 * or, with none, the day after the earliest date on record for any country or its own worst case
 * (the slowest time plus the wait to place, back from the deliver-by day), whichever is earlier.
 */
export function christmasLateFrom(
  country: ShippingCountry,
  rule: ChristmasRule,
  placingDays: number = PLACING_BUSINESS_DAYS,
  express: boolean = false
): string {
  const own = christmasOrderBy(country, rule, placingDays, express);
  if (own) return nextDay(own);
  const worstCase = latestStart(rule.deliverBy, placingDays + slowestFor(country, express));
  const known = SHIPPING_COUNTRIES.map((other) => christmasOrderBy(other, rule, placingDays, express)).filter(
    (day): day is string => day !== null
  );
  return nextDay([worstCase, ...known].sort()[0]);
}

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** "7 December" */
function dayName(day: string): string {
  const date = parseDay(day);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
}

/** A product or cart line. Give the size for a cart line: some sizes ship to the US only (app/lib/us-only.ts). */
export type DeliveryLine = { handle?: string | null; color?: string | null; size?: string | null };

/**
 * Calm sentences for a product (one line) or a cart (all its lines), or null. Only countries every
 * line can ship to (and the page's own limit) count.
 *   - Before a country's date: "Order by 7 December for delivery by Christmas in the US." Not for
 *     a line with no delivery time on record.
 *   - From the day after it through 25 December: "Ordered now, this may not arrive by Christmas."
 *     naming the countries only when some others still have a date. Every line gets this one.
 *   - Once even Printful's fastest time ends after 24 December: "Ordered now, this will arrive after
 *     Christmas." Only when that is so everywhere the order can go, and for lines with a time on record.
 *   - Otherwise nothing.
 */
export function christmasOrderByLine(
  lines: readonly DeliveryLine[],
  now: Date,
  options: ChristmasLineOptions = {}
): string | null {
  const sentences = christmasSentences(lines, now, options);
  if (!sentences) return null;
  const kept = [sentences.orderBy, sentences.late].filter((s): s is string => s !== null);
  return kept.length > 0 ? kept.join(" ") : null;
}

/*
 * The printable gift card (app/gift/[ref]/page.tsx) is offered on both thank-you pages after every
 * paid checkout. A shopper deciding now can't know that, so while the line above says an order may
 * not arrive by Christmas, this follows it. It promises nothing about arrival, and says the card
 * comes after paying: before that there is no order, so no card to link to.
 */
export const CHRISTMAS_GIFT_CARD_LINE =
  "After you pay, you can print a note to give on the day, saying a gift is on its way.";

/** What the card shows, for a shopper who asks: true of every card (app/lib/gift-card.ts). */
export const CHRISTMAS_GIFT_CARD_DETAIL =
  "It shows each item's name, color and picture, with a line for To and From. No prices, sizes or buyer details. The link to print it is on the page you see after paying.";

/**
 * The gift card sentence, on exactly the days the "may not arrive by Christmas" sentence shows
 * for these lines (same dates, same Eastern midnight), else null.
 */
export function christmasGiftCardLine(
  lines: readonly DeliveryLine[],
  now: Date,
  options: ChristmasLineOptions = {}
): string | null {
  return christmasSentences(lines, now, options)?.late ? CHRISTMAS_GIFT_CARD_LINE : null;
}

/*
 * The A–OK gift card (app/lib/gift-code.ts, its page at /gift-card) needs no shipping: it is a code
 * shown as soon as it is paid. So while gift cards are on sale (SELL_GIFT_CARDS, read on the server
 * when the site is built and handed down by app/layout.tsx), a shopper told that an order may not
 * arrive by Christmas is offered one in the same place, on exactly the days that sentence shows.
 * Switched off, nothing here shows, and the Christmas notices are as before.
 *
 * Not where the page already offers it or can't sell it: the gift guide's header names the gift card
 * just below its Christmas line; the agents page is for AI agents, which buy through their own route
 * and can't buy a gift card; team orders are for many shirts at once.
 */

/** The gift card's page: the same path as GIFT_CARD_PATH in app/lib/gift-code.ts, which the browser can't import. */
export const GIFT_CARD_OFFER_PATH = "/gift-card";

/** The offer's words around its link, calm and plain: "An A–OK gift card arrives at once: ..." */
export const GIFT_CARD_OFFER_LINK_TEXT = "A–OK gift card";
export const GIFT_CARD_OFFER_AFTER = " arrives at once: a code you get as soon as you pay, to print or send on.";
export const GIFT_CARD_OFFER_TEXT = `An ${GIFT_CARD_OFFER_LINK_TEXT}${GIFT_CARD_OFFER_AFTER}`;

/** Placements of the Christmas line that never offer the gift card (see above). */
export const NO_GIFT_CARD_OFFER_PLACEMENTS: ReadonlySet<string> = new Set(["gift_guide", "agents_page", "team_orders"]);

export type GiftCardOfferOptions = ChristmasLineOptions & {
  /** Whether gift cards are on sale (giftCardsOn() on the server). Off unless true. */
  giftCardsOn: boolean;
  /** Where the line is (ChristmasOrderBy's placement); none for the "Before you order" note. */
  placement?: string;
};

/**
 * Whether to offer the gift card with the Christmas notice for these lines now: only with gift cards
 * on sale, outside the placements above, and only while the "may not arrive by Christmas" sentence
 * shows for them (the same dates and Eastern midnight as christmasGiftCardLine).
 */
export function christmasGiftCardOffer(
  lines: readonly DeliveryLine[],
  now: Date,
  { giftCardsOn, placement, ...options }: GiftCardOfferOptions
): boolean {
  if (giftCardsOn !== true) return false;
  if (placement !== undefined && NO_GIFT_CARD_OFFER_PLACEMENTS.has(placement)) return false;
  return christmasSentences(lines, now, options)?.late != null;
}

/*
 * The gift guide's "Before you order" note on late delivery. It says an order may arrive after
 * Christmas, so it shows on exactly the days the "may not arrive" sentence shows for the guide's
 * products (the same switch, ending at midnight Eastern between 25 and 26 December), else null. Once
 * that sentence says "will arrive after Christmas", so does this.
 */
export const CHRISTMAS_LATE_ORDER_NOTE =
  "Your gift may arrive after Christmas. Once you pay, you can print a note that says a gift is on its way.";
export const CHRISTMAS_AFTER_ORDER_NOTE = CHRISTMAS_LATE_ORDER_NOTE.replace("may arrive", "will arrive");

export function christmasLateOrderNote(
  lines: readonly DeliveryLine[],
  now: Date,
  options: ChristmasLineOptions = {}
): string | null {
  const sentences = christmasSentences(lines, now, options);
  if (!sentences?.late) return null;
  return sentences.after ? CHRISTMAS_AFTER_ORDER_NOTE : CHRISTMAS_LATE_ORDER_NOTE;
}

export type ChristmasLineOptions = {
  /** Where the page already says it ships, when fewer places than its lines (as ShippingNotice takes). */
  countries?: readonly string[];
  rules?: Readonly<Record<number, ChristmasRule>>;
  placingDays?: number;
  /**
   * The cart's Express choice: the sentences then go by Printful's express deadline and time, for the
   * one country express goes to, and say so ("With express, order by ..."; "Even with express, ...").
   */
  express?: boolean;
};

/** The "order by" and late sentences for these lines today, each or both null, and whether arrival is after Christmas for certain; null for no lines or countries. */
function christmasSentences(
  lines: readonly DeliveryLine[],
  now: Date,
  { countries: limit, rules = CHRISTMAS_RULES, placingDays = PLACING_BUSINESS_DAYS, express = false }: ChristmasLineOptions
): { orderBy: string | null; late: string | null; after: boolean } | null {
  if (lines.length === 0) return null;
  const unknownTime = lines.some((line) => !line.handle || NO_DELIVERY_TIME.has(line.handle));

  const today = shopToday(now);
  const year = Number(today.slice(0, 4));
  const rule = christmasRule(year, rules);
  const countries = SHIPPING_COUNTRIES.filter(
    (country) =>
      cartShippingCountries(lines).includes(country) &&
      (!limit || limit.includes(country)) &&
      (!express || country === EXPRESS_COUNTRY)
  );
  if (countries.length === 0) return null;

  const christmas = `${year}-12-25`;
  const late = countries.filter(
    (country) => christmasLateFrom(country, rule, placingDays, express) <= today && today <= christmas
  );
  const dates = unknownTime
    ? []
    : countries
        .map((country) => ({ country, day: christmasOrderBy(country, rule, placingDays, express) }))
        .filter((entry): entry is { country: ShippingCountry; day: string } => entry.day !== null && today <= entry.day);

  // Even an order placed today and made at Printful's fastest would miss 24 December; the 25th is a holiday.
  const fastest = (country: ShippingCountry) => (express ? EXPRESS_FASTEST_DAYS[country] : undefined) ?? FASTEST_DAYS[country];
  // The deal hoodie is given no "order by" date, but its blank is known (the Gildan 18500, app/lib/monthly-deal.ts),
  // and so is the soonest it can come: when that is too late, it says so like any other garment.
  const unknownFastest =
    unknownTime &&
    lines.some((line) => !line.handle || (NO_DELIVERY_TIME.has(line.handle) && line.handle !== MONTHLY_DEAL_HANDLE));
  const after =
    !unknownFastest &&
    late.length === countries.length &&
    countries.every((country) => addBusinessDays(today, fastest(country)) > rule.deliverBy);

  if (express) {
    const lateExpress = after ? EXPRESS_AFTER_SENTENCE : EXPRESS_LATE_SENTENCE;
    return { orderBy: expressOrderBySentence(dates), late: late.length > 0 ? lateExpress : null, after };
  }
  return { orderBy: orderBySentence(dates), late: after ? AFTER_SENTENCE : lateSentence(late, countries), after };
}

/** With Express ticked, express goes to one country, so one date at most: "With express, order by 15 December for delivery by Christmas in the US." */
function expressOrderBySentence(dates: readonly { country: ShippingCountry; day: string }[]): string | null {
  if (dates.length === 0) return null;
  return `With express, order by ${dayName(dates[0].day)} for delivery by Christmas in ${regionName([dates[0].country])}.`;
}

/** The late sentence with Express ticked: no date and no promise, and plain that it counts express. */
const EXPRESS_LATE_SENTENCE = "Even with express, ordered now this may not arrive by Christmas.";

/** Once even the fastest delivery comes after Christmas, "may not" would leave a hope that isn't there. */
const AFTER_SENTENCE = "Ordered now, this will arrive after Christmas.";
const EXPRESS_AFTER_SENTENCE = "Even with express, ordered now this will arrive after Christmas.";

function orderBySentence(dates: readonly { country: ShippingCountry; day: string }[]): string | null {
  if (dates.length === 0) return null;
  if (dates.every((entry) => entry.day === dates[0].day)) {
    return `Order by ${dayName(dates[0].day)} for delivery by Christmas in ${regionName(dates.map((entry) => entry.country))}.`;
  }
  const [first, ...rest] = [...dates].sort((a, b) => (a.day < b.day ? -1 : 1));
  const others = rest.map((entry) => `by ${dayName(entry.day)} in ${regionName([entry.country])}`).join(", or ");
  return `Order by ${dayName(first.day)} for delivery by Christmas in ${regionName([first.country])}, or ${others}.`;
}

/** No date and no promise: only that it may not make it. The countries are named only when some others still can. */
function lateSentence(late: readonly ShippingCountry[], countries: readonly ShippingCountry[]): string | null {
  if (late.length === 0) return null;
  if (late.length === countries.length) return "Ordered now, this may not arrive by Christmas.";
  return `Ordered now, this may not arrive by Christmas in ${regionName(late)}.`;
}

/*
 * Express, after its promised date has passed: Printful's own last express day for Christmas may still
 * be ahead. While an order placed today can still reach Printful by that day after the wait to place it,
 * the shop says so, and says plainly that arrival by Christmas isn't certain: Printful's slowest express
 * time, counted from its deadline, ends after 24 December, which is why christmasOrderBy gives no
 * express date any more. No promise and no countdown, and gone from the next day.
 *
 * 2026: Printful's express deadline is Tuesday 15 December (end of day Pacific). Less the 2 business
 * days' wait to place an order, that is Sunday 13 December. Days are counted in the shop's time zone
 * (US Eastern, as every Christmas date here), so the line goes at midnight Eastern between 13 and
 * 14 December (2026-12-14T05:00:00Z), the same instant for every visitor. An order from that Sunday
 * evening is placed by the end of Tuesday, three hours before Printful's Pacific deadline closes.
 */

/** The last day an express order can be placed and still reach Printful by its Christmas express deadline, or null with none. */
export function christmasExpressReachBy(
  country: ShippingCountry,
  rule: ChristmasRule,
  placingDays: number = PLACING_BUSINESS_DAYS
): string | null {
  const deadline = rule.printfulExpressDeadline?.[country];
  return deadline ? latestStart(deadline, placingDays) : null;
}

export type ChristmasExpressReachOptions = {
  /** Whether the page or cart offers express for these lines (expressFor, or the cart's own offer). */
  expressOffered: boolean;
  /** Where the page already says it ships, when fewer places than its lines. */
  countries?: readonly string[];
  rules?: Readonly<Record<number, ChristmasRule>>;
  placingDays?: number;
};

/**
 * "With express, an order placed by 13 December reaches our print partner by its last express day for
 * Christmas, though arrival by Christmas isn't certain." Only where express is offered and the lines can
 * ship to the US, only after express's own promised date (until then, that line names the date), and
 * only through the last day to reach Printful in time. Otherwise null.
 */
export function christmasExpressReachLine(
  lines: readonly DeliveryLine[],
  now: Date,
  { expressOffered, countries: limit, rules = CHRISTMAS_RULES, placingDays = PLACING_BUSINESS_DAYS }: ChristmasExpressReachOptions
): string | null {
  if (!expressOffered || lines.length === 0) return null;
  if (lines.some((line) => !line.handle || NO_DELIVERY_TIME.has(line.handle))) return null;
  if (!cartShippingCountries(lines).includes(EXPRESS_COUNTRY) || (limit && !limit.includes(EXPRESS_COUNTRY))) return null;

  const today = shopToday(now);
  const rule = christmasRule(Number(today.slice(0, 4)), rules);
  const reachBy = christmasExpressReachBy(EXPRESS_COUNTRY, rule, placingDays);
  if (!reachBy || today > reachBy) return null;
  const promised = christmasOrderBy(EXPRESS_COUNTRY, rule, placingDays, true);
  if (promised && today <= promised) return null;
  return `With express, an order placed by ${dayName(reachBy)} reaches our print partner by its last express day for Christmas, though arrival by Christmas isn't certain.`;
}
