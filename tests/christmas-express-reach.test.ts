import { test } from "node:test";
import assert from "node:assert/strict";
import { getAllProducts } from "@/app/lib/catalog";
import { expressFor } from "@/app/lib/delivery-time";
import {
  CHRISTMAS_RULES,
  NO_DELIVERY_TIME,
  PLACING_BUSINESS_DAYS,
  christmasExpressReachBy,
  christmasExpressReachLine,
  christmasOrderBy,
  christmasOrderByLine,
  type ChristmasRule,
} from "@/app/lib/christmas-delivery";

// A tee and a hoodie that go express, both open to the US.
const TEE = { handle: "a-ok-local-minimum-tee", color: "Black" };
const HOODIE = { handle: "a-ok-escape-key-hoodie", color: "Black" };
const RULE_2026 = CHRISTMAS_RULES[2026];
const SENTENCE =
  "With express, an order placed by 13 December reaches our print partner by its last express day for Christmas, though arrival by Christmas isn't certain.";

const reach = (lines: readonly { handle?: string | null; color?: string | null }[], iso: string, countries?: string[]) =>
  christmasExpressReachLine(lines, new Date(iso), { expressOffered: expressFor(lines.map((line) => line.handle)), countries });

test("2026: express's promised date has passed, and Printful's express deadline less the wait is Sunday 13 December", () => {
  assert.equal(PLACING_BUSINESS_DAYS, 2);
  assert.equal(RULE_2026.printfulExpressDeadline?.US, "2026-12-15");
  // The worst case (2 days to place, then Printful's slowest 8) back from 24 December: Thursday 10 December.
  assert.equal(christmasOrderBy("US", RULE_2026, PLACING_BUSINESS_DAYS, true), "2026-12-10");
  // Sunday 13 → placed by Tuesday 15 at the latest (Monday, Tuesday); Monday 14 would be Wednesday 16.
  assert.equal(christmasExpressReachBy("US", RULE_2026), "2026-12-13");
  assert.equal(christmasExpressReachBy("CA", RULE_2026), null);
});

test("the line shows for express items from the day after express's date through Sunday 13 December, Eastern", () => {
  for (const iso of [
    "2026-12-11T05:00:00Z", // midnight Eastern, Friday 11
    "2026-12-11T09:00:00Z",
    "2026-12-12T18:00:00Z",
    "2026-12-13T12:00:00Z", // the last day
    "2026-12-14T04:59:59Z", // 23:59:59 Eastern on Sunday 13
  ]) {
    assert.equal(reach([TEE], iso), SENTENCE, iso);
    assert.equal(reach([HOODIE], iso), SENTENCE, iso);
    assert.equal(reach([TEE, HOODIE], iso), SENTENCE, iso);
  }
});

test("the line is gone from midnight Eastern between 13 and 14 December, the same instant for everyone", () => {
  for (const iso of ["2026-12-14T05:00:00Z", "2026-12-14T12:00:00Z", "2026-12-15T12:00:00Z", "2026-12-24T12:00:00Z", "2026-12-26T12:00:00Z"]) {
    assert.equal(reach([TEE], iso), null, iso);
  }
});

test("before express's own date the line stays off: the dated express line speaks then", () => {
  // Wednesday 9 and Thursday 10 December: christmasOrderBy still gives 10 December for express.
  for (const iso of ["2026-12-09T15:00:00Z", "2026-12-10T15:00:00Z", "2026-12-11T04:59:59Z"]) {
    assert.equal(reach([TEE], iso), null, iso);
  }
  assert.match(christmasOrderByLine([TEE], new Date("2026-12-10T15:00:00Z"), { express: true }) ?? "", /order by 10 December/);
});

test("the line is off where express isn't offered: the cap, the Operator Turnaround hoodie, the older designs", () => {
  const now = "2026-12-12T15:00:00Z";
  for (const handle of ["a-ok-cap", "a-ok-operator-turnaround-hoodie", ...Array.from(NO_DELIVERY_TIME)]) {
    assert.equal(expressFor([handle]), false, handle);
    assert.equal(reach([{ handle, color: null }], now), null, handle);
    // A cart with one of them can't go express, so nothing is said for the whole cart.
    assert.equal(reach([TEE, { handle, color: null }], now), null, handle);
  }
  // A line with no delivery time on record stays off even if a caller says express is offered.
  for (const handle of Array.from(NO_DELIVERY_TIME)) {
    assert.equal(christmasExpressReachLine([{ handle }], new Date(now), { expressOffered: true }), null, handle);
  }
  assert.equal(christmasExpressReachLine([{ handle: null }], new Date(now), { expressOffered: true }), null);
  // And off whenever the caller doesn't offer express, for example the cart with a European destination.
  assert.equal(christmasExpressReachLine([TEE], new Date(now), { expressOffered: false }), null);
  assert.equal(christmasExpressReachLine([], new Date(now), { expressOffered: true }), null);
});

test("every product on sale gets the line exactly when it offers express", () => {
  const now = new Date("2026-12-12T15:00:00Z");
  let shown = 0;
  for (const product of getAllProducts()) {
    const line = { handle: product.handle, color: null };
    const got = christmasExpressReachLine([line], now, { expressOffered: expressFor([product.handle]) });
    if (!expressFor([product.handle])) assert.equal(got, null, product.handle);
    else {
      assert.equal(got, SENTENCE, product.handle);
      shown += 1;
    }
  }
  assert.ok(shown > 0);
});

test("express goes to the US only: a page limited to Canada gets no line", () => {
  assert.equal(reach([TEE], "2026-12-12T15:00:00Z", ["CA"]), null);
  assert.equal(reach([TEE], "2026-12-12T15:00:00Z", ["US"]), SENTENCE);
});

test("it promises nothing, and the existing Christmas lines are unchanged beside it", () => {
  assert.match(SENTENCE, /isn't certain/);
  assert.doesNotMatch(SENTENCE, /!|hurry|only \d|left/i);
  const now = new Date("2026-12-12T15:00:00Z");
  assert.equal(christmasOrderByLine([TEE], now, { express: true }), "Even with express, ordered now this may not arrive by Christmas.");
  assert.equal(christmasOrderByLine([TEE], now), "Ordered now, this may not arrive by Christmas.");
});

test("a year with no express deadline on record, or one whose dated express line still runs, gets no line", () => {
  assert.equal(reach([TEE], "2027-12-12T15:00:00Z"), null);
  const generous: Record<number, ChristmasRule> = {
    2026: { deliverBy: "2026-12-24", printfulDeadline: { US: "2026-12-09" }, printfulExpressDeadline: { US: "2026-12-15" } },
  };
  // With no wait to place, express's own date is 14 December (14 + 8 business days = 24), so through the
  // 14th that line speaks; Printful's deadline less no wait is the 15th, so this line shows on the 15th alone.
  const opts = { expressOffered: true, rules: generous, placingDays: 0 };
  assert.equal(christmasOrderBy("US", generous[2026], 0, true), "2026-12-14");
  assert.equal(christmasExpressReachLine([TEE], new Date("2026-12-14T15:00:00Z"), opts), null);
  assert.match(christmasExpressReachLine([TEE], new Date("2026-12-15T15:00:00Z"), opts) ?? "", /placed by 15 December/);
  assert.equal(christmasExpressReachLine([TEE], new Date("2026-12-16T15:00:00Z"), opts), null);
});
