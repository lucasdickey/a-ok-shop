import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sitemap from "@/app/sitemap";
import { SITE_URL } from "@/app/lib/site";

// The shipping page (/shipping): Google's shopping review looks for a shipping page whose costs and
// times match checkout. Its figures must come from the code checkout charges by, never be typed in.

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const page = read("app/shipping/page.tsx");
const footer = read("app/components/layout/Footer.tsx");

test("the page lives at /shipping, in the sitemap and the footer", () => {
  assert.ok(existsSync(path.join(root, "app/shipping/page.tsx")));
  assert.ok(sitemap().some((entry) => entry.url === `${SITE_URL}/shipping`));
  assert.match(footer, /<Link href="\/shipping" className=\{linkClass\}>\s+Shipping\s+<\/Link>/);
  assert.match(page, /shareMetadata\(\{\s+path: "\/shipping",/);
  assert.doesNotMatch(page, /robots|noindex/);
});

test("costs, region and delivery time come from checkout's own code", () => {
  assert.match(page, /\{formatCents\(FREE_SHIPPING_THRESHOLD_CENTS\)\} or more ship free/);
  assert.match(page, /a flat \{formatCents\(FLAT_SHIPPING_CENTS\)\} per order/);
  assert.match(page, /We ship to \{SHIPPING_REGION\}\./);
  assert.match(page, /\{deliveryTime\(placingDays\)\}/);
  // No dollar figure or day count typed into the page itself.
  assert.doesNotMatch(page, /\$\d/);
  assert.doesNotMatch(page, /\d+\s*(-|–|to)\s*\d+\s+business days/);
});

test("duty on Canadian orders is said as what normally happens, with nothing promised", () => {
  assert.match(page, /We normally print Canadian orders in Canada, so there&apos;s normally no duty or import tax to pay on delivery\./);
  assert.match(page, /the carrier may ask you for tax, duty and a handling fee\./);
});

test("the page states no return rule of its own, only a link to the Return Policy", () => {
  assert.match(page, /<Link href="\/returns">Return Policy<\/Link>/);
  assert.doesNotMatch(page, /final|30-day|refund|exchange/i);
});

test("the footer's email is a link a shopper (or Google's review) can use", () => {
  assert.match(footer, /<a href="mailto:info@a-ok\.ai" className=\{linkClass\}>\s+Email: info@a-ok\.ai\s+<\/a>/);
  assert.doesNotMatch(footer, /info @ a-ok\.ai/);
  assert.match(page, /<a href="mailto:info@a-ok\.ai">info@a-ok\.ai<\/a>/);
});
