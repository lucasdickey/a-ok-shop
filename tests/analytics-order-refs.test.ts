import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { CaptureResult } from "posthog-js";
import { beforeSendToPostHog, beforeSendToVercel, scrubOrderRefs } from "@/app/lib/analytics";
import { hasOrderRef, hideOrderRefs } from "@/app/lib/gift-card-link";

/*
 * The gift card (/gift/<reference>) and the thank-you pages (?session_id=<reference>) carry the
 * order's Stripe reference in their address, and the card opens for anyone holding it. The
 * analytics project is shared with other sites, so no reference may reach it: not in the page
 * address, the referrer, a clicked link's target, a visitor's first page, or heatmap data.
 */

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

const SESSION_ID = "cs_live_a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0";
const TEST_SESSION_ID = "cs_test_b1B2c3D4e5F6g7H8i9J0k1L2m3";
const PI_ID = "pi_3QabcDEFghiJKLmnoPQRstu1";
const ALL_REFS = [SESSION_ID, TEST_SESSION_ID, PI_ID];

test("order references are hidden in addresses, and nothing else is changed", () => {
  assert.equal(hideOrderRefs(`https://a-ok.ai/gift/${SESSION_ID}`), "https://a-ok.ai/gift/[order]");
  assert.equal(hideOrderRefs(`/gift/${PI_ID}`), "/gift/[order]");
  assert.equal(
    hideOrderRefs(`https://a-ok.ai/checkout/success?session_id=${TEST_SESSION_ID}&x=1`),
    "https://a-ok.ai/checkout/success?session_id=[order]&x=1"
  );
  assert.equal(hideOrderRefs(SESSION_ID), "[order]");
  for (const untouched of [
    "https://a-ok.ai/products/hallucinated-tee?color=Navy",
    "api_3QabcDEFghiJKLmnoPQRstu1",
    "pi_short",
    "cs_live_short",
  ]) {
    assert.equal(hideOrderRefs(untouched), untouched);
    assert.equal(hasOrderRef(untouched), false);
  }
  assert.equal(hasOrderRef(`/gift/${PI_ID}`), true);
});

test("order references are hidden inside another address too, coded or not", () => {
  const page = `/checkout/success?session_id=${SESSION_ID}`;
  assert.equal(
    hideOrderRefs(`https://a-ok.ai/products?next=${encodeURIComponent(page)}`),
    `https://a-ok.ai/products?next=${encodeURIComponent("/checkout/success?session_id=")}[order]`
  );
  for (const ref of ALL_REFS) {
    for (const before of ["=", "%3D", "%3d", "%2F", "%253D", "%25252F"]) {
      assert.equal(hideOrderRefs(`next=x${before}${ref}&y=1`), `next=x${before}[order]&y=1`);
    }
  }
  // A checkout's reference is unmistakable, so it needs nothing before it.
  assert.equal(hideOrderRefs(`/products?order=no${SESSION_ID}`), "/products?order=no[order]");
});

test("a PostHog event leaves the browser with no order reference anywhere in it", () => {
  const giftUrl = `https://a-ok.ai/gift/${SESSION_ID}`;
  const thankYou = `https://a-ok.ai/checkout/success?session_id=${TEST_SESSION_ID}`;
  const event = {
    uuid: "u1",
    event: "$autocapture",
    properties: {
      $current_url: giftUrl,
      $pathname: `/gift/${SESSION_ID}`,
      $referrer: thankYou,
      $elements_chain: `a.btn:attr__href="/gift/${PI_ID}"nth-child="1"`,
      $elements: [{ tag_name: "a", attr__href: `/gift/${PI_ID}`, $el_text: "Print a gift note" }],
      $heatmap_data: { [giftUrl]: [{ x: 1, y: 2 }] },
      $screen_height: 900,
      $is_identified: false,
      token: "phc_public_key",
    },
    $set: { $current_url: giftUrl },
    $set_once: { $initial_current_url: thankYou, $initial_pathname: "/checkout/success" },
    timestamp: new Date(0),
  } as unknown as CaptureResult;

  const sent = beforeSendToPostHog(event);
  assert.ok(sent);
  const json = JSON.stringify(sent);
  for (const ref of ALL_REFS) assert.ok(!json.includes(ref), `the event still carries ${ref}`);

  assert.equal(sent.properties.$current_url, "https://a-ok.ai/gift/[order]");
  assert.equal(sent.properties.$pathname, "/gift/[order]");
  assert.equal(sent.properties.$referrer, "https://a-ok.ai/checkout/success?session_id=[order]");
  assert.deepEqual(Object.keys(sent.properties.$heatmap_data as object), ["https://a-ok.ai/gift/[order]"]);
  assert.equal(sent.$set_once?.$initial_current_url, "https://a-ok.ai/checkout/success?session_id=[order]");
  // Everything else arrives as it was.
  assert.equal(sent.event, "$autocapture");
  assert.equal(sent.properties.$screen_height, 900);
  assert.equal(sent.properties.$is_identified, false);
  assert.equal(sent.properties.token, "phc_public_key");
  assert.equal(sent.$set_once?.$initial_pathname, "/checkout/success");
  assert.ok(sent.timestamp instanceof Date);
  assert.equal(beforeSendToPostHog(null), null);
});

test("cleaning copies the event and leaves odd values alone", () => {
  const original = { url: `/gift/${PI_ID}`, nested: [{ a: `/gift/${PI_ID}` }], n: 3, none: null };
  const clean = scrubOrderRefs(original);
  assert.equal(original.url, `/gift/${PI_ID}`, "the caller's object was changed");
  assert.deepEqual(clean, { url: "/gift/[order]", nested: [{ a: "/gift/[order]" }], n: 3, none: null });
});

test("Vercel's page-view count gets the address with no order reference", () => {
  assert.deepEqual(beforeSendToVercel({ type: "pageview", url: `https://a-ok.ai/gift/${PI_ID}` }), {
    type: "pageview",
    url: "https://a-ok.ai/gift/[order]",
  });
  assert.deepEqual(beforeSendToVercel({ type: "pageview", url: "https://a-ok.ai/" }), { type: "pageview", url: "https://a-ok.ai/" });
});

test("both analytics tools are wired to their cleaning step", () => {
  // Alone, or in a list beside other cleaning steps (PostHog runs a list in order).
  assert.match(read("app/lib/analytics.ts"), /before_send: (beforeSendToPostHog|\[[^\]]*\bbeforeSendToPostHog\b[^\]]*\]),/);
  assert.match(read("app/components/analytics/VercelAnalytics.tsx"), /<Analytics beforeSend=\{beforeSendToVercel\} \/>/);
  const layout = read("app/layout.tsx");
  assert.match(layout, /import Analytics from "\.\/components\/analytics\/VercelAnalytics";/);
  assert.match(layout, /<Analytics \/>/);
  assert.doesNotMatch(layout, /from "@vercel\/analytics/, "the layout still loads Vercel's analytics without cleaning");
  // PostHog's first-visit record, which this step never sees, is covered in analytics-first-page.test.ts.
});
