import { addBusinessDays } from "@/app/lib/christmas-delivery";

/*
 * Business days as the shipping page defines them for buyers: Monday to Friday, not counting public
 * holidays (BUSINESS_DAYS_LINE in app/lib/delivery-time.ts). The holidays are the US federal ones, with
 * the weekday each is observed on. Days are calendar days written YYYY-MM-DD.
 */

/** Public holidays on the same date every year, as MM-DD. */
const FIXED = new Set(["01-01", "06-19", "07-04", "11-11", "12-25"]);

/** Holidays on the nth Monday of a month: Martin Luther King Jr., Presidents', Labor and Columbus Day. */
const NTH_MONDAY: Readonly<Record<number, number>> = { 1: 3, 2: 3, 9: 1, 10: 2 };

/** Whether a weekday is a US federal holiday, or the day one that falls on a weekend is observed. */
export function isPublicHoliday(day: string): boolean {
  const date = new Date(`${day}T00:00:00Z`);
  const isFixed = (daysAway: number) => FIXED.has(new Date(date.getTime() + daysAway * 86_400_000).toISOString().slice(5, 10));
  if (isFixed(0)) return true;

  const weekday = date.getUTCDay();
  const month = date.getUTCMonth() + 1;
  const dayOfMonth = date.getUTCDate();
  const week = Math.ceil(dayOfMonth / 7);
  if (weekday === 1) return isFixed(-1) || NTH_MONDAY[month] === week || (month === 5 && dayOfMonth > 24); // Memorial Day
  if (weekday === 4) return month === 11 && week === 4; // Thanksgiving
  return weekday === 5 && isFixed(1);
}

/** The day `count` business days after `day`, holidays left out; `day` itself for a count of 0. */
export function addWorkingDays(day: string, count: number): string {
  let date = day;
  for (let left = count; left > 0; ) {
    date = addBusinessDays(date, 1);
    if (!isPublicHoliday(date)) left -= 1;
  }
  return date;
}
