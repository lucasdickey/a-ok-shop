import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { addWorkingDays } from "../app/lib/business-days";
import { getProductByHandle } from "../app/lib/catalog";
import { SLOWEST_BUSINESS_DAYS, shopToday } from "../app/lib/christmas-delivery";
import { ownerAlertEmail, printfulGaveUpEmail, printfulRecoveredEmail, type Order, type OwnerEmail } from "../app/lib/paid-orders";
import { PAYMENT_UNREAD_REASON, type FulfilmentResult } from "../app/lib/printful";
import { daysOf } from "../app/lib/waiting-orders";
import { giveNewPrintFile } from "./support/new-print-file";

/*
 * The last safe day in the owner's first email about an order: named near the top where the owner has something
 * to do by then, and nowhere else. tests/waiting-orders.test.ts shows that the webhook passes it on, and that the
 * daily reminder names the same day.
 */

const tee = getProductByHandle("a-ok-key-rotation-tee")!.variants.edges.find(({ node }) => node.title === "Red / M")!.node;
const cap = getProductByHandle("a-ok-cap")!.variants.edges[0].node;

/** Paid on Thursday 31 December 2026 at 3 pm in New York, before a holiday and a weekend. */
const PAID = "2026-12-31T20:00:00Z";
const DAY = "Last day to confirm it: Tuesday, January 5. Then it should still arrive by Wednesday, January 20, in the time the buyer was given.";

function order({ country = "US", paid = PAID, ...more }: Partial<Order> & { country?: string; paid?: string } = {}): Order {
  return {
    sessionId: "cs_live_last_day",
    paymentIntentId: "pi_last_day",
    source: "a-ok-shop-catalog",
    createdAt: new Date(paid),
    customerName: "Ada Buyer",
    customerEmail: "ada@example.com",
    customerPhone: "",
    shippingName: "Ada Buyer",
    shippingAddress: { line1: "1 Main St", line2: null, city: "Portland", state: "OR", postal_code: "97201", country },
    items: [{ name: "A-OK Key Rotation Tee - Red / M", quantity: 1, size: "M", color: "Red", variantId: tee.id, sku: tee.sku ?? "", amountTotal: 3000 }],
    amountSubtotal: 3000,
    amountShipping: 999,
    amountTax: 0,
    amountTotal: 3999,
    livemode: true,
    ...more,
  };
}

const refused = { kind: "refused", status: 404 } as const;
const works = { kind: "works", ends: "never" } as const;
const noAnswer = { kind: "no-answer", why: "timed-out" } as const;
const sent = (more: object = {}) => ({ status: "sent", externalId: "pi_last_day", printfulId: 123, printfulStatus: "draft", alreadyThere: false, ...more }) as FulfilmentResult;
const held = (problem: object, printful: unknown) => ({ status: "held", problem, externalId: "pi_last_day", printful }) as FulfilmentResult;
const failed = (retry: boolean, reason = "Printful POST /orders: 503"): FulfilmentResult => ({ status: "failed", externalId: "pi_last_day", reason, retry });
const there = (status: string) => ({ id: 123, external_id: "pi_last_day", status });
const off: FulfilmentResult = { status: "off", reason: "PRINTFUL_API_TOKEN isn't set" };
const byHand: FulfilmentResult = { status: "by-hand", reasons: ["no Printful product on record"] };
const partRefunded = { kind: "part-refunded", refundedCents: 500, paidCents: 3999 };

/** The email of an order that has just been paid. */
function firstEmail(result: FulfilmentResult, about: Order = order(), key: Parameters<typeof ownerAlertEmail>[4] = works): OwnerEmail {
  const now = new Date(about.createdAt.getTime() + 60_000);
  return ownerAlertEmail(about, result, new Date(now.getTime() + 6 * 3_600_000), now, key, daysOf(about, shopToday(now)));
}

const LAST_DAY = /last day to[^\n<]*/gi;
/** The email's lines on the last day, the same in both versions. */
function lastDays({ text, html }: OwnerEmail): string[] {
  const found = text.match(LAST_DAY) ?? [];
  assert.deepEqual(html.replaceAll("&#39;", "'").match(LAST_DAY) ?? [], found);
  return found;
}

// The shop's print files come through its key, as live, so a refused key leaves an order without them.
process.env.PRINT_FILES_GITHUB_TOKEN = "ghp_madeUpPrintFilesToken123";

describe("the first email names the last day", () => {
  it("right under its heading, whether the print-files key is refused, works or gives no answer", () => {
    for (const key of [refused, works, noAnswer]) {
      const email = firstEmail(sent(), order(), key);
      const lines = email.text.split("\n");
      assert.match(lines[0], /^New paid order — /);
      assert.equal(lines[1], DAY, key.kind);
      assert.equal(lines[2], "PRINTFUL");
      assert.match(email.html, /<\/h1>\s*<p><strong>Last day to confirm it: Tuesday, January 5\. [^<]*<\/strong><\/p>\s*<h2/);
      assert.deepEqual(lastDays(email), [DAY], "said once");
    }
  });

  it("on a gift too, and for an order of several items", () => {
    const [item] = order().items;
    assert.deepEqual(lastDays(firstEmail(sent(), order({ giftMessage: "Happy birthday!", items: [item, item] }), refused)), [DAY]);
  });

  it("with what there is to do: confirm, fix, sort out or place it", () => {
    for (const [result, act] of [
      [sent({ printfulStatus: "failed" }), "fix it"],
      [sent({ printfulStatus: "onhold" }), "sort it out"],
      [sent({ check: { kind: "owner", reasons: [] } }), "confirm it"],
      [off, "place it"],
      [byHand, "place it"],
      [failed(false), "place it"],
    ] as const) {
      assert.deepEqual(lastDays(firstEmail(result)), [DAY.replace("confirm it", act)], JSON.stringify(result));
    }
    // Confirmed, but Printful can't fetch its files and puts it back: the email asks to confirm it again.
    assert.deepEqual(lastDays(firstEmail(sent({ printfulStatus: "pending", alreadyThere: true }), order(), refused)), [DAY]);
  });

  it("where something has to be settled first, says so in the same breath", () => {
    for (const [result, act] of [
      [sent({ check: { kind: "owner", reasons: ["the address differs from the buyer's (street)"] } }), "confirm it"],
      [sent({ check: { kind: "owner", reasons: [] }, paymentUnread: true }), "confirm it"],
      [held(partRefunded, there("draft")), "confirm it"],
      [held(partRefunded, "none"), "place it"],
      [failed(false, PAYMENT_UNREAD_REASON), "place it"],
    ] as const) {
      assert.deepEqual(lastDays(firstEmail(result)), [DAY.replace("confirm it", `settle what's below and ${act}`)], JSON.stringify(result));
    }
  });

  it("not where confirming would be wrong, can't be done yet, or isn't needed", (t) => {
    for (const key of [refused, works]) {
      for (const result of [
        failed(true), // the shop tries again itself
        sent({ check: { kind: "later", why: "Printful is still processing its pictures" } }), // it looks again itself
        ...["none", "unknown", there("draft"), there("canceled")].flatMap((printful) => [held({ kind: "disputed" }, printful), held({ kind: "refunded" }, printful)]),
        ...["inprocess", "partial", "fulfilled", "canceled"].map((printfulStatus) => sent({ printfulStatus })),
        sent({ printfulStatus: "pending", check: { kind: "confirmed", costCents: 1787, paidCents: 3600 } }),
        { status: "nothing-to-ship" } as FulfilmentResult,
      ]) {
        assert.deepEqual(lastDays(firstEmail(result, order(), key)), [], `${key.kind}, ${JSON.stringify(result)}`);
      }
    }
    assert.deepEqual(lastDays(firstEmail(sent({ printfulStatus: "pending" }))), []);

    // A print whose size isn't worked out: "don't confirm it yet".
    t.after(giveNewPrintFile("a-ok-cap"));
    const unsized = order({ items: [{ name: "A-OK Cap - Ivory", quantity: 1, size: "", color: "Ivory", variantId: cap.id, sku: cap.sku ?? "", amountTotal: 3000 }] });
    for (const result of [sent(), sent({ printfulStatus: "failed" }), off, held(partRefunded, there("draft"))]) {
      const email = firstEmail(result, unsized);
      assert.match(email.subject, /don't confirm it yet/);
      assert.deepEqual(lastDays(email), [], JSON.stringify(result));
    }
  });

  it("an express order's stays in the box above everything else, and isn't said twice", () => {
    const email = firstEmail(sent(), order({ express: true, customerPhone: "5035550123" }));
    assert.match(email.text, /^ARRIVE BY Friday, January 15: .* Place it with Printful by Tuesday, January 5,/m);
    assert.deepEqual(lastDays(email), []);
  });

  it("the follow-up emails name it as well, by the same rules", () => {
    const retryUntil = new Date("2027-01-01T02:00:00Z");
    const days = daysOf(order(), "2026-12-31");
    assert.deepEqual(lastDays(printfulRecoveredEmail(order(), sent(), retryUntil, refused, days)), [DAY]);
    for (const result of [failed(true), off, byHand]) {
      assert.deepEqual(lastDays(printfulGaveUpEmail(order(), result, retryUntil, works, days)), [DAY.replace("confirm it", "place it")]);
    }
    assert.deepEqual(lastDays(printfulGaveUpEmail(order(), held(partRefunded, there("draft")), retryUntil, works, days)), [DAY.replace("confirm it", "settle what's below and confirm it")]);
    for (const result of [held({ kind: "disputed" }, there("draft")), { status: "nothing-to-ship" } as FulfilmentResult]) {
      assert.deepEqual(lastDays(printfulGaveUpEmail(order(), result, retryUntil, works, days)), []);
    }
  });

  it("an email sent on that day says today, and one sent after it promises nothing", () => {
    const at = (now: string) => lastDays(ownerAlertEmail(order(), sent(), new Date(now), new Date(now), works, daysOf(order(), shopToday(new Date(now)))));
    assert.match(at("2027-01-05T15:00:00Z")[0], /^Last day to confirm it: today, Tuesday, January 5\. Then it should still arrive/);
    assert.deepEqual(at("2027-01-06T15:00:00Z"), ["last day to confirm it in time was Tuesday, January 5. The buyer was told to expect it by Wednesday, January 20."]);
  });
});

describe("the last safe day", () => {
  it("is the last one from which Printful's slowest time still meets the day the buyer was given", () => {
    // By Printful's newest reading, 10 business days at most to either country. The time the buyer is told may count fewer for Canada.
    for (const country of ["US", "CA"] as const) {
      for (let day = Date.UTC(2026, 11, 1, 17); day < Date.UTC(2028, 0, 31); day += 86_400_000) {
        const { paidDay, actBy, promisedBy } = daysOf(order({ country, paid: new Date(day).toISOString() }), "2026-12-01");
        const about = `${country}, paid ${paidDay}`;
        assert.equal(promisedBy, addWorkingDays(paidDay, 2 + SLOWEST_BUSINESS_DAYS[country]), about);
        assert.equal(addWorkingDays(actBy, 10), promisedBy, about);
        assert.ok(addWorkingDays(addWorkingDays(actBy, 1), 10) > promisedBy, about);
      }
    }
  });

  it("the first email to Canada names it", () => {
    const [line] = lastDays(firstEmail(sent(), order({ country: "CA" }), refused));
    const { actBy } = daysOf(order({ country: "CA" }), "2026-12-31");
    const isShorter = SLOWEST_BUSINESS_DAYS.CA < 10;
    assert.equal(actBy, isShorter ? "2027-01-04" : "2027-01-05");
    assert.ok(line.startsWith(`Last day to confirm it: ${isShorter ? "Monday, January 4" : "Tuesday, January 5"}. `), line);
  });
});
