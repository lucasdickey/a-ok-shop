import { after, before, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as agentsGuide from "@/app/agents.md/route";
import { expressLines, type Order } from "@/app/lib/paid-orders";

/*
 * What the shop says must stay right on later days, with no rebuild: the live site can go weeks without one.
 */

const root = path.resolve(fileURLToPath(import.meta.url), "../..");

describe("a page built last year and opened this year", () => {
  /** The files that run in the browser too: React compares what they draw there with the page as it was built. */
  const clientFiles = readdirSync(path.join(root, "app"), { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".tsx"))
    .map((file) => ({ file, text: readFileSync(path.join(root, "app", file), "utf8") }))
    .filter(({ text }) => /^["']use client["']/.test(text));
  // Today's date written straight into the page: "{new Date().getFullYear()}". Not a text template ("${...}") or a prop ("={...}").
  const DRAWN_DATE = /[^=$]\{\s*(?:new Date\(\)|Date\.now\(\))/g;
  const ALLOWED = /<\w+[^<>]*\ssuppressHydrationWarning>\{\s*(?:new Date\(\)|Date\.now\(\))/g;
  const unguarded = (text: string) => (text.match(DRAWN_DATE) ?? []).length - (text.match(ALLOWED) ?? []).length;

  it("the check catches the footer as it was", () => {
    assert.equal(unguarded("<span>&copy; {new Date().getFullYear()} One-Off Dev</span>"), 1);
    assert.equal(unguarded("&copy; <span suppressHydrationWarning>{new Date().getFullYear()}</span>"), 0);
  });

  it("draws no date that React would call an error", () => {
    assert.ok(clientFiles.some(({ file }) => file.endsWith("Footer.tsx")), "the footer is among the files checked");
    for (const { file, text } of clientFiles) {
      assert.equal(unguarded(text), 0, `app/${file} draws today's date: add suppressHydrationWarning, or read it after mounting`);
    }
  });
});

describe("the guide for AI agents (/agents.md)", () => {
  before(() => mock.timers.enable({ apis: ["Date"] }));
  after(() => mock.timers.reset());
  const guideAt = async (time: string) => {
    mock.timers.setTime(Date.parse(time));
    return agentsGuide.GET().text();
  };

  it("is written for each request, never kept from an earlier day", () => {
    assert.equal((agentsGuide as { dynamic?: string }).dynamic, "force-dynamic");
    assert.ok(!("revalidate" in agentsGuide), "a kept copy goes to the next reader first, however old it is");
  });

  it("speaks of Christmas through 25 December in New York, and not after", async () => {
    assert.match(await guideAt("2026-12-26T04:59:00Z"), /after Christmas/);
    for (const time of ["2026-12-26T05:01:00Z", "2027-01-12T15:00:00Z", "2027-03-01T15:00:00Z"]) {
      assert.doesNotMatch(await guideAt(time), /Christmas/, time);
    }
  });
});

describe("an express order's days in the owner's email", () => {
  const daysFor = (paid: string) => {
    const order = {
      express: true,
      amountShipping: 1299,
      createdAt: new Date(`${paid}T15:00:00Z`),
      customerPhone: "5035550123",
      shippingAddress: { country: "US" },
    } as unknown as Order;
    const line = expressLines(order).find((text) => text.startsWith("ARRIVE BY")) ?? "";
    return /^ARRIVE BY ([^:]+): .* Place it with Printful by (\w+, \w+ \d+),/.exec(line)?.slice(1).reverse();
  };

  it("leave out public holidays, as the shipping page says", () => {
    assert.deepEqual(daysFor("2026-12-23"), ["Monday, December 28", "Friday, January 8"]); // Christmas and New Year's Day
    assert.deepEqual(daysFor("2027-01-15"), ["Wednesday, January 20", "Monday, February 1"]); // Martin Luther King Jr. Day
    assert.deepEqual(daysFor("2027-02-12"), ["Wednesday, February 17", "Monday, March 1"]); // Presidents' Day
  });

  it("are plain weekdays when no holiday falls between", () => {
    assert.deepEqual(daysFor("2027-03-01"), ["Wednesday, March 3", "Monday, March 15"]);
  });
});
