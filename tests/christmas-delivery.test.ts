import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { getAgentProducts, getAllProducts } from "@/app/lib/catalog";
import { isPickable } from "@/app/lib/goes-with";
import { isClothing } from "@/app/lib/sizes";
import { MONTHLY_DEAL_HANDLE } from "@/app/lib/monthly-deal";
import { US_ONLY } from "@/app/lib/us-only";
import { thankYouDeliverySteps } from "@/app/lib/delivery-time";
import {
  CHRISTMAS_GIFT_CARD_DETAIL,
  CHRISTMAS_GIFT_CARD_LINE,
  CHRISTMAS_RULES,
  NO_DELIVERY_TIME,
  PLACING_BUSINESS_DAYS,
  SLOWEST_BUSINESS_DAYS,
  addBusinessDays,
  christmasGiftCardLine,
  christmasLateFrom,
  christmasLateOrderNote,
  christmasOrderBy,
  christmasOrderByLine,
  christmasRule,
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

const LATE = "Ordered now, this may not arrive by Christmas.";
const AFTER = "Ordered now, this will arrive after Christmas.";

test("2026 as it stands: the date shows through 7 December, then plainly that it may not arrive", () => {
  assert.equal(
    christmasOrderByLine([TEE], new Date("2026-12-01T15:00:00Z")),
    "Order by 7 December for delivery by Christmas in the US."
  );
  assert.equal(
    christmasOrderByLine([TEE], new Date("2026-12-08T04:59:59Z")),
    "Order by 7 December for delivery by Christmas in the US."
  );
  assert.equal(christmasOrderByLine([TEE], new Date("2026-12-08T05:00:00Z")), LATE);
  assert.equal(christmasOrderByLine([TEE], new Date("2026-12-20T12:00:00Z")), AFTER);
  assert.equal(christmasOrderByLine([TEE], new Date("2026-12-26T12:00:00Z")), null);
  // No rule for a year nobody has read Printful's dates for: no date before the worst case.
  assert.equal(christmasOrderByLine([TEE], new Date("2027-12-01T12:00:00Z")), null);
});

test("says nothing for items with no delivery time on record", () => {
  const early = new Date("2026-12-01T15:00:00Z");
  assert.equal(christmasOrderByLine([], early), null);
  assert.equal(christmasOrderByLine([{ handle: MONTHLY_DEAL_HANDLE, color: "Black" }], early), null);
  assert.equal(christmasOrderByLine([{ handle: "a-ok-machine-payable-sticker" }], early), null);
  assert.equal(christmasOrderByLine([TEE, { handle: MONTHLY_DEAL_HANDLE, color: "Black" }], early), null);
  assert.equal(christmasOrderByLine([TEE, { color: "Black" }], early), null); // cart line not yet matched to a product
});

test("the 2034 Prophecy hoodie and the Keystrokes tee get the same date as any tee, now their blanks are known", () => {
  // Until #261 named their blanks (Gildan 18500, Bella + Canvas 3001) they had no Printful time, so no date.
  const early = new Date("2026-12-01T15:00:00Z");
  const dated = christmasOrderByLine([TEE], early);
  assert.equal(dated, "Order by 7 December for delivery by Christmas in the US.");
  for (const line of [
    { handle: "1984-ape", color: "Red" },
    { handle: "a-ok-the-typewriter", color: "Black" },
    { handle: "a-ok-the-typewriter", color: "Brown" },
  ]) {
    assert.equal(NO_DELIVERY_TIME.has(line.handle), false, line.handle);
    assert.equal(christmasOrderByLine([line], early), dated, `${line.handle} ${line.color}`);
    assert.equal(christmasOrderByLine([TEE, line], early), dated, `${line.handle} ${line.color} with a tee`);
  }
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
  // After the US date: Canada's date, and the US named as one that may not make it.
  assert.equal(
    christmasOrderByLine([TEE], new Date("2026-12-08T15:00:00Z"), { rules: BOTH }),
    "Order by 9 December for delivery by Christmas in Canada. Ordered now, this may not arrive by Christmas in the US."
  );
  // On a page that ships to the US only, the US is all there is to say.
  assert.equal(christmasOrderByLine([TEE], new Date("2026-12-08T15:00:00Z"), { rules: BOTH, countries: ["US"] }), LATE);
  // After both dates: no country named.
  assert.equal(christmasOrderByLine([TEE], new Date("2026-12-10T05:00:00Z"), { rules: BOTH }), LATE);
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

test("edge days, in US Eastern: the day after the date, 25 December itself, and after it", () => {
  const at = (iso: string) => christmasOrderByLine([TEE], new Date(iso));
  // The last safe day ends at midnight Eastern (05:00 UTC in December).
  assert.equal(at("2026-12-08T04:59:59Z"), "Order by 7 December for delivery by Christmas in the US.");
  assert.equal(at("2026-12-08T05:00:00Z"), LATE);
  // Late on 7 December in California is already 8 December in the shop's zone: the plainer line.
  assert.equal(at("2026-12-08T07:30:00Z"), LATE);
  // Through 25 December, Eastern, and gone at midnight.
  assert.equal(at("2026-12-25T12:00:00Z"), AFTER);
  assert.equal(at("2026-12-26T04:59:59Z"), AFTER);
  assert.equal(at("2026-12-26T05:00:00Z"), null);
  assert.equal(at("2026-12-31T23:00:00Z"), null);
  assert.equal(at("2027-01-02T12:00:00Z"), null);
});

test("never silent between a country's date and Christmas: every December day of 2026", () => {
  for (let date = 1; date <= 31; date += 1) {
    const day = `2026-12-${String(date).padStart(2, "0")}`;
    const noon = new Date(`${day}T17:00:00Z`); // noon Eastern
    const expected =
      day <= "2026-12-07"
        ? "Order by 7 December for delivery by Christmas in the US."
        : day <= "2026-12-16"
          ? LATE
          : day <= "2026-12-25"
            ? AFTER
            : null;
    assert.equal(christmasOrderByLine([TEE], noon), expected, day);
  }
});

test("a country with no date on record: late from the day after the earliest known date, or its own worst case", () => {
  const rule = CHRISTMAS_RULES[2026];
  assert.equal(christmasLateFrom("US", rule), "2026-12-08"); // the day after its own 7 December
  // Canada: its worst case is 9 December (2 + 9 business days back from the 24th), the US date is
  // the 7th; the earlier wins.
  assert.equal(christmasLateFrom("CA", rule), "2026-12-08");
  // With no deadline for anyone, each country's own worst case.
  const none: ChristmasRule = { deliverBy: "2026-12-24", printfulDeadline: {} };
  assert.equal(christmasLateFrom("US", none), "2026-12-09");
  assert.equal(christmasLateFrom("CA", none), "2026-12-10");
  // A Canada-only view in 2026 (Canada's date unknown) still says it plainly.
  assert.equal(christmasOrderByLine([TEE], new Date("2026-12-07T17:00:00Z"), { countries: ["CA"] }), null);
  assert.equal(christmasOrderByLine([TEE], new Date("2026-12-08T17:00:00Z"), { countries: ["CA"] }), LATE);
});

test("a year with no rule: no date, and the plain line once the worst case has passed", () => {
  assert.deepEqual(christmasRule(2027), { deliverBy: "2027-12-24", printfulDeadline: {} });
  assert.equal(christmasRule(2026), CHRISTMAS_RULES[2026]);
  // 24 December 2027 is a Friday: 12 business days back is Wednesday 8 December.
  assert.equal(christmasOrderByLine([TEE], new Date("2027-12-08T17:00:00Z")), null);
  // The US worst case ends on the 8th; Canada's (11 days) on the 9th, so Canada is named alone on the 9th.
  assert.equal(
    christmasOrderByLine([TEE], new Date("2027-12-09T17:00:00Z")),
    "Ordered now, this may not arrive by Christmas in the US."
  );
  assert.equal(christmasOrderByLine([TEE], new Date("2027-12-10T17:00:00Z")), LATE);
  assert.equal(christmasOrderByLine([TEE], new Date("2027-12-26T17:00:00Z")), null);
});

test("items with no delivery time get no date, but do get the plain line", () => {
  const unknown = [{ handle: MONTHLY_DEAL_HANDLE, color: "Black" }];
  assert.equal(christmasOrderByLine(unknown, new Date("2026-12-01T17:00:00Z")), null);
  assert.equal(christmasOrderByLine(unknown, new Date("2026-12-08T17:00:00Z")), LATE);
  assert.equal(christmasOrderByLine([{ handle: MONTHLY_DEAL_HANDLE, color: "Black" }], new Date("2026-12-15T17:00:00Z")), LATE);
  assert.equal(christmasOrderByLine([TEE, { color: "Black" }], new Date("2026-12-15T17:00:00Z")), LATE);
  // That hoodie ships to the US only, so a cart with it has only the US to speak of: no country named.
  assert.equal(christmasOrderByLine([TEE, ...unknown], new Date("2026-12-08T17:00:00Z"), { rules: BOTH }), LATE);
  // The sticker ships to Canada too. With Canada's date still open, the cart gives no date (the
  // sticker has no time on record) and names the US alone.
  assert.equal(
    christmasOrderByLine([TEE, { handle: "a-ok-machine-payable-sticker" }], new Date("2026-12-08T17:00:00Z"), { rules: BOTH }),
    "Ordered now, this may not arrive by Christmas in the US."
  );
  assert.equal(christmasOrderByLine(unknown, new Date("2026-12-26T17:00:00Z")), null);
});

test("once even Printful's fastest time ends after 24 December, it says so, through the 25th", () => {
  const on = (day: string, options = {}) => christmasOrderByLine([TEE], new Date(`${day}T17:00:00Z`), options);
  // 16 December plus Canada's 6 business days is the 24th; the US needs 7, but the line speaks for both.
  assert.equal(on("2026-12-16"), LATE);
  assert.equal(on("2026-12-16", { countries: ["US"] }), AFTER);
  for (const day of ["2026-12-17", "2026-12-22", "2026-12-25"]) assert.equal(on(day), AFTER, day);
  assert.equal(on("2026-12-26"), null);
  // Express takes 3 at its fastest: 21 December could still make the 24th, 22 December can't.
  assert.equal(on("2026-12-21", { express: true }), "Even with express, ordered now this may not arrive by Christmas.");
  assert.equal(on("2026-12-22", { express: true }), "Even with express, ordered now this will arrive after Christmas.");
  // A line with no time on record can't be that sure.
  assert.equal(christmasOrderByLine([TEE, { color: "Black" }], new Date("2026-12-22T17:00:00Z")), LATE);
  // The gift pages' note says the same as the line, on the same day.
  assert.match(christmasLateOrderNote([TEE], new Date("2026-12-10T17:00:00Z"))!, /^Your gift may arrive after Christmas\./);
  assert.match(christmasLateOrderNote([TEE], new Date("2026-12-22T17:00:00Z"))!, /^Your gift will arrive after Christmas\./);
});

test("the plain line: no date, no promise, no urgency", () => {
  for (const line of [
    christmasOrderByLine([TEE], new Date("2026-12-15T17:00:00Z"))!,
    christmasOrderByLine([TEE], new Date("2026-12-08T17:00:00Z"), { rules: BOTH })!,
  ]) {
    const late = line.slice(line.indexOf("Ordered now"));
    assert.match(late, /may not arrive by Christmas/);
    assert.doesNotMatch(late, /\d|!|hurry|last chance|only|left|soon|quick|don't miss|guarantee|will arrive/i);
  }
});

test("the figures match the shop's own records", () => {
  // The thank-you page's promise for placing an order by hand (built in app/lib/delivery-time.ts).
  const thanks = thankYouDeliverySteps().join(" ");
  assert.match(thanks, /within 1-2 business days/);
  assert.equal(PLACING_BUSINESS_DAYS, 2);
  // Printful's slowest times as the shop states them: "7-10 business days in the US and 6-9 in Canada".
  assert.match(thanks, /7-10 business days in the US and 6-9 in Canada/);
  assert.deepEqual(SLOWEST_BUSINESS_DAYS, { US: 10, CA: 9 });
  // Every colour closed to Canada is closed because it is slower than Canada's figure here.
  for (const [handle, rule] of Object.entries(US_ONLY)) {
    // Judged by Printful's slow end, as the figures above are: the cap's 9-11 starts at Canada's 9.
    const canada = /(\d+)-(\d+) business days to Canada/.exec(rule.why);
    if (canada) assert.ok(Number(canada[2]) > SLOWEST_BUSINESS_DAYS.CA, handle);
    // A color whose Canada time is unread is closed to Canada, so it is only ever promised the US time.
    else if (/Canada time not read/.test(rule.why) && rule.colors !== "all") continue;
    else assert.ok(NO_DELIVERY_TIME.has(handle), `${handle} has no Canada time and no date should be given`);
  }
});

// Non-garments whose Printful time was read: the embroidered cap and beanie, 6-9 business days to the US
// (Printful's Shipping tabs, 9 December 2026), inside SLOWEST_BUSINESS_DAYS.US. Both ship to the US only.
const TIMED_NON_GARMENTS: ReadonlySet<string> = new Set(["a-ok-cap", "a-ok-beanie"]);

test("every product on sale has a delivery time on record, or is listed as having none", () => {
  // Agent-only products (the sticker) included: getAgentProducts is everything not archived.
  const handles = new Set(getAgentProducts().map((product) => product.handle));
  for (const handle of Array.from(NO_DELIVERY_TIME)) {
    assert.ok(handle === MONTHLY_DEAL_HANDLE || handles.has(handle), `${handle} is not a product`);
  }
  for (const product of getAgentProducts()) {
    if (!product.availableForSale) continue;
    if (!isClothing(product.productType, product.tags) && !TIMED_NON_GARMENTS.has(product.handle)) {
      assert.ok(NO_DELIVERY_TIME.has(product.handle), `${product.handle} is not a garment: no Printful time on record`);
    }
  }
  // The garments on sale are the ones whose times were read, bar those listed.
  const unread = getAllProducts().filter(
    (product) => isPickable(product) && /blank unknown/.test(US_ONLY[product.handle]?.why ?? "")
  );
  for (const product of unread) assert.ok(NO_DELIVERY_TIME.has(product.handle), product.handle);
});

// The printable gift card, offered with the late line (app/gift/[ref]/page.tsx).

test("the gift card sentence shows on exactly the days the late line does, every December day of 2026", () => {
  for (let date = 1; date <= 31; date += 1) {
    const day = `2026-12-${String(date).padStart(2, "0")}`;
    const noon = new Date(`${day}T17:00:00Z`); // noon Eastern
    const expected = day >= "2026-12-08" && day <= "2026-12-25" ? CHRISTMAS_GIFT_CARD_LINE : null;
    assert.equal(christmasGiftCardLine([TEE], noon), expected, day);
    if (expected) assert.match(christmasOrderByLine([TEE], noon)!, /may not arrive by Christmas|will arrive after Christmas/, day);
  }
});

test("the gift card sentence switches at midnight Eastern, with the late line", () => {
  const at = (iso: string) => christmasGiftCardLine([TEE], new Date(iso));
  assert.equal(at("2026-12-08T04:59:59Z"), null); // still 7 December in the shop's zone
  assert.equal(at("2026-12-08T05:00:00Z"), CHRISTMAS_GIFT_CARD_LINE);
  assert.equal(at("2026-12-26T04:59:59Z"), CHRISTMAS_GIFT_CARD_LINE);
  assert.equal(at("2026-12-26T05:00:00Z"), null);
  assert.equal(at("2027-12-01T12:00:00Z"), null); // a year with no rule, before its worst case
});

test("the gift card sentence follows the late line, not the order-by line", () => {
  // Before any date: only "order by", so no card sentence.
  assert.equal(christmasGiftCardLine([TEE], new Date("2026-12-01T15:00:00Z"), { rules: BOTH }), null);
  // The US late, Canada still with a date: the card sentence shows.
  assert.equal(christmasGiftCardLine([TEE], new Date("2026-12-08T15:00:00Z"), { rules: BOTH }), CHRISTMAS_GIFT_CARD_LINE);
  // Items with no delivery time on record still get the late line, so the card sentence too.
  assert.equal(christmasGiftCardLine([{ handle: MONTHLY_DEAL_HANDLE }], new Date("2026-12-15T17:00:00Z")), CHRISTMAS_GIFT_CARD_LINE);
  // An empty cart, or a page that ships nowhere the line covers: nothing.
  assert.equal(christmasGiftCardLine([], new Date("2026-12-15T17:00:00Z")), null);
  assert.equal(christmasGiftCardLine([TEE], new Date("2026-12-15T17:00:00Z"), { countries: ["GB"] }), null);
});

test("the late line itself is unchanged by the gift card sentence", () => {
  assert.equal(christmasOrderByLine([TEE], new Date("2026-12-15T17:00:00Z")), LATE);
});

test("the gift card wording: after paying, no arrival promise, nothing pushy", () => {
  const sentence = CHRISTMAS_GIFT_CARD_LINE;
  assert.match(sentence, /^After you pay, /);
  assert.match(sentence, /print a note/);
  assert.equal(sentence.split(". ").length, 1);
  for (const text of [sentence, CHRISTMAS_GIFT_CARD_DETAIL]) {
    assert.doesNotMatch(text, /\d|!|hurry|last chance|only \d|soon|quick|don't miss|guarantee|will arrive|arrives|in time|perfect|free/i);
  }
  // Only what every card shows (app/gift/[ref]/page.tsx): never a price, size or the buyer's details.
  assert.match(CHRISTMAS_GIFT_CARD_DETAIL, /No prices, sizes or buyer details/);
  assert.match(CHRISTMAS_GIFT_CARD_DETAIL, /after paying/);
  const giftPage = readFileSync("app/gift/[ref]/page.tsx", "utf8");
  assert.match(giftPage, /A gift is[\s\S]*on its way\./);
  assert.match(giftPage, /To <span/);
  assert.match(giftPage, /From <span/);
  // Both thank-you pages offer the card, so "after you pay" holds for either checkout.
  for (const page of ["app/checkout/success/page.tsx", "app/monthly-deals/success/page.tsx"]) {
    assert.match(readFileSync(page, "utf8"), /giftCardPath\(sessionId\)/, page);
  }
});
