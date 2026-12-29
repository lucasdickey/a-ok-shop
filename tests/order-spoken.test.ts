import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { metadata as shopHead } from "@/app/checkout/success/layout";
import { metadata as dealHead } from "@/app/monthly-deals/success/layout";
import { fetchOrderDelivery } from "@/app/lib/order-ships-to";
import { ORDER_LOADING_SPOKEN, ORDER_SLOW, orderSpoken, type OrderLookup } from "@/app/lib/order-spoken";
import { SITE_TITLE } from "@/app/lib/share";

/*
 * After paying, somebody listening with a screen reader heard the home page's name and "Loading...", then
 * nothing (25 December 2026): "Order confirmed" was drawn on the thank-you page but never spoken. It was also
 * drawn, with "PAID", for any order number at all: one that isn't paid, or doesn't exist.
 */

const SHOP = readFileSync("app/checkout/success/page.tsx", "utf8");
const DEAL = readFileSync("app/monthly-deals/success/page.tsx", "utf8");
const LOOKUPS: OrderLookup[] = ["waiting", "found", "failed"];
const REF = "cs_test_a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0u1V2w3X4y5";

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

test("somebody who has just paid hears that the order is received, never that the payment went wrong", () => {
  for (const lookup of ["waiting", "failed"] as const) {
    assert.match(orderSpoken(true, false, lookup), /^Order received\./);
    assert.doesNotMatch(orderSpoken(true, false, lookup), /payment|not found|invalid|wrong/i);
  }
});

test("each state says something of its own, and the line doesn't change while the order loads", () => {
  for (const lookup of LOOKUPS) assert.equal(orderSpoken(true, true, lookup), ORDER_LOADING_SPOKEN);
  const lines = [ORDER_LOADING_SPOKEN, orderSpoken(false, false, "waiting"), ...LOOKUPS.map((lookup) => orderSpoken(true, false, lookup))];
  assert.ok(lines.every(Boolean));
  assert.equal(new Set(lines).size, lines.length);
});

test("each page keeps one spoken line, there before the order loads, and the shop's spinner doesn't speak as well", () => {
  for (const [name, page] of Object.entries({ SHOP, DEAL })) {
    assert.match(page, /<p role="status" className="sr-only">\{spoken\}<\/p>\s*<Suspense /, name);
    assert.equal(page.match(/role="status"|aria-live/g)?.length, 1, name);
    assert.match(page, /\(\) => speak\(spoken\)[\s\S]{0,80}\[speak, spoken\]\)/, name);
  }
  assert.match(SHOP, /function Processing[^}]*\}[^}]*\}\) \{\s*return \(\s*<div [^>]*aria-hidden="true">/);
});

test("the shop's page draws PAID and confirmed only for an order the lookup found", () => {
  assert.match(SHOP, /if \(!found\) \{\s*setLookup\("failed"\);\s*return;\s*\}\s*setLookup\("found"\);/);
  assert.equal(SHOP.match(/setLookup\("found"\)/g)?.length, 1);
  assert.match(SHOP, /const paid = lookup === "found";/);
  const drawn = SHOP.slice(SHOP.indexOf("return (", SHOP.indexOf("if (loading)")));
  assert.match(drawn, /\{paid \? "PAID" : "A–OK"\}/);
  assert.match(drawn, /\{paid \? "confirmed" : "received"\}/);
  assert.doesNotMatch(drawn.replace(/\{paid \? "[^"]+" : "[^"]+"\}/g, ""), /\bPAID\b|confirmed/);
});

test("the deal's page draws CONFIRMED only below its two checks for an order, and never says an order wasn't found to somebody with one", () => {
  const received = DEAL.indexOf("if (sessionId && !sessionData) {");
  const none = DEAL.indexOf("if (!sessionId || !sessionData) {");
  assert.ok(received > 0 && none > received);
  assert.match(DEAL.slice(received, none), /ORDER RECEIVED/);
  assert.match(DEAL.slice(none), /ORDER NOT FOUND[\s\S]*ORDER CONFIRMED!/);
  assert.doesNotMatch(DEAL.slice(0, none), /ORDER CONFIRMED|NOT FOUND/);
  assert.ok(DEAL.includes("{slow ? ORDER_SLOW :"), "a slow lookup says so on the screen too");
  assert.match(ORDER_SLOW, /^Order received\./);
});

test("an answer without an order is no paid order, whatever its status says", async () => {
  for (const body of [{}, null, { order: null }, { error: "Order not found" }]) {
    assert.equal(await fetchOrderDelivery(REF, async () => new Response(JSON.stringify(body), { status: 200 })), null, JSON.stringify(body));
  }
  assert.ok(await fetchOrderDelivery(REF, async () => new Response(JSON.stringify({ order: { shipsTo: ["US"] } }), { status: 200 })));
});

test("each page has a title of its own: the same for every order, with nothing about it", () => {
  assert.equal(shopHead.title, "Your order · A-OK");
  assert.equal(dealHead.title, "Thanks for your order · A-OK");
  for (const head of [shopHead, dealHead]) assert.notEqual(head.title, SITE_TITLE);
  for (const page of [SHOP, DEAL]) assert.doesNotMatch(page, /document\.title|<title/);
});
