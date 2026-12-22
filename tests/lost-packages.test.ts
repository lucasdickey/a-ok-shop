import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EXPRESS_BUSINESS_DAYS, FASTEST_BUSINESS_DAYS, expressLongestBusinessDays, longestBusinessDays } from "@/app/lib/delivery-time";
import { SHIPPING_COUNTRIES } from "@/app/lib/shipping";

// The Return Policy's lost-package promise, held to what Printful covers. Its help pages (read 22 December
// 2026: "What if my order is lost in the mail?", "What do I do if my order is late?") say it reprints and
// reships at its own cost if the carrier considers the order lost and the shop reports it within 30 days of
// the estimated delivery date, and never when tracking shows the package as delivered.

const PRINTFUL_CLAIM_DAYS = 30;
/** "within the next ten days", below. */
const PROMISED_DAYS = 10;

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const page = readFileSync(path.join(root, "app/returns/page.tsx"), "utf8");
const section = (page.match(/>Lost Packages<\/h2>([\s\S]*?)<\/section>/)?.[1] ?? "")
  .replace(/\{' '\}/g, " ")
  .replace(/<[^>]*>/g, "")
  .replace(/&apos;/g, "'")
  .replace(/\s+/g, " ")
  .trim();

test("the lost-package promise, word for word: only if told in time, only if the carrier lost it, never when delivered", () => {
  assert.equal(
    section,
    "If your package hasn't arrived by the end of the delivery time on our Shipping page, email info@a-ok.ai within the next ten days. " +
      "If you do, and the carrier has lost it, we'll send the lost items again at no cost to you; " +
      "this doesn't cover a package that tracking shows as delivered."
  );
  assert.match(page, /<a href="\/shipping" className="text-blue-600 hover:underline">Shipping page<\/a>/);
});

test("a buyer who writes on the tenth day still leaves time to claim from Printful", () => {
  // The most business days the end of the shop's delivery time can fall after Printful's own estimate: the
  // shop adds the wait to place the order and Printful's slowest time, while Printful may estimate its fastest.
  const gaps = {
    ...Object.fromEntries(
      SHIPPING_COUNTRIES.map((country) => [country, longestBusinessDays(country) - FASTEST_BUSINESS_DAYS[country]])
    ),
    express: expressLongestBusinessDays() - EXPRESS_BUSINESS_DAYS.fastest,
  };
  for (const [name, businessDays] of Object.entries(gaps)) {
    // As calendar days, at most: the weekends crossed, and three public holidays (Canada's Christmas and New Year).
    const calendarDays = businessDays + Math.ceil(businessDays / 5) * 2 + 3;
    const left = PRINTFUL_CLAIM_DAYS - calendarDays - PROMISED_DAYS;
    assert.ok(left >= 5, `${name}: ${left} days left to report it to Printful`);
  }
});
