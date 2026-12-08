import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildCheckoutLabels,
  isDryRun,
  readDryRunValue,
  parseAnalyticsId,
  parseBrowserChannel,
  visitorCountry,
} from "@/app/lib/checkout-labels";
import { shipsTo } from "@/app/lib/shipping";

const headers = (country?: string) =>
  new Headers(country === undefined ? {} : { "x-vercel-ip-country": country });

test("reads the visitor's country from Vercel's header", () => {
  assert.equal(visitorCountry(headers("IL")), "IL");
  assert.equal(visitorCountry(headers(" no ")), "NO");
  assert.equal(visitorCountry(headers()), null);
  assert.equal(visitorCountry(headers("XX1")), null);
  assert.equal(visitorCountry(headers("")), null);
});

test("knows where the shop ships", () => {
  assert.equal(shipsTo("US"), true);
  assert.equal(shipsTo("ca"), true);
  assert.equal(shipsTo("NO"), false);
  assert.equal(shipsTo(null), null);
});

test("labels a checkout from abroad", () => {
  assert.deepEqual(buildCheckoutLabels({ channel: "site", country: "IL", analyticsId: "0193b7a2-1c2d-7e3f-8a9b-0c1d2e3f4a5b" }), {
    channel: "site",
    visitor_country: "IL",
    ships_to_visitor_country: "no",
    posthog_distinct_id: "0193b7a2-1c2d-7e3f-8a9b-0c1d2e3f4a5b",
  });
});

test("labels a checkout from the US, and one with no country or visitor id", () => {
  assert.deepEqual(buildCheckoutLabels({ channel: "agent_api", country: "US" }), {
    channel: "agent_api",
    visitor_country: "US",
    ships_to_visitor_country: "yes",
  });
  assert.deepEqual(buildCheckoutLabels({ channel: "monthly_deal", country: null, analyticsId: null }), {
    channel: "monthly_deal",
    visitor_country: "unknown",
    ships_to_visitor_country: "unknown",
  });
});

test("keeps only analytics ids that look generated, never an email", () => {
  assert.equal(parseAnalyticsId("0193b7a2-1c2d-7e3f-8a9b-0c1d2e3f4a5b"), "0193b7a2-1c2d-7e3f-8a9b-0c1d2e3f4a5b");
  assert.equal(parseAnalyticsId("someone@example.com"), null);
  assert.equal(parseAnalyticsId("short"), null);
  assert.equal(parseAnalyticsId("a".repeat(201)), null);
  assert.equal(parseAnalyticsId(42), null);
  assert.equal(parseAnalyticsId(null), null);
});

test("a browser can only name the browser channels", () => {
  assert.equal(parseBrowserChannel("agent_browser"), "agent_browser");
  assert.equal(parseBrowserChannel("site"), "site");
  assert.equal(parseBrowserChannel("agent_api"), "site");
  assert.equal(parseBrowserChannel("monthly_deal"), "site");
  assert.equal(parseBrowserChannel(undefined), "site");
});

test("reads the dry_run flag", () => {
  assert.equal(isDryRun(true), true);
  assert.equal(isDryRun("true"), true);
  assert.equal(isDryRun("1"), true);
  assert.equal(isDryRun(false), false);
  assert.equal(isDryRun(undefined), false);
  // The same yes as the machine-payment purchase (readDryRunValue), so an agent testing one
  // checkout isn't sent to a real payment page by another.
  for (const yes of [1, "yes", "TRUE", " true ", ""]) assert.equal(isDryRun(yes), true, String(yes));
  for (const no of [0, "no", "false", null, "maybe", 2, {}]) assert.equal(isDryRun(no), false, String(no));
});

test("readDryRunValue: yes, no, or null for a value it can't read", () => {
  for (const yes of [true, 1, "true", "1", "yes", "Yes", " TRUE ", ""]) assert.equal(readDryRunValue(yes), true, String(yes));
  for (const no of [false, 0, "false", "0", "no", "NO"]) assert.equal(readDryRunValue(no), false, String(no));
  for (const odd of [2, -1, 0.5, "y", "on", "maybe", null, undefined, [], ["true"], {}]) {
    assert.equal(readDryRunValue(odd), null, JSON.stringify(odd) ?? "undefined");
  }
});
