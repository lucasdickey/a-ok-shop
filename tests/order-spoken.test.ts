import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { metadata } from "@/app/checkout/success/layout";
import { ORDER_LOADING_SPOKEN, orderSpoken, type OrderLookup } from "@/app/lib/order-spoken";
import { SITE_TITLE } from "@/app/lib/share";

/*
 * After paying, somebody listening with a screen reader heard the home page's name and "Loading...", then
 * nothing (25 December 2026): "Order confirmed" was drawn on the thank-you page but never spoken.
 */

const LOOKUPS: OrderLookup[] = ["waiting", "found", "failed"];

test("a paid order is confirmed aloud", () => {
  assert.equal(orderSpoken(true, false, "found"), "Order confirmed. Thank you for your purchase.");
});

test("nothing is called confirmed until the lookup has found a paid order and the page shows it", () => {
  for (const hasOrderRef of [true, false]) {
    for (const loading of [true, false]) {
      for (const lookup of LOOKUPS) {
        if (hasOrderRef && !loading && lookup === "found") continue;
        assert.doesNotMatch(orderSpoken(hasOrderRef, loading, lookup), /confirmed|thank you|paid\b(?!,)/i, `${hasOrderRef} ${loading} ${lookup}`);
      }
    }
  }
});

test("each state says something of its own, and the line doesn't change while the order loads", () => {
  for (const lookup of LOOKUPS) assert.equal(orderSpoken(true, true, lookup), ORDER_LOADING_SPOKEN);
  const lines = [ORDER_LOADING_SPOKEN, orderSpoken(false, false, "waiting"), ...LOOKUPS.map((lookup) => orderSpoken(true, false, lookup))];
  assert.ok(lines.every(Boolean));
  assert.equal(new Set(lines).size, lines.length);
});

test("the page keeps one spoken line, there before the order loads, and the spinner doesn't speak as well", () => {
  const page = readFileSync("app/checkout/success/page.tsx", "utf8");
  assert.match(page, /<p role="status" className="sr-only">\{spoken\}<\/p>\s*<Suspense /);
  assert.equal(page.match(/role="status"|aria-live/g)?.length, 1);
  assert.match(page, /function Processing[^}]*\}[^}]*\}\) \{\s*return \(\s*<div [^>]*aria-hidden="true">/);
  assert.match(page, /if \(!found\) \{\s*setLookup\("failed"\);\s*return;\s*\}\s*setLookup\("found"\);/);
});

test("the page has a title of its own: the same for every order, with nothing about it, and true with none", () => {
  assert.equal(metadata.title, "Your order · A-OK");
  assert.notEqual(metadata.title, SITE_TITLE);
  assert.doesNotMatch(readFileSync("app/checkout/success/page.tsx", "utf8"), /document\.title|<title/);
});
