import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import type { CartItem } from "@/app/components/cart/CartProvider";
import { firstOpening } from "@/app/lib/order-receipt";
import { forgetSavedCart, noteCheckout, sharedCart, type DeviceStorage } from "@/app/lib/saved-cart";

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

const add = (item: CartItem) => (cart: CartItem[]) => [...cart, item];
const remove = (id: string) => (cart: CartItem[]) => cart.filter((item) => item.id !== id);
const CAP: CartItem = { id: "cap", title: "A-OK Cap", price: 36, quantity: 1, image: "/cap.webp", variantId: "v2" };

test("a browser that stores data gets its cart back, and an unreadable copy is no cart", () => {
  const storage = memoryStorage();
  assert.deepEqual(sharedCart(() => storage).catchUp(), []);
  sharedCart(() => storage).change(add(TEE));
  assert.deepEqual(sharedCart(() => storage).catchUp(), [TEE]);
  forgetSavedCart(() => storage);
  assert.equal(storage.getItem("cart"), null);
  // "null" is readable JSON but no cart, and would break every page as one.
  for (const bad of ["null", "{}", "7", "[oops"]) {
    storage.setItem("cart", bad);
    const cart = sharedCart(() => storage);
    assert.deepEqual(cart.catchUp(), [], bad);
    assert.deepEqual(cart.change(add(TEE)), [TEE], bad);
    assert.deepEqual(sharedCart(() => storage).catchUp(), [TEE], bad);
  }
});

test("a store that refuses everything, only some calls, or isn't there keeps the cart on the page, with no error", () => {
  const kept = (storage: ReturnType<typeof memoryStorage>) => () => storage;
  const stores: Record<string, DeviceStorage> = {
    missing: () => null,
    // As with cookies blocked: it can't even be named.
    unnamed: refuse,
    blocked: kept({ getItem: refuse, setItem: refuse, removeItem: refuse }),
    full: kept({ ...memoryStorage(), setItem: refuse }),
    "refuses reads": kept({ ...memoryStorage(), getItem: refuse }),
    "forgets what it is given": kept({ ...memoryStorage(), getItem: () => null }),
    "refuses removal": kept({ ...memoryStorage(), getItem: () => "null", removeItem: refuse }),
  };
  for (const [name, storage] of Object.entries(stores)) {
    const cart = sharedCart(storage);
    assert.deepEqual(cart.catchUp(), [], name);
    assert.deepEqual(cart.change(add(TEE)), [TEE], name);
    // Looking again, as when the tab comes back into view, doesn't empty it, and a second item joins the first.
    assert.deepEqual(cart.catchUp(), [TEE], name);
    assert.deepEqual(cart.change(add(CAP)), [TEE, CAP], name);
    // The thank-you page: it opens, and the paid cart is emptied.
    assert.doesNotThrow(() => forgetSavedCart(storage), name);
    assert.equal(firstOpening("order1", storage), true, name);
    assert.deepEqual(cart.paid("order1", storage), [], name);
    assert.deepEqual(cart.catchUp(), [], name);
  }
});

test("a store that fills up keeps the cart on the page ahead of its old copy", () => {
  const storage = memoryStorage();
  sharedCart(() => storage).change(add(TEE));
  const cart = sharedCart(() => ({ ...storage, setItem: refuse }));
  assert.deepEqual(cart.change(add(CAP)), [TEE, CAP]);
  assert.deepEqual(cart.catchUp(), [TEE, CAP]);
  assert.deepEqual(cart.change(remove("tee-l")), [CAP]);
});

/*
 * Several tabs of one browser. Until 23 December 2026 each tab read the saved cart once and later saved its own
 * over it: a shirt added in another tab was lost, and a tab left open after paying could pay again.
 */
function browser() {
  const store = memoryStorage();
  const wins: EventTarget[] = [];
  const waiting: Array<() => void> = [];
  let saves = 0;
  let orders = 0;
  /** Opens a tab. `asleep` tabs get no word from the others, as on a phone, until `wake`; `unread` ones haven't read the cart. */
  const open = ({ asleep = false, unread = false } = {}) => {
    const win = new EventTarget();
    const doc = new EventTarget();
    // The browser tells every tab but the one that saved, and only of a real change.
    const tell = (key: string, before: string | null) => {
      if (store.getItem(key) === before) return;
      saves += 1;
      for (const other of wins) if (other !== win) waiting.push(() => other.dispatchEvent(new Event("storage")));
    };
    const storage = () => ({
      getItem: store.getItem,
      setItem: (key: string, value: string) => { const before = store.getItem(key); store.setItem(key, value); tell(key, before); },
      removeItem: (key: string) => { const before = store.getItem(key); store.removeItem(key); tell(key, before); },
    });
    const cart = sharedCart(storage);
    // Each tab has a sessionStorage of its own, which outlives the pages it shows.
    const own = memoryStorage();
    const tab = {
      shown: unread ? [] : cart.catchUp(),
      change: (update: (cart: CartItem[]) => CartItem[]) => { tab.shown = cart.change(update); },
      wake: (event: "visibilitychange" | "pageshow") => (event === "pageshow" ? win : doc).dispatchEvent(new Event(event)),
      /** Checkout, with the cart this tab shows: the order's number on Stripe's page. */
      checkout: () => {
        orders += 1;
        const id = `cs_live_a1${String(orders).padStart(20, "0")}`;
        noteCheckout(`https://checkout.stripe.com/c/pay/${id}#fidkdWxOYHwnPyd1blpxYHZxWjA0`, tab.shown, () => own);
        return id.slice(-12);
      },
      /** The thank-you page (app/checkout/success/page.tsx). */
      paid: (order: string) => {
        if (firstOpening(order, storage)) tab.shown = cart.paid(order, () => own);
      },
    };
    cart.watch(win, doc, (now) => { tab.shown = now; });
    if (!asleep) wins.push(win);
    return tab;
  };
  /** Delivers the browser's messages, and any they lead to; tabs that answer each other for ever fail here. */
  const settle = () => {
    for (let sent = 0; waiting.length > 0; sent += 1) {
      assert.ok(sent < 100, "the tabs keep answering each other");
      waiting.shift()!();
    }
  };
  return { open, settle, saves: () => saves };
}
const ids = (tab: { shown: CartItem[] }) => tab.shown.map((item) => item.id);

test("two tabs that each add an item keep both, and show each other's changes", () => {
  const { open, settle, saves } = browser();
  const [one, two] = [open(), open()];
  one.change(add(TEE));
  // Before the browser has told the second tab.
  two.change(add(CAP));
  settle();
  assert.deepEqual(ids(one), ["tee-l", "cap"]);
  assert.deepEqual(ids(two), ["tee-l", "cap"]);
  one.change((cart) => cart.map((item) => (item.id === "cap" ? { ...item, quantity: 3 } : item)));
  settle();
  assert.equal(two.shown[1].quantity, 3);
  two.change(remove("tee-l"));
  settle();
  assert.deepEqual(ids(one), ["cap"]);
  // One save for each change: taking over another tab's cart saves nothing.
  assert.equal(saves(), 4);
});

test("a tab the browser put to sleep catches up when it comes back, or at its next change", () => {
  const { open } = browser();
  const awake = open();
  const [seen, back, changed] = [open({ asleep: true }), open({ asleep: true }), open({ asleep: true })];
  awake.change(add(TEE));
  seen.wake("visibilitychange");
  back.wake("pageshow");
  changed.change(add(CAP));
  assert.deepEqual([ids(seen), ids(back), ids(changed)], [["tee-l"], ["tee-l"], ["tee-l", "cap"]]);
});

test("a change made before the page has read the saved cart joins it", () => {
  const storage = memoryStorage();
  sharedCart(() => storage).change(add(TEE));
  const loading = sharedCart(() => storage);
  loading.change(add(CAP));
  assert.deepEqual(loading.catchUp().map((item) => item.id), ["tee-l", "cap"]);
});

// The thank-you page may empty the cart before the cart has read the saved copy, or after.
for (const unread of [true, false]) test(`paying in one tab empties the others, and a cart filled again stays (cart ${unread ? "not yet " : ""}read)`, () => {
  const { open, settle } = browser();
  const [other, asleep] = [open(), open({ asleep: true })];
  other.change(add(TEE));
  settle();
  asleep.wake("visibilitychange");
  const paying = open({ unread });
  paying.paid("order1");
  settle();
  asleep.wake("visibilitychange");
  assert.deepEqual([ids(paying), ids(other), ids(asleep)], [[], [], []]);
  other.change(add(CAP));
  settle();
  // The buyer opens the thank-you page again to look up the order.
  paying.paid("order1");
  settle();
  assert.deepEqual([ids(paying), ids(other)], [["cap"], ["cap"]]);
});

/*
 * Paying takes out only what was in the order. Until 23 December 2026 a shirt added in a second tab, while the
 * payment page was open in the first, left the cart with the paid one.
 */
const HOODIE: CartItem = { id: "deal-m", title: "Deal hoodie - M", price: 55, quantity: 1, image: "/deal.webp", variantId: "deal-M-Black", size: "M", color: "Black" };
/** A tab with the tee at Stripe, and a second tab open beside it. */
function atPayment() {
  const shop = browser();
  const [paying, other] = [shop.open(), shop.open()];
  paying.change(add(TEE));
  shop.settle();
  return { ...shop, paying, other, order: paying.checkout() };
}

test("a shirt added in another tab while the payment page is open stays, in every tab, and the paid one goes", () => {
  const { open, settle, paying, other, order } = atPayment();
  other.change(add(CAP));
  settle();
  paying.paid(order);
  settle();
  assert.deepEqual([ids(paying), ids(other), ids(open())], [["cap"], ["cap"], ["cap"]]);
  // The thank-you page opened again, by Back or a bookmark, takes nothing more, even the same tee bought again.
  other.change(add(TEE));
  settle();
  paying.paid(order);
  settle();
  assert.deepEqual([ids(paying), ids(other)], [["cap", "tee-l"], ["cap", "tee-l"]]);
});

test("a paid shirt goes whole when it was added again, or its number raised, while the payment page was open", () => {
  const { settle, paying, other, order } = atPayment();
  other.change((cart) => cart.map((item) => ({ ...item, quantity: 3 })));
  // The same tee on a line of its own, as a size changed in the cart leaves it, and a size that wasn't in the order.
  other.change(add({ ...TEE, id: "tee-old" }));
  other.change(add({ ...TEE, id: "tee-m", size: "M" }));
  settle();
  paying.paid(order);
  settle();
  assert.deepEqual([ids(paying), ids(other)], [["tee-m"], ["tee-m"]]);
});

test("with two payment pages opened one after the other, paying either leaves nothing paid for", () => {
  for (const pay of ["first", "second"]) {
    const { settle, paying, other, order } = atPayment();
    // Back to the shop: the tee goes, a cap comes, and Checkout again. Then the tee is added once more.
    paying.change(() => [CAP]);
    const second = paying.checkout();
    settle();
    other.change(add(TEE));
    settle();
    paying.paid(pay === "first" ? order : second);
    settle();
    // The tab's note is of the second: paying the first empties the cart.
    assert.deepEqual([ids(paying), ids(other)], pay === "first" ? [[], []] : [["tee-l"], ["tee-l"]], pay);
  }
});

test("two tabs that each have a payment page open take out their own order, and each only once", () => {
  const { settle, paying, other, order } = atPayment();
  other.change(() => [CAP]);
  settle();
  const cap = other.checkout();
  other.change(() => [TEE, CAP, HOODIE]);
  settle();
  paying.paid(order);
  settle();
  assert.deepEqual([ids(paying), ids(other)], [["cap", "deal-m"], ["cap", "deal-m"]]);
  other.paid(cap);
  settle();
  assert.deepEqual([ids(paying), ids(other)], [["deal-m"], ["deal-m"]]);
});

test("an order this tab has no note of empties the cart: paid in another tab, days later, or with a broken note", () => {
  const { open, settle, paying, other, order } = atPayment();
  other.change(add(CAP));
  settle();
  // The link opened in a tab that never saw the checkout.
  open().paid(order);
  settle();
  assert.deepEqual([ids(paying), ids(other)], [[], []]);
  const notes: DeviceStorage[] = [
    () => null,
    refuse,
    ...["null", "{}", "7", "[oops", '{"order":"order1234567"}', '{"order":"order7654321","shirts":[]}'].map((note) => () => ({ ...memoryStorage(), getItem: () => note })),
  ];
  for (const note of notes) {
    const storage = memoryStorage();
    const cart = sharedCart(() => storage);
    cart.change(add(TEE));
    assert.doesNotThrow(() => noteCheckout("https://checkout.stripe.com/c/pay/order1234567", [TEE], note));
    assert.deepEqual(cart.paid("order1234567", note), []);
    assert.deepEqual(sharedCart(() => storage).catchUp(), []);
  }
});

test("a full store never keeps a paid shirt: its old copy goes even if the new one is refused", () => {
  const storage = memoryStorage();
  const own = memoryStorage();
  sharedCart(() => storage).change(() => [TEE, CAP]);
  noteCheckout("https://checkout.stripe.com/c/pay/order1234567", [TEE], () => own);
  const cart = sharedCart(() => ({ ...storage, setItem: refuse }));
  assert.deepEqual(cart.paid("order1234567", () => own), [CAP]);
  assert.equal(storage.getItem("cart"), null);
});

test("the cart's Checkout, the deal's included, and the agents' tool note what they sent before leaving for Stripe", () => {
  const drawer = readFileSync("app/components/cart/CartDrawer.tsx", "utf8");
  assert.match(drawer, /items: cart,[\s\S]*const \{ url \} = await response\.json\(\);\s*noteCheckout\(url, cart\);[\s\S]*window\.location\.href = url;/);
  const tools = readFileSync("app/components/WebMcpTools.tsx", "utf8");
  assert.match(tools, /items: cart,[\s\S]*if \(dryRun\) return data;[\s\S]*noteCheckout\(data\.url, cart\);[\s\S]*window\.location\.assign\(url\)/);
  const provider = readFileSync("app/components/cart/CartProvider.tsx", "utf8");
  assert.match(provider, /const tabStorage: DeviceStorage = \(\) => window\.sessionStorage;/);
  assert.match(provider, /paidOrder \? saved\.paid\(paidOrder, tabStorage\) : saved\.change\(\(\) => \[\]\)/);
  assert.match(provider, /noteCheckout: \(url, sent\) => noteCheckout\(url, sent, tabStorage\),/);
});

test("a saved copy that goes missing or turns unreadable doesn't empty an open tab", () => {
  const storage = memoryStorage();
  const cart = sharedCart(() => storage);
  cart.change(add(TEE));
  // Safari drops what a site saved after a week without a visit.
  storage.removeItem("cart");
  assert.deepEqual(cart.catchUp(), [TEE]);
  storage.setItem("cart", "{}");
  assert.deepEqual(cart.catchUp(), [TEE]);
  assert.deepEqual(cart.change(add(CAP)), [TEE, CAP]);
  assert.deepEqual(sharedCart(() => storage).catchUp(), [TEE, CAP]);
});

test("the shop's cart is the shared one: every change goes through it, and it watches the other tabs", () => {
  const provider = readFileSync("app/components/cart/CartProvider.tsx", "utf8");
  assert.match(provider, /const setCart = useCallback\(.*showCart\(saved\.change\(change\)\)/);
  assert.match(provider, /return saved\.watch\(window, document, showCart\);/);
  // Nothing else sets the page's copy: its first reading, the changes, a paid order (and the watch, above).
  assert.equal(provider.match(/\bshowCart\(/g)?.length, 3);
  assert.equal(provider.match(/\bdrawCart\(/g)?.length, 1);
});

test("pages and components name localStorage only to hand it to a guard", () => {
  const files = readdirSync("app", { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".tsx"));
  assert.ok(files.length > 50);
  for (const file of files) {
    const text = readFileSync(`app/${file}`, "utf8").replaceAll("() => window.localStorage", "");
    assert.doesNotMatch(text, /\blocalStorage\b/, file);
  }
});
