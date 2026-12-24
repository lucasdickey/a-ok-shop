import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CART_TAB_STOPS, cartTabTarget } from "@/app/lib/cart-focus";

/*
 * Someone with only a keyboard could add a shirt but never get to Checkout (22 December 2026): the cart stands last
 * in the page, so Tab from the header's button went to a photo behind the cart, back to the button, and round again.
 */

const STOPS = ["fewer", "more", "remove", "pick's size", "add pick", "express", "checkout", "continue shopping"];
// The page in its own order: the header's button first, the cart last.
const PAGE = ["logo", "toggle", "menu", "photo", "add to cart", "cart", ...STOPS];

/** Presses Tab as the drawer does: its own answer, else the browser's next stop on the page (the cart itself is none). */
function press(active: string | null, back = false, stops = STOPS, page = PAGE): string {
  const own = cartTabTarget({ active, toggle: "toggle", stops, back });
  if (own !== null) return own;
  const order = page.filter((name) => name !== "cart");
  return order[(order.indexOf(active!) + (back ? -1 : 1) + order.length) % order.length];
}
function walk(from: string | null, presses: number, back = false): string[] {
  const seen: string[] = [];
  for (let at = from; seen.length < presses; ) seen.push((at = press(at, back)));
  return seen;
}

test("from the open cart, Tab reads it top to bottom, reaches Checkout, then the close button, and goes round", () => {
  assert.deepEqual(walk("cart", STOPS.length + 2), [...STOPS, "toggle", STOPS[0]]);
});

test("Tab from the header's close button enters the cart, not the page behind it", () => {
  assert.equal(press("toggle"), STOPS[0]);
  assert.equal(press("toggle", true), "continue shopping");
});

test("Shift+Tab goes the same way backwards and stays in the cart too", () => {
  assert.deepEqual(walk("cart", STOPS.length + 2, true), ["toggle", ...[...STOPS].reverse(), "toggle"]);
});

test("when the button just pressed is gone (Remove, Add on a pick), Shift+Tab stays with the cart", () => {
  for (const lost of [null, "body"]) {
    assert.equal(press(lost, true), "toggle");
  }
  // Tab itself is the browser's, which goes on from where that button was: the top of the cart lost a shopper's place.
  const cart = readFileSync("app/components/cart/CartDrawer.tsx", "utf8");
  const leaves = cart.indexOf("if (!event.shiftKey && document.activeElement === document.body) return;");
  assert.ok(leaves > 0 && leaves < cart.indexOf("const target = cartTabTarget("));
});

test("an empty cart has one stop, and a page with no cart button still keeps Tab in the cart", () => {
  assert.equal(press("cart", false, ["continue shopping"]), "continue shopping");
  assert.equal(press("continue shopping", false, ["continue shopping"]), "toggle");
  assert.equal(cartTabTarget({ active: "last", toggle: null, stops: ["first", "last"], back: false }), "first");
  assert.equal(cartTabTarget({ active: "first", toggle: null, stops: ["first", "last"], back: true }), "last");
  assert.equal(cartTabTarget({ active: "x", toggle: null, stops: [], back: false }), null);
});

test("the cart opens at its top, not where it was last scrolled to", () => {
  // On a short window an item just added was out of sight above (24 December 2026). Before it is drawn, so it never jumps.
  const cart = readFileSync("app/components/cart/CartDrawer.tsx", "utf8");
  assert.match(cart, /useLayoutEffect\(\(\) => \{\s+if \(isOpen && drawerRef\.current\) drawerRef\.current\.scrollTop = 0;\s+\}, \[isOpen\]\);/);
});

test("the cart uses this order, counts a folded line as a stop, and still closes on Escape", () => {
  const cart = readFileSync("app/components/cart/CartDrawer.tsx", "utf8");
  assert.match(cart, /cartTabTarget\(\{\s+active: document\.activeElement/);
  assert.match(cart, /querySelectorAll<HTMLElement>\(CART_TAB_STOPS\)/);
  assert.match(cart, /if \(event\.key === 'Escape'\) \{\s+closeCartRef\.current\(\);/);
  assert.match(CART_TAB_STOPS, /\bsummary\b/);
});
