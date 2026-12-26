import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EXPRESS_BUSINESS_DAYS, FASTEST_BUSINESS_DAYS, expressLongestBusinessDays, longestBusinessDays } from "@/app/lib/delivery-time";
import { SHIPPING_COUNTRIES } from "@/app/lib/shipping";

// What the Return Policy promises when an order ships late or its package is lost.
//
// Late: a buyer may cancel until the order ships, for everything they paid, as in the FTC's guide to its Mail,
// Internet, or Telephone Order Merchandise Rule (read 22 December 2026). That rule counts from shipping dates; the
// shop states only delivery times, so its promise goes by those.
//
// Lost: held to what Printful covers. Its help page "What if my order is lost in the mail?" (read the same day)
// says it reprints and reships at its own cost if the carrier considers the order lost and the shop reports it
// within 30 days of the estimated delivery date, and never when tracking shows the package as delivered.

const PRINTFUL_CLAIM_DAYS = 30;
/** "within the next ten days", below. */
const PROMISED_DAYS = 10;

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const page = read("app/returns/page.tsx");
/** A page's source as one line of words: tags out, entities read, spaces joined. */
const words = (source: string) =>
  source
    .replace(/\{' '\}/g, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&apos;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
const sectionWords = (heading: string) =>
  words(page.match(new RegExp(`>${heading}</h2>([\\s\\S]*?)</section>`))?.[1] ?? "");

test("the lost-package promise, word for word: only if told in time, only if the carrier lost it, never when delivered", () => {
  assert.equal(
    sectionWords("Lost Packages"),
    "If your package hasn't arrived by the end of the delivery time on our Shipping page, email info@a-ok.ai within the next ten days. " +
      "If you do, and the carrier has lost it, we'll send the lost items again at no cost to you, " +
      "or refund any we can't send again. This doesn't cover a package that tracking shows as delivered."
  );
  assert.match(page, /<a href="\/shipping" className="text-blue-600 hover:underline">Shipping page<\/a>/);
});

test("an order that will arrive late can be cancelled until it ships, said where cancellations are refused", () => {
  assert.ok(
    sectionWords("Cancellations").includes(
      "But if your order won't reach you within the delivery time on our Shipping page, and it hasn't shipped yet, " +
        "you can cancel it for a full refund: email info@a-ok.ai."
    )
  );
  // With refunds for late and lost orders too, damage is no longer "the one exception".
  assert.doesNotMatch(words(page), /the one exception/i);
});

test("the pages and email a waiting buyer reads point to the Return Policy for a lost order", () => {
  assert.match(read("app/shipping/page.tsx"), />Returns, damaged and lost items<\/h2>/);
  assert.match(words(read("app/checkout/success/page.tsx")), /If your order is late or lost, or arrives damaged or wrong, see the/);
  assert.equal(read("app/lib/printful-shipments.ts").match(/Damaged, wrong or lost item: /g)?.length, 2, "the email's text and HTML");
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
    // As calendar days, at most: with three public holidays (Canada's Christmas and New Year), and every weekend crossed.
    const weekdays = businessDays + 3;
    const calendarDays = weekdays + Math.ceil(weekdays / 5) * 2;
    const left = PRINTFUL_CLAIM_DAYS - calendarDays - PROMISED_DAYS;
    assert.ok(left >= 5, `${name}: ${left} days left to report it to Printful`);
  }
});
