import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import type { CartItem } from "@/app/components/cart/CartProvider";
import { firstOpening } from "@/app/lib/order-receipt";
import { forgetSavedCart, readSavedCart, saveCart } from "@/app/lib/saved-cart";

/*
 * The cart wraps every page, so a browser that refuses to store data must never stop it: before
 * app/lib/saved-cart.ts, one with cookies blocked showed "Application error" in place of the shop.
 */

const TEE: CartItem = { id: "tee-l", title: "A-OK Sharded Tee - L", price: 30, quantity: 1, image: "/tee.webp", variantId: "v1", size: "L", color: "Black" };

function memoryStorage() {
  const kept = new Map<string, string>();
  return {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  };
}
const refuse = () => {
  throw new DOMException("The operation is insecure.", "SecurityError");
};

test("a browser that stores data gets its cart back, and an unreadable copy is thrown away", () => {
  const storage = memoryStorage();
  assert.deepEqual(readSavedCart(storage), []);
  saveCart([TEE], storage);
  assert.deepEqual(readSavedCart(storage), [TEE]);
  forgetSavedCart(storage);
  assert.equal(storage.getItem("cart"), null);
  // "null" is readable JSON but no cart, and would break every page as one.
  for (const bad of ["null", "{}", "7"]) {
    storage.setItem("cart", bad);
    assert.deepEqual(readSavedCart(storage), [], bad);
    assert.equal(storage.getItem("cart"), null, bad);
  }
});

test("a store that refuses everything, only some calls, or isn't there leaves an empty cart and no error", () => {
  const full = { ...memoryStorage(), setItem: refuse };
  const stores = {
    missing: null,
    blocked: { getItem: refuse, setItem: refuse, removeItem: refuse },
    full,
    "refuses reads": { ...memoryStorage(), getItem: refuse },
    "refuses removal": { ...memoryStorage(), getItem: () => "null", removeItem: refuse },
  };
  for (const [name, storage] of Object.entries(stores)) {
    assert.deepEqual(readSavedCart(storage), [], name);
    assert.doesNotThrow(() => saveCart([TEE], storage), name);
    assert.doesNotThrow(() => forgetSavedCart(storage), name);
    // The thank-you page: it opens, and the paid cart is emptied.
    assert.equal(firstOpening("order1", storage), true, name);
  }
});

test("a window whose storage can't even be reached is no error either", (t) => {
  const globals = globalThis as { window?: unknown };
  const before = globals.window;
  t.after(() => {
    globals.window = before;
  });
  globals.window = Object.defineProperty({}, "localStorage", { get: refuse });
  assert.deepEqual(readSavedCart(), []);
  assert.doesNotThrow(() => saveCart([TEE]));
  assert.doesNotThrow(() => forgetSavedCart());
});

test("no page or component touches localStorage except through a guard", () => {
  const files = readdirSync("app", { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".tsx"));
  assert.ok(files.length > 50);
  for (const file of files) assert.doesNotMatch(readFileSync(`app/${file}`, "utf8"), /\blocalStorage\b/, file);
});
