import { before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import type { CartItem } from "@/app/components/cart/CartProvider";
import { EXPRESS_KEPT_MS, keepExpress, keptExpress, noteCheckout } from "@/app/lib/saved-cart";

/*
 * A shopper ticked Express, went to Stripe's page and stepped back: the tee was still in the cart, but Express was
 * unticked, so the next Checkout sent standard shipping (30 December 2026). The tick is now kept for the tab. It must
 * never charge Express to someone who didn't choose it in this visit, which is most of what is tested here.
 *
 * The cart's own file runs here, with stand-ins for the browser and for React's state and effects.
 */

const TEE: CartItem = { id: "tee-l", title: "A-OK Sharded Tee - L", price: 30, quantity: 1, image: "/tee.webp", variantId: "v1", size: "L", color: "Black" };
const HOODIE: CartItem = { ...TEE, id: "hoodie-l", title: "A-OK Escape Key Hoodie - L", variantId: "v2" };

function memoryStorage() {
  const kept = new Map<string, string>();
  return {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  };
}
type Store = ReturnType<typeof memoryStorage>;
const refuse = () => {
  throw new DOMException("The operation is insecure.", "SecurityError");
};

const code = ts.transpileModule(readFileSync("app/components/cart/CartProvider.tsx", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
}).outputText;
const libraries: Record<string, any> = {};
before(async () => {
  for (const [, name] of Array.from(code.matchAll(/require\("(@\/app\/lib\/[^"]+)"\)/g))) libraries[name] = await import(name);
});

let device: Store;
let now: number;
beforeEach(() => {
  device = memoryStorage();
  now = Date.parse("2026-12-31T12:00:00Z");
});

/** Loads a page of the shop in a tab with this storage. `cart()` is what the page's parts get from the provider. */
function load(tab: Store | null, saved: Store | null = device) {
  const slots: any[] = [];
  const listeners: Array<[string, (event: object) => void]> = [];
  let [next, changed, effects]: [number, boolean, Array<() => void>] = [0, false, []];
  const hold = (make: () => unknown, deps: unknown[]) => {
    const held = (slots[next++] ??= {});
    if (!held.deps?.every((dep: unknown, i: number) => Object.is(dep, deps[i]))) Object.assign(held, { deps, value: make() });
    return held.value;
  };
  const react = {
    createContext: () => ({ Provider: "cart" }),
    useState(first: unknown) {
      const at = next++;
      if (!(at in slots)) slots[at] = typeof first === "function" ? first() : first;
      return [slots[at], (value: any) => void (Object.is(slots[at], value) || ([slots[at], changed] = [value, true]))];
    },
    useRef: (current: unknown) => (slots[next++] ??= { current }),
    useCallback: (callback: unknown, deps: unknown[]) => hold(() => callback, deps),
    useEffect: (run: () => void, deps: unknown[]) => void hold(() => effects.push(run), deps),
  };
  const hear = (type: string, listener: (event: object) => void) => void listeners.push([type, listener]);
  const page = {
    location: { search: "", pathname: "/", hash: "" },
    addEventListener: hear,
    removeEventListener() {},
    get localStorage() {
      return saved ?? refuse();
    },
    get sessionStorage() {
      return tab ?? refuse();
    },
  };
  const exports: Record<string, any> = {};
  new Function("require", "exports", "window", "document", "Date", code)(
    // The day's prices are never asked for, and the tick is timed by this file's clock.
    (name: string) =>
      name === "react"
        ? react
        : name === "react/jsx-runtime"
          ? { jsx: (_type: unknown, props: object) => props }
          : name === "@/app/lib/cart-prices"
            ? { ...libraries[name], loadLinesNow: () => new Promise(() => {}) }
            : name === "@/app/lib/saved-cart"
              ? { ...libraries[name], keepExpress: (on: boolean, at: any) => keepExpress(on, at, now), keptExpress: (at: any) => keptExpress(at, now) }
              : name === "@/app/lib/analytics"
                ? { trackOnceStarted() {} }
                : libraries[name],
    exports,
    page,
    { visibilityState: "visible", addEventListener: hear, removeEventListener() {} },
    Date
  );
  const cart = () => {
    let shown: { value: any };
    do {
      [next, changed, effects] = [0, false, []];
      shown = exports.default({ children: null });
      effects.forEach((run) => run());
    } while (changed);
    return shown.value;
  };
  cart();
  return { cart, say: (type: string, event = {}) => listeners.forEach(([heard, listener]) => heard === type && listener(event)) };
}

/** A tab with one tee in the cart and Express ticked. */
function ticked() {
  const tab = memoryStorage();
  const page = load(tab);
  assert.equal(page.cart().expressPicked, false);
  page.cart().addToCart(TEE);
  page.cart().pickExpress(true);
  assert.equal(page.cart().expressPicked, true);
  return { tab, page };
}

test("Express is still ticked after a look at Stripe's page, and unticked stays unticked", () => {
  const { tab, page } = ticked();
  now += 20 * 60_000;
  const back = load(tab);
  assert.deepEqual([back.cart().cart, back.cart().expressPicked], [[TEE], true]);
  back.cart().pickExpress(false);
  assert.equal(back.cart().expressPicked, false);
  assert.equal(load(tab).cart().expressPicked, false);
  // The page as it was left, brought back whole by the browser, agrees.
  page.say("pageshow", { persisted: true });
  assert.equal(page.cart().expressPicked, false);
});

test("a later visit in the same tab starts without Express, though the cart is still there", () => {
  const { tab, page } = ticked();
  now += EXPRESS_KEPT_MS;
  const later = load(tab);
  assert.deepEqual([later.cart().cart, later.cart().expressPicked], [[TEE], false]);
  page.say("pageshow", { persisted: true });
  assert.equal(page.cart().expressPicked, false);
});

test("an emptied cart forgets Express, on the page and for the next one", () => {
  const { tab, page } = ticked();
  page.cart().removeFromCart(TEE.id);
  assert.equal(page.cart().expressPicked, false);
  page.cart().addToCart(HOODIE);
  assert.equal(page.cart().expressPicked, false);
  assert.equal(load(tab).cart().expressPicked, false);
});

test("a cart emptied in another tab forgets it too, also while this tab is at Stripe", () => {
  const { tab, page } = ticked();
  const other = load(memoryStorage());
  assert.deepEqual([other.cart().cart, other.cart().expressPicked], [[TEE], false], "another tab never has it ticked");
  other.cart().removeFromCart(TEE.id);
  page.say("storage");
  assert.equal(page.cart().expressPicked, false);

  page.cart().addToCart(TEE);
  page.cart().pickExpress(true);
  other.say("storage");
  other.cart().removeFromCart(TEE.id);
  assert.equal(load(tab).cart().expressPicked, false);
  other.cart().addToCart(HOODIE);
  assert.equal(load(tab).cart().expressPicked, false);
});

test("a paid order forgets Express, also when something added in another tab stays in the cart", () => {
  const { tab, page } = ticked();
  noteCheckout("https://checkout.stripe.com/c/pay/order1234567", [TEE], () => tab);
  load(memoryStorage()).cart().addToCart(HOODIE);
  const thanks = load(tab);
  thanks.cart().clearCart("order1234567");
  assert.deepEqual([thanks.cart().cart, thanks.cart().expressPicked], [[HOODIE], false]);
  assert.equal(load(tab).cart().expressPicked, false);
  // Back to the page as it was before Stripe.
  page.say("pageshow", { persisted: true });
  assert.deepEqual([page.cart().cart, page.cart().expressPicked], [[HOODIE], false]);
});

test("where the browser refuses storage, Express can be ticked for the page alone", () => {
  const page = load(null, null);
  page.cart().addToCart(TEE);
  page.cart().pickExpress(true);
  assert.equal(page.cart().expressPicked, true);
  page.cart().pickExpress(false);
  assert.equal(page.cart().expressPicked, false);
  assert.equal(load(null).cart().expressPicked, false);
});

test("only a time within the hour counts as ticked", () => {
  const tab = memoryStorage();
  assert.equal(keptExpress(() => tab, now), false);
  keepExpress(true, () => tab, now);
  const key = "a-ok-express";
  assert.equal(tab.getItem(key), String(now));
  assert.equal(keptExpress(() => tab, now + EXPRESS_KEPT_MS - 1), true);
  // Past the hour, or the device's clock was turned back.
  for (const at of [now + EXPRESS_KEPT_MS, now - 1]) assert.equal(keptExpress(() => tab, at), false);
  for (const bad of ["", "true", "null", "NaN"]) {
    tab.setItem(key, bad);
    assert.equal(keptExpress(() => tab, now), false, bad);
  }
  for (const store of [() => null, refuse]) {
    assert.doesNotThrow(() => keepExpress(true, store, now));
    assert.equal(keptExpress(store, now), false);
  }
});
