import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MONTHLY_DEAL, MONTHLY_DEAL_DESCRIPTION, MONTHLY_DEAL_TITLE } from "@/app/lib/monthly-deal";

/*
 * The monthly deal page once read "October 2025 Only" for over a year, because the month was
 * typed into the page and nothing changed it. The page is built ahead of time, so even a month
 * worked out in code would freeze at the last deploy. Shoppers see no month at all instead.
 * These checks fail if a month with a year, or "<month> only", comes back into what they see.
 */

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

const MONTH =
  "(?:January|February|March|April|May|June|July|August|September|October|November|December|" +
  "Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)";
const MONTH_AND_YEAR = new RegExp(`\\b${MONTH}\\.?,?\\s+\\d{4}\\b`, "i");
const MONTH_ONLY = new RegExp(`\\b${MONTH}\\.?\\s+only\\b`, "i");

function assertNoMonth(text: string, where: string) {
  assert.doesNotMatch(text, MONTH_AND_YEAR, `${where} names a month and year`);
  assert.doesNotMatch(text, MONTH_ONLY, `${where} names a month as the deal's end`);
}

test("the checks catch the wording that went stale", () => {
  assert.match("Save $25.00 (33% off) - October 2025 Only", MONTH_AND_YEAR);
  assert.match("Sept. 2026", MONTH_AND_YEAR);
  assert.match("December only", MONTH_ONLY);
  assert.doesNotMatch("THE DEAL: $50.00 in any size", MONTH_AND_YEAR);
  assert.doesNotMatch("THE DEAL: $50.00 in any size", MONTH_ONLY);
});

test("the monthly deal page names no month", () => {
  for (const file of ["app/monthly-deals/page.tsx", "app/monthly-deals/success/page.tsx"]) {
    assertNoMonth(read(file), file);
  }
});

test("the deal's own words, shown on the page, cart and checkout, name no month", () => {
  const shown = [MONTHLY_DEAL.title, MONTHLY_DEAL.description, ...MONTHLY_DEAL.features];
  for (const text of shown) assertNoMonth(text, `"${text}"`);
});

/*
 * The page also promised "New design every month" and the deal listed "Limited monthly release",
 * long after the deal stopped changing, and the main photo carried a leftover "Image 1" test
 * label. Shoppers see neither now.
 */
const MONTHLY_PROMISE = /\b(?:every|each)\s+month\b|\bmonthly\s+(?:release|drop|design)s?\b|\bnew\s+designs?\s+every\b/i;

test("the checks catch the promise that went stale", () => {
  assert.match("Exclusive limited-time offers. New design every month.", MONTHLY_PROMISE);
  assert.match("Limited monthly release", MONTHLY_PROMISE);
  assert.doesNotMatch("One hoodie. One price. Same ape.", MONTHLY_PROMISE);
});

test("the deal page and the deal's own words promise no monthly schedule", () => {
  assert.doesNotMatch(read("app/monthly-deals/page.tsx"), MONTHLY_PROMISE);
  const shown = [MONTHLY_DEAL.title, MONTHLY_DEAL.description, ...MONTHLY_DEAL.features];
  for (const text of shown) assert.doesNotMatch(text, MONTHLY_PROMISE, `"${text}" promises a schedule`);
});

/*
 * The page then still called it "THIS MONTH'S DEAL" under "MONTHLY DEALS", though the deal has been the
 * same hoodie at the same price since October 2025. If the deal ever does change every month, bring the
 * words back and drop these checks. The page's address and the names in the code keep "monthly".
 */
const CALLED_MONTHLY = /\bthis\s+month\b|\bmonthly\s+deals?\b|\bdeals?\s+of\s+the\s+month\b/i;

test("the checks catch a deal called monthly", () => {
  for (const said of ["THIS MONTH&apos;S DEAL:", "MONTHLY DEALS", "Shop More Monthly Deals", "Monthly deal: Day 2 Monkey Hoodie · A-OK", "Deal of the Month"]) {
    assert.match(said, CALLED_MONTHLY);
  }
  for (const fine of ["THE HOODIE DEAL", "THE DEAL: $50.00 in any size", '<Link href="/monthly-deals">', "export default function MonthlyDealsPage() {"]) {
    assert.doesNotMatch(fine, CALLED_MONTHLY);
  }
});

test("nothing a shopper or an AI assistant reads calls the deal monthly", () => {
  for (const file of ["app/monthly-deals/page.tsx", "app/monthly-deals/success/page.tsx", "app/components/WebMcpTools.tsx"]) {
    assert.doesNotMatch(read(file), CALLED_MONTHLY, `${file} calls the deal monthly`);
  }
  for (const text of [MONTHLY_DEAL_TITLE, MONTHLY_DEAL_DESCRIPTION, MONTHLY_DEAL.title, MONTHLY_DEAL.description, ...MONTHLY_DEAL.features]) {
    assert.doesNotMatch(text, CALLED_MONTHLY, `"${text}" calls the deal monthly`);
  }
});

test("the deal photo shows no test label", () => {
  const page = read("app/monthly-deals/page.tsx");
  assert.doesNotMatch(page, />\s*Image\s*\{/, "the page shows an \"Image <n>\" label");
  assert.doesNotMatch(page, /Debug info/i, "the page keeps a debug overlay");
});

/* The deal has one price, and the page shows it plainly: no older price beside it, and no words about a saving. */
const PRICE_COMPARISON = /line-through|<(?:s|del|strike)\b|\bsav(?:e|ings?)\b|\bmark(?:ed)?[ -]?downs?\b|\bon sale\b|\boriginal(?:ly|Price)\b|\bwas \$|%\s*off|\breduced\b/i;

test("the checks catch a price comparison", () => {
  for (const said of ["Save $25.00 (33% off)", "One hoodie. Marked down.", '<span className="line-through">', "MONTHLY_DEAL.originalPrice", "Was $75"]) {
    assert.match(said, PRICE_COMPARISON);
  }
});

test("the deal page shows its price with no older one beside it", () => {
  const page = read("app/monthly-deals/page.tsx");
  assert.doesNotMatch(page, PRICE_COMPARISON);
  assert.match(page, /\$\{MONTHLY_DEAL\.price\.toFixed\(2\)\} in any size/);
  const shown = [MONTHLY_DEAL_TITLE, MONTHLY_DEAL_DESCRIPTION, MONTHLY_DEAL.title, MONTHLY_DEAL.description, ...MONTHLY_DEAL.features];
  for (const text of shown) assert.doesNotMatch(text, PRICE_COMPARISON, `"${text}" compares prices`);
});
