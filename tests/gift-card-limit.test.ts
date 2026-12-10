import { test } from "node:test";
import assert from "node:assert/strict";
import { LOOKUPS_ALL, LOOKUPS_PER_ADDRESS, giftCardLookupAllowed, visitorAddress } from "@/app/lib/gift-card-limit";

/*
 * Gift card lookups each ask Stripe, whose limit covers the whole account, checkout included.
 * These checks hold the card page's limit (app/lib/gift-card-limit.ts) to: a buyer opening,
 * printing and reloading their card is never stopped; one visitor can't make endless lookups;
 * many visitors together can't either; and if counting fails, the lookup goes ahead.
 */

/** An in-memory stand-in for takeRateLimit, so the test needs no Redis. */
function counter() {
  const counts = new Map<string, number>();
  const take = async (key: string, limit: number) => {
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    return count <= limit;
  };
  return { counts, take };
}

const from = (address: string) => new Headers({ "x-real-ip": address, "x-forwarded-for": "6.6.6.6, 10.0.0.1" });

test("a buyer opening, printing and reloading their card a few times is never stopped", async () => {
  const { take } = counter();
  for (let visit = 0; visit < 10; visit += 1) {
    assert.equal(await giftCardLookupAllowed(from("1.2.3.4"), take), true);
  }
});

test("one visitor is stopped after the limit; another visitor isn't", async () => {
  const { take } = counter();
  for (let visit = 0; visit < LOOKUPS_PER_ADDRESS; visit += 1) {
    assert.equal(await giftCardLookupAllowed(from("1.2.3.4"), take), true);
  }
  assert.equal(await giftCardLookupAllowed(from("1.2.3.4"), take), false);
  assert.equal(await giftCardLookupAllowed(from("5.6.7.8"), take), true);
});

test("many visitors together are stopped at the site-wide limit", async () => {
  const { take } = counter();
  let allowed = 0;
  for (let visitor = 0; visitor < LOOKUPS_ALL + 50; visitor += 1) {
    if (await giftCardLookupAllowed(from(`10.0.${Math.floor(visitor / 250)}.${visitor % 250}`), take)) allowed += 1;
  }
  assert.equal(allowed, LOOKUPS_ALL);
});

test("a visitor already stopped doesn't use up the site-wide count", async () => {
  const { counts, take } = counter();
  for (let visit = 0; visit < LOOKUPS_PER_ADDRESS + 30; visit += 1) await giftCardLookupAllowed(from("1.2.3.4"), take);
  assert.equal(counts.get("giftcard:all"), LOOKUPS_PER_ADDRESS);
});

test("if counting fails, the lookup goes ahead", async () => {
  const broken = async () => {
    throw new Error("Redis is down");
  };
  const quiet = console.error;
  console.error = () => {};
  try {
    assert.equal(await giftCardLookupAllowed(from("1.2.3.4"), broken), true);
  } finally {
    console.error = quiet;
  }
});

test("the visitor's address comes from the header Vercel sets, not one a visitor can add", () => {
  assert.equal(visitorAddress(from("1.2.3.4")), "1.2.3.4");
  assert.equal(visitorAddress(new Headers({ "x-forwarded-for": "9.9.9.9, 10.0.0.1" })), "9.9.9.9");
  assert.equal(visitorAddress(new Headers()), "unknown");
});
