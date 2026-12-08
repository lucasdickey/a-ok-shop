import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { getAgentProducts, getAllProducts } from "@/app/lib/catalog";
import { isPickable } from "@/app/lib/goes-with";
import { isClothing } from "@/app/lib/sizes";
import { MONTHLY_DEAL_HANDLE } from "@/app/lib/monthly-deal";
import { US_ONLY } from "@/app/lib/us-only";
import {
  CHRISTMAS_RULES,
  NO_DELIVERY_TIME,
  PLACING_BUSINESS_DAYS,
  SLOWEST_BUSINESS_DAYS,
  addBusinessDays,
  christmasOrderBy,
  christmasOrderByLine,
  latestStart,
  shopToday,
  type ChristmasRule,
} from "@/app/lib/christmas-delivery";

// A tee open to Canada in every colour, and one with a US-only colour (app/lib/us-only.ts).
const TEE = { handle: "a-ok-local-minimum-tee", color: "Black" };
const ALL_ANGLES = "a-ok-all-angles-tee";

test("business days skip weekends and don't count the start day", () => {
  assert.equal(addBusinessDays("2026-12-04", 1), "2026-12-07"); // Friday + 1 = Monday
  assert.equal(addBusinessDays("2026-12-05", 1), "2026-12-07"); // Saturday + 1 = Monday
  assert.equal(addBusinessDays("2026-12-06", 1), "2026-12-07"); // Sunday + 1 = Monday
  assert.equal(addBusinessDays("2026-12-08", 0), "2026-12-08");
  assert.equal(addBusinessDays("2026-12-08", 12), "2026-12-24"); // Tuesday + 12 = Thursday 24th
  assert.equal(addBusinessDays("2026-12-09", 12), "2026-12-25");
  assert.equal(addBusinessDays("2026-12-07", 2), "2026-12-09");
  assert.equal(addBusinessDays("2026-12-31", 1), "2027-01-01"); // over a year end
});

test("the latest day to start is the last one that still ends in time", () => {
  assert.equal(latestStart("2026-12-24", 12), "2026-12-08");
  assert.equal(latestStart("2026-12-24", 11), "2026-12-09");
  assert.equal(latestStart("2026-12-24", 10), "2026-12-10");
  assert.equal(latestStart("2026-12-09", 2), "2026-12-07");
  // A Sunday order waits for Monday, so it still makes a Tuesday finish one business day on.
  assert.equal(latestStart("2026-12-08", 1), "2026-12-07");
  assert.equal(latestStart("2026-12-07", 1), "2026-12-06");
});

test("2026: the US date is the earlier of the sum and Printful's own deadline; Canada has none on record", () => {
  const rule = CHRISTMAS_RULES[2026];
  // Sum: 2 days to place + 10 Printful = 12 business days back from Thursday 24 December = Tuesday 8th.
  // Printful's deadline, 9 December, less 2 days to place = Monday 7th. The earlier wins.
  assert.equal(christmasOrderBy("US", rule), "2026-12-07");
  assert.equal(christmasOrderBy("CA", rule), null);
  // Once orders reach Printful the moment they are paid, Printful's own deadline is the date.
  assert.equal(christmasOrderBy("US", rule, 0), "2026-12-09");
  assert.equal(christmasOrderBy("US", undefined), null);
});

test("never promises more than the worst case, whatever the rule", () => {
  for (let offset = 0; offset < 400; offset += 1) {
    const base = new Date(Date.UTC(2026, 0, 1 + offset)).toISOString().slice(0, 10);
    const rule: ChristmasRule = {
      deliverBy: addBusinessDays(base, 20),
      printfulDeadline: { US: addBusinessDays(base, 9 + (offset % 3)), CA: addBusinessDays(base, 11) },
    };
    for (const country of ["US", "CA"] as const) {
      for (const placing of [0, 1, 2]) {
        const day = christmasOrderBy(country, rule, placing)!;
        const worst = placing + SLOWEST_BUSINESS_DAYS[country];
        assert.ok(addBusinessDays(day, worst) <= rule.deliverBy, `${country} ${day} arrives late`);
        assert.ok(addBusinessDays(day, placing) <= rule.printfulDeadline[country]!, `${country} ${day} misses Printful`);
        // And it is the latest such day: the next one fails one of the two.
        const nextDay = new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8) + 1))
          .toISOString()
          .slice(0, 10);
        assert.ok(
          addBusinessDays(nextDay, worst) > rule.deliverBy ||
            addBusinessDays(nextDay, placing) > rule.printfulDeadline[country]!,
          `${country} ${nextDay} would also have worked`
        );
      }
    }
  }
});

test("the shop's day is US Eastern", () => {
  assert.equal(shopToday(new Date("2026-12-08T04:59:59Z")), "2026-12-07");
  assert.equal(shopToday(new Date("2026-12-08T05:00:00Z")), "2026-12-08");
});

test("2026 as it stands: the line shows through 7 December and is gone at midnight Eastern", () => {
  assert.equal(
    christmasOrderByLine([TEE], new Date("2026-12-01T15:00:00Z")),
    "Order by 7 December for delivery by Christmas in the US."
  );
  assert.equal(
    christmasOrderByLine([TEE], new Date("2026-12-08T04:59:59Z")),
    "Order by 7 December for delivery by Christmas in the US."
  );
  assert.equal(christmasOrderByLine([TEE], new Date("2026-12-08T05:00:00Z")), null);
  assert.equal(christmasOrderByLine([TEE], new Date("2026-12-20T12:00:00Z")), null);
  assert.equal(christmasOrderByLine([TEE], new Date("2026-12-26T12:00:00Z")), null);
  // No rule for a year nobody has read Printful's dates for.
  assert.equal(christmasOrderByLine([TEE], new Date("2027-12-01T12:00:00Z")), null);
});

test("says nothing for items with no delivery time on record", () => {
  const early = new Date("2026-12-01T15:00:00Z");
  assert.equal(christmasOrderByLine([], early), null);
  assert.equal(christmasOrderByLine([{ handle: "a-ok-the-typewriter", color: "Black" }], early), null);
  assert.equal(christmasOrderByLine([{ handle: "a-ok-machine-payable-sticker" }], early), null);
  assert.equal(christmasOrderByLine([TEE, { handle: MONTHLY_DEAL_HANDLE, color: "Black" }], early), null);
  assert.equal(christmasOrderByLine([TEE, { color: "Black" }], early), null); // cart line not yet matched to a product
});

// A made-up rule with a Canada deadline, to check the wording for both countries.
const BOTH: Record<number, ChristmasRule> = {
  2026: { deliverBy: "2026-12-24", printfulDeadline: { US: "2026-12-09", CA: "2026-12-11" } },
};

test("each country gets its own date, only where the item can ship", () => {
  const early = new Date("2026-12-01T15:00:00Z");
  assert.equal(
    christmasOrderByLine([TEE], early, { rules: BOTH }),
    "Order by 7 December for delivery by Christmas in the US, or by 9 December in Canada."
  );
  // A US-only colour, alone or in a cart: the US only.
  const natural = { handle: ALL_ANGLES, color: "Natural" };
  assert.equal(
    christmasOrderByLine([natural], early, { rules: BOTH }),
    "Order by 7 December for delivery by Christmas in the US."
  );
  assert.equal(
    christmasOrderByLine([TEE, natural], early, { rules: BOTH }),
    "Order by 7 December for delivery by Christmas in the US."
  );
  // The page's own limit, as the product page passes it.
  assert.equal(
    christmasOrderByLine([TEE], early, { rules: BOTH, countries: ["US"] }),
    "Order by 7 December for delivery by Christmas in the US."
  );
  // After the US date, Canada alone.
  assert.equal(
    christmasOrderByLine([TEE], new Date("2026-12-08T15:00:00Z"), { rules: BOTH }),
    "Order by 9 December for delivery by Christmas in Canada."
  );
  assert.equal(christmasOrderByLine([TEE], new Date("2026-12-10T05:00:00Z"), { rules: BOTH }), null);
  // The same day for both: one date. (Printful's 9 December in both, with no wait to place.)
  const sameDay = { 2026: { deliverBy: "2026-12-24", printfulDeadline: { US: "2026-12-09", CA: "2026-12-09" } } };
  assert.equal(
    christmasOrderByLine([TEE], early, { rules: sameDay, placingDays: 0 }),
    "Order by 9 December for delivery by Christmas in the US and Canada."
  );
});

test("one calm sentence: no urgency words", () => {
  const line = christmasOrderByLine([TEE], new Date("2026-12-01T15:00:00Z"), { rules: BOTH })!;
  assert.doesNotMatch(line, /!|hurry|last chance|only \d|left|now|soon|quick|don't miss/i);
  assert.equal(line.split(". ").length, 1);
});

test("the figures match the shop's own records", () => {
  // The thank-you page's promise for placing an order by hand.
  const thanks = readFileSync("app/checkout/success/page.tsx", "utf8");
  assert.match(thanks, /within 1-2 business days/);
  assert.equal(PLACING_BUSINESS_DAYS, 2);
  // Printful's slowest times as the shop states them: "7-10 business days in the US and 6-9 in Canada".
  assert.match(thanks, /7-10 business days in the US and 6-9 in Canada/);
  assert.deepEqual(SLOWEST_BUSINESS_DAYS, { US: 10, CA: 9 });
  // Every colour closed to Canada is closed because it is slower than Canada's figure here.
  for (const [handle, rule] of Object.entries(US_ONLY)) {
    const canada = /(\d+)-(\d+) business days to Canada/.exec(rule.why);
    if (canada) assert.ok(Number(canada[1]) > SLOWEST_BUSINESS_DAYS.CA, handle);
    else assert.ok(NO_DELIVERY_TIME.has(handle), `${handle} has no Canada time and no date should be given`);
  }
});

test("every product on sale has a delivery time on record, or is listed as having none", () => {
  // Agent-only products (the sticker) included: getAgentProducts is everything not archived.
  const handles = new Set(getAgentProducts().map((product) => product.handle));
  for (const handle of Array.from(NO_DELIVERY_TIME)) {
    assert.ok(handle === MONTHLY_DEAL_HANDLE || handles.has(handle), `${handle} is not a product`);
  }
  for (const product of getAgentProducts()) {
    if (!product.availableForSale) continue;
    if (!isClothing(product.productType, product.tags)) {
      assert.ok(NO_DELIVERY_TIME.has(product.handle), `${product.handle} is not a garment: no Printful time on record`);
    }
  }
  // The garments on sale are the ones whose times were read, bar those listed.
  const unread = getAllProducts().filter(
    (product) => isPickable(product) && /blank unknown/.test(US_ONLY[product.handle]?.why ?? "")
  );
  for (const product of unread) assert.ok(NO_DELIVERY_TIME.has(product.handle), product.handle);
});
