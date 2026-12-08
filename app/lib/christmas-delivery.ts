import { MONTHLY_DEAL_HANDLE } from "@/app/lib/monthly-deal";
import { SHIPPING_COUNTRIES, regionName, type ShippingCountry } from "@/app/lib/shipping";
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
 * in the US or Canada, so none is listed. After the date the line is gone, and an item or
 * country with no date says nothing.
 *
 * Dates are calendar days in the shop's time zone (US Eastern), so the line goes at midnight
 * Eastern, three hours before Printful's own deadlines close (end of day Pacific).
 *
 * Kept free of catalog imports so the browser can read it.
 */

/** Calendar days are counted here. */
export const SHOP_TIME_ZONE = "America/New_York";

/**
 * Business days an order can wait before it is placed with Printful. While orders are placed by
 * hand, the thank-you page promises "within 1-2 business days" (app/checkout/success/page.tsx).
 * Set to 0 only once every paid order reaches Printful, confirmed, the moment it is paid.
 */
export const PLACING_BUSINESS_DAYS = 2;

/**
 * Printful's slowest published time, in business days with printing included, for anything on
 * sale that can ship to each country. Read from Printful's product pages on 8 December 2026:
 * US 7-10 on every blank on sale (8-10 most, 7-9 all-over prints); Canada 6-9 on every colour
 * still open to Canada (slower colours ship to the US only: app/lib/us-only.ts).
 */
export const SLOWEST_BUSINESS_DAYS: Readonly<Record<ShippingCountry, number>> = { US: 10, CA: 9 };

export type ChristmasRule = {
  /** The last day a parcel may arrive, YYYY-MM-DD. */
  deliverBy: string;
  /** Printful's own last order day for Christmas, per country, YYYY-MM-DD. A country without one gets no date. */
  printfulDeadline: Partial<Record<ShippingCountry, string>>;
};

/**
 * One rule per year. 2026: Printful's "Holiday order deadlines 2026" page, Christmas, apparel made
 * and shipped in the US, standard shipping: 9 December (read 8 December 2026). Its Canada date
 * wasn't readable, so Canada gets no date: add it here once read from Printful's page.
 */
export const CHRISTMAS_RULES: Readonly<Record<number, ChristmasRule>> = {
  2026: { deliverBy: "2026-12-24", printfulDeadline: { US: "2026-12-09" } },
};

/**
 * Products with no Printful delivery time on record, so no date is given for them anywhere:
 * the five older products whose blank nobody has identified, the monthly-deal hoodie (blank
 * unrecorded) and the sticker (no Printful product named). Any other garment's slowest time is
 * in SLOWEST_BUSINESS_DAYS. A cart line with no handle yet counts as unknown too.
 */
export const NO_DELIVERY_TIME: ReadonlySet<string> = new Set([
  "a-ok-the-typewriter",
  "mixture-of-apes-finetuned-personalities-tee",
  "1984-ape",
  "ape-ocalypse-drip-dress-for-the-unknown",
  "a-ok-baby-ape-little-operator",
  MONTHLY_DEAL_HANDLE,
  "a-ok-machine-payable-sticker",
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

/** The last day to order for Christmas delivery to this country in that year's rule, or null when there is none. */
export function christmasOrderBy(
  country: ShippingCountry,
  rule: ChristmasRule | undefined,
  placingDays: number = PLACING_BUSINESS_DAYS
): string | null {
  if (!rule) return null;
  const deadline = rule.printfulDeadline[country];
  if (!deadline) return null;
  const bySum = latestStart(rule.deliverBy, placingDays + SLOWEST_BUSINESS_DAYS[country]);
  const byDeadline = latestStart(deadline, placingDays);
  return bySum < byDeadline ? bySum : byDeadline;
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

export type DeliveryLine = { handle?: string | null; color?: string | null };

/**
 * One calm sentence for a product (one line) or a cart (all its lines), or null: "Order by
 * 9 December for delivery by Christmas in the US." Only countries every line can ship to, with a
 * date not yet past. Null if any line has no delivery time on record.
 */
export function christmasOrderByLine(
  lines: readonly DeliveryLine[],
  now: Date,
  {
    countries: limit,
    rules = CHRISTMAS_RULES,
    placingDays = PLACING_BUSINESS_DAYS,
  }: {
    /** Where the page already says it ships, when fewer places than its lines (as ShippingNotice takes). */
    countries?: readonly string[];
    rules?: Readonly<Record<number, ChristmasRule>>;
    placingDays?: number;
  } = {}
): string | null {
  if (lines.length === 0) return null;
  if (lines.some((line) => !line.handle || NO_DELIVERY_TIME.has(line.handle))) return null;

  const today = shopToday(now);
  const rule = rules[Number(today.slice(0, 4))];
  const countries = cartShippingCountries(lines).filter((country) => !limit || limit.includes(country));
  const dates = SHIPPING_COUNTRIES.filter((country) => countries.includes(country))
    .map((country) => ({ country, day: christmasOrderBy(country, rule, placingDays) }))
    .filter((entry): entry is { country: ShippingCountry; day: string } => entry.day !== null && today <= entry.day);

  if (dates.length === 0) return null;
  if (dates.every((entry) => entry.day === dates[0].day)) {
    return `Order by ${dayName(dates[0].day)} for delivery by Christmas in ${regionName(dates.map((entry) => entry.country))}.`;
  }
  const [first, ...rest] = [...dates].sort((a, b) => (a.day < b.day ? -1 : 1));
  const others = rest.map((entry) => `by ${dayName(entry.day)} in ${regionName([entry.country])}`).join(", or ");
  return `Order by ${dayName(first.day)} for delivery by Christmas in ${regionName([first.country])}, or ${others}.`;
}
