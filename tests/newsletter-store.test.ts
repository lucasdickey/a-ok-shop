import { test } from "node:test";
import assert from "node:assert/strict";
import { listPrefix, listSubscribers, recordConsent, recordUnsubscribe, type ConsentInput } from "../app/lib/newsletter-store";

// Without REDIS_URL the store keeps records in memory: the same rules, no server needed.
delete process.env.REDIS_URL;

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);
const site = (email: string, consentedAt = new Date()): ConsentInput => ({
  email,
  source: "footer",
  page: "/",
  consentText: "site words",
  consentVersion: "site-v1",
  consentedAt,
});
const stripe = (email: string, consentedAt: Date): ConsentInput => ({
  email,
  source: "stripe_checkout",
  page: "stripe-checkout",
  consentText: "stripe words",
  consentVersion: "stripe-v1",
  consentedAt,
  evidence: "cs_test_1",
});

test("a sign-up is listed with its consent record; a repeat keeps the first", async () => {
  assert.equal(await recordConsent(site("one@example.com", minutesAgo(5))), "subscribed");
  assert.equal(await recordConsent({ ...site("one@example.com"), page: "/later" }), "already_subscribed");
  const [record] = (await listSubscribers()).filter((r) => r.email === "one@example.com");
  assert.equal(record.page, "/");
  assert.equal(record.consent_text, "site words");
  assert.equal(record.source, "footer");
});

test("after an unsubscribe, the site form can't add the address back", async () => {
  await recordConsent(site("two@example.com", minutesAgo(10)));
  await recordUnsubscribe("two@example.com");
  assert.equal(await recordConsent(site("two@example.com", new Date(Date.now() + 60_000))), "kept_opt_out");
  assert.equal((await listSubscribers()).some((r) => r.email === "two@example.com"), false);
});

test("an older Stripe opt-in (a late webhook retry) can't undo a newer unsubscribe", async () => {
  await recordUnsubscribe("three@example.com", minutesAgo(1));
  assert.equal(await recordConsent(stripe("three@example.com", minutesAgo(30))), "kept_opt_out");
  assert.equal((await listSubscribers()).some((r) => r.email === "three@example.com"), false);
});

test("a newer Stripe checkout tick can't undo an unsubscribe either (Stripe may pre-tick the box)", async () => {
  await recordConsent(site("four@example.com", minutesAgo(90)));
  await recordUnsubscribe("four@example.com", minutesAgo(60));
  assert.equal(await recordConsent(stripe("four@example.com", minutesAgo(1))), "kept_opt_out");
  assert.equal(await recordConsent(stripe("four@example.com", new Date(Date.now() + 60_000))), "kept_opt_out");
  assert.equal((await listSubscribers()).some((r) => r.email === "four@example.com"), false);
});

test("only the live site writes the live list; previews and local builds get their own", (t) => {
  const saved = { VERCEL_ENV: process.env.VERCEL_ENV, NODE_ENV: process.env.NODE_ENV };
  const env = process.env as Record<string, string | undefined>;
  t.after(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete env[name];
      else env[name] = value;
    }
  });
  env.VERCEL_ENV = "production";
  assert.equal(listPrefix(), "newsletter");
  env.VERCEL_ENV = "preview";
  assert.equal(listPrefix(), "newsletter:preview");
  env.VERCEL_ENV = "development";
  assert.equal(listPrefix(), "newsletter:development");
  // Off Vercel: a production build is the live site, anything else is local.
  delete env.VERCEL_ENV;
  env.NODE_ENV = "production";
  assert.equal(listPrefix(), "newsletter");
  env.NODE_ENV = "development";
  assert.equal(listPrefix(), "newsletter:development");
});
