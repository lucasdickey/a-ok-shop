import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import ts from "typescript";

/*
 * On a phone, people press Back to close a panel. With the cart open that left it open and changed the page behind
 * it, and with the game open it closed the game but left the page too (24 December 2026).
 *
 * app/lib/back-closes.ts runs here as it is, in a stand-in for a browser tab. As in a real one, history.back() only
 * asks: the step back is taken a moment later (`settle`), and whatever is pressed meanwhile comes first. Another
 * page takes its time too (`arrive`), and a step back or forward taken before it is there calls it off.
 */

type Entry = { page: string; state: Record<string, unknown> | null };
type Press = { button: number; target: { closest: () => Link | null }; preventDefault: () => void; stopPropagation: () => void };
type Link = Pick<URL, "protocol" | "origin" | "pathname" | "search"> & { target: string; hasAttribute: () => boolean; click: () => void };
type Panel = { open: boolean; set: (open: boolean) => void };

let entries: Entry[];
let at: number;
let asked: Array<() => void>;
let timers: Array<() => void>;
let listeners: Array<{ type: string; hear: (event?: unknown) => void }>;
let draw: Array<() => void>;
/** The page on its way, and where it is let in: a page of the shop by Next.js, any other by the browser. */
let coming: { page: string; inShop: boolean } | null;
let back: {
  useBackCloses: (name: string, open: boolean, setOpen: (open: boolean) => void) => void;
  goAway: (url: string) => void;
  goInShop: (path: string, open: (path: string) => void) => void;
};

const say = (type: string, event?: unknown) => {
  for (const { hear } of listeners.filter((listener) => listener.type === type)) hear(event);
  draw.forEach((run) => run());
};
const SHOP = "https://a-ok.ai";
const windowStandIn = {
  location: {
    get href() {
      return new URL(entries[at].page, SHOP).href;
    },
    set href(page: string) {
      coming = { page, inShop: false };
    },
    get origin() {
      return SHOP;
    },
    get pathname() {
      return new URL(entries[at].page, SHOP).pathname;
    },
    get search() {
      return new URL(entries[at].page, SHOP).search;
    },
  },
  history: {
    get state() {
      return entries[at].state;
    },
    pushState(state: Entry["state"], _title: string, url?: string) {
      entries = [...entries.slice(0, at + 1), { page: url ?? entries[at].page, state }];
      at += 1;
    },
    replaceState(state: Entry["state"]) {
      entries[at] = { ...entries[at], state };
    },
    back: () => void asked.push(() => go(-1)),
  },
  addEventListener: (type: string, hear: () => void, down = false) => void listeners.push({ type: down ? type + " down" : type, hear }),
  removeEventListener: (type: string, hear: () => void) => {
    listeners = listeners.filter((listener) => !listener.type.startsWith(type) || listener.hear !== hear);
  },
  setTimeout: (run: () => void) => timers.push(run),
  clearTimeout: (timer: number) => void delete timers[timer - 1],
};

/** The shopper's own Back (-1) or Forward (1). */
function go(step: number) {
  assert.ok(entries[at + step], "there is a page that way");
  at += step;
  coming = null;
  say("popstate");
}
/** The browser gets round to the steps back it was asked for. */
const settle = () => {
  while (asked.length) asked.shift()!();
};

/** The page on its way is there. False when it was called off. */
function arrive() {
  if (!coming) return false;
  const { page, inShop } = coming;
  coming = null;
  windowStandIn.history.pushState(inShop ? { __NA: true } : null, "", page);
  if (inShop) draw.forEach((run) => run());
  return true;
}

/** A document of the shop, with its cart and game; `load` again for a reload. */
function load() {
  listeners = [];
  draw = [];
  asked = [];
  timers = [];
  coming = null;
  let slots: any[] = [];
  let next = 0;
  let effects: Array<() => void> = [];
  const react = {
    useRef(current: unknown) {
      return (slots[next++] ??= { current });
    },
    useEffect(run: () => void, deps: unknown[]) {
      const held = (slots[next++] ??= {});
      if (held.deps && deps.every((dep, i) => Object.is(dep, held.deps[i]))) return;
      held.deps = deps;
      effects.push(run);
    },
  };
  const { outputText } = ts.transpileModule(readFileSync("app/lib/back-closes.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {} as typeof back;
  new Function("require", "exports", "window", outputText)(() => react, exports, windowStandIn);
  back = exports;
  const panel = (name: string): Panel => {
    const mine: any[] = [];
    const setOpen = (open: boolean) => void (it.open = open);
    const render = () => {
      for (let was: boolean | null = null; was !== it.open; ) {
        was = it.open;
        [slots, next, effects] = [mine, 0, []];
        back.useBackCloses(name, it.open, setOpen);
        effects.forEach((run) => run());
      }
    };
    const it: Panel = { open: false, set: (open) => (setOpen(open), render()) };
    draw.push(render);
    render();
    return it;
  };
  return { cart: panel("cart"), game: panel("game") };
}

/**
 * Presses a link: the window hears of it first, then the page, which has Next.js open it, then the window again.
 * With `slow`, the link's page takes its time.
 */
function press(page: string, { button = 0, target = "", slow = false } = {}) {
  const { protocol, origin, pathname, search } = new URL(page, SHOP);
  const link: Link = { protocol, origin, pathname, search, target, hasAttribute: () => false, click: () => press(page, { slow }) };
  let held = false;
  const event: Press = { button, target: { closest: () => link }, preventDefault: () => {}, stopPropagation: () => (held = true) };
  say("click down", event);
  if (held) return true;
  if (!button && !target) {
    coming = { page, inShop: true };
    if (!slow) arrive();
  }
  say("click", event);
  return false;
}

const LIST = "/products";
const STRIPE = "https://checkout.stripe.com/c/pay/1";
const TEE = "/products/a-ok-world-model-tee";
let shop: ReturnType<typeof load>;
const here = () => entries[at].page;
/** The pages Back would go through from here, the nearest first. */
const behind = () => entries.slice(0, at).map(({ page }) => page).reverse();

beforeEach(() => {
  entries = [LIST, TEE].map((page) => ({ page, state: { __NA: true, aokShown: page } }));
  at = 1;
  shop = load();
});

for (const name of ["cart", "game"] as const) {
  test(`Back closes the open ${name} and stays on the page; Back again leaves it; Forward opens it again`, () => {
    shop[name].set(true);
    go(-1);
    assert.deepEqual([shop[name].open, here(), behind()], [false, TEE, [LIST]]);
    go(1);
    assert.deepEqual([shop[name].open, here()], [true, TEE]);
    go(-1);
    go(-1);
    assert.deepEqual([shop[name].open, here()], [false, LIST]);
  });
}

test("a cart closed any other way leaves nothing to press Back through, however often", () => {
  for (let i = 0; i < 20; i++) {
    shop.cart.set(true);
    shop.cart.set(false);
    settle();
  }
  assert.deepEqual([shop.cart.open, here(), behind()], [false, TEE, [LIST]]);
  assert.ok(entries.length <= 3, "at most the one step that Forward opens the cart with");
});

test("presses faster than the browser steps back leave the cart as last pressed, with one step or none", () => {
  for (const presses of [2, 3, 4, 5]) {
    const open = shop.cart.open;
    for (let i = 0; i < presses; i++) shop.cart.set(!shop.cart.open);
    settle();
    assert.equal(shop.cart.open, presses % 2 ? !open : open, `${presses} presses`);
    assert.deepEqual(behind(), shop.cart.open ? [TEE, LIST] : [LIST], `${presses} presses`);
  }
});

test("the panel's step keeps what Next.js and the page noted, so its color and size stay", () => {
  shop.cart.set(true);
  assert.deepEqual(entries[at].state, { __NA: true, aokShown: TEE, aokPanel: "cart" });
  assert.deepEqual(entries[at - 1].state, { __NA: true, aokShown: TEE });
});

test("a link pressed in the open cart goes where it did, and Back from there is the page itself", () => {
  shop.cart.set(true);
  assert.equal(press("/products/a-ok-cap"), true, "held until the cart's step is out");
  settle();
  assert.deepEqual([shop.cart.open, here(), behind()], [false, "/products/a-ok-cap", [TEE, LIST]]);
});

test("so does a link beside the cart, whose press closed the cart a moment before", () => {
  shop.cart.set(true);
  shop.cart.set(false);
  press("/");
  settle();
  assert.deepEqual([here(), behind()], ["/", [TEE, LIST]]);
});

test("a link for a new tab, and any link while nothing is open, is left alone", () => {
  assert.equal(press("/"), false);
  shop.cart.set(true);
  assert.equal(press("/", { target: "_blank" }), false);
  assert.equal(press("/", { button: 1 }), false);
});

test("Checkout leaves from the page itself, so Back from Stripe finds it as before", () => {
  shop.cart.set(true);
  shop.cart.set(false);
  back.goAway(STRIPE);
  assert.equal(coming, null, "not before the step back is taken: the two would race");
  settle();
  assert.equal(arrive(), true);
  assert.deepEqual([here(), behind()], [STRIPE, [TEE, LIST]]);
});

test("with nothing open, Checkout leaves at once", () => {
  back.goAway(STRIPE);
  assert.equal(coming?.page, STRIPE);
});

/** What a shopper may do while a page is on its way: none of it may take a step back, or the browser drops the page. */
const MEANWHILE: Array<[string, () => void]> = (["cart", "game"] as const).flatMap((name) => [
  [`the ${name} opened and closed`, () => [true, false].forEach((open) => (shop[name].set(open), settle()))],
  [`the ${name} opened and closed twice, at once`, () => [true, false, true, false].forEach((open) => shop[name].set(open))],
  [`the ${name} opened and left open`, () => shop[name].set(true)],
]);

for (const [what, doIt] of MEANWHILE) {
  test(`Stripe's page still comes with ${what} while it loads, and Back from it finds the page`, () => {
    shop.cart.set(true);
    shop.cart.set(false);
    back.goAway(STRIPE);
    settle();
    doIt();
    settle();
    assert.equal(arrive(), true, "the browser wasn't called off");
    assert.deepEqual([here(), behind()], [STRIPE, [TEE, LIST]]);
  });

  test(`a pressed link's page still comes with ${what} while it loads, and Back from it finds the page`, () => {
    press("/products/a-ok-cap", { slow: true });
    doIt();
    settle();
    assert.equal(arrive(), true, "Next.js wasn't called off");
    assert.deepEqual([here(), behind()], ["/products/a-ok-cap", [TEE, LIST]]);
  });
}

test("so it does with the cart opened before Checkout or the gift card's buttons get Stripe's address", () => {
  shop.cart.set(true);
  back.goAway(STRIPE);
  settle();
  shop.cart.set(false);
  settle();
  assert.equal(arrive(), true);
  assert.deepEqual([here(), behind()], [STRIPE, [TEE, LIST]]);
});

test("a color picked, or another link pressed, while Stripe's page loads doesn't let the cart call it off", () => {
  back.goAway(STRIPE);
  entries[at].page = `${TEE}?color=Black`;
  coming = { page: STRIPE, inShop: false };
  press(TEE, { button: 1 });
  shop.cart.set(true);
  shop.cart.set(false);
  settle();
  assert.equal(arrive(), true);
});

test("a color picked while a link's page loads doesn't let the cart call it off", () => {
  press("/products/a-ok-cap", { slow: true });
  entries[at].page = `${TEE}?color=Black`;
  shop.cart.set(true);
  shop.cart.set(false);
  settle();
  assert.equal(arrive(), true);
});

test("a link pressed in the open cart isn't called off by opening it again", () => {
  shop.cart.set(true);
  press("/products/a-ok-cap", { slow: true });
  settle();
  shop.cart.set(true);
  shop.cart.set(false);
  settle();
  assert.equal(arrive(), true);
  assert.deepEqual([here(), behind()], ["/products/a-ok-cap", [TEE, LIST]]);
});

test("a page the shop opens for an agent isn't called off, and leaves no step of the cart's behind", () => {
  shop.cart.set(true);
  back.goInShop("/products/a-ok-cap", (page) => (coming = { page, inShop: true }));
  settle();
  shop.cart.set(false);
  shop.cart.set(true);
  shop.cart.set(false);
  settle();
  assert.equal(arrive(), true);
  assert.deepEqual([here(), behind()], ["/products/a-ok-cap", [TEE, LIST]]);
});

/** Back closes the cart here, and stays. */
function closesWithBack(why: string) {
  const page = here();
  shop.cart.set(true);
  go(-1);
  assert.deepEqual([shop.cart.open, here()], [false, page], why);
}

test("once a page is shown, Back closes the cart again", () => {
  press("/products/a-ok-cap", { slow: true });
  arrive();
  closesWithBack("on a link's page");
  entries[at].page += "?color=Black";
  closesWithBack("with a color picked there");
  press("/products/a-ok-cap");
  closesWithBack("after a link to the page itself");
  press("mailto:hello@a-ok.ai", { slow: true });
  closesWithBack("after a mail link");
  press("/", { slow: true });
  go(-1);
  closesWithBack("after Back called a link off");
  back.goAway(STRIPE);
  arrive();
  at -= 1;
  say("pageshow", { persisted: true });
  closesWithBack("on the page Stripe's Back shows as it was left");
});

test("so it does in the shop's list, where a link changes only the ?query", () => {
  go(-1);
  press("/products?category=caps", { slow: true });
  shop.cart.set(true);
  shop.cart.set(false);
  settle();
  assert.equal(arrive(), true, "not called off");
  closesWithBack("once the caps are there");
  press("/products?category=hoodies");
  closesWithBack("after a switch in place");
});

test("Checkout still leaves if the browser never answers", () => {
  shop.cart.set(true);
  back.goAway(STRIPE);
  asked = [];
  timers.forEach((run) => run());
  assert.equal(coming?.page, STRIPE);
  assert.equal(press("/"), false, "and links aren't held for ever");
});

test("a page loaded again with the cart open opens it again, and Back closes it", () => {
  shop.cart.set(true);
  shop = load();
  assert.deepEqual([shop.cart.open, shop.game.open], [true, false]);
  go(-1);
  assert.deepEqual([shop.cart.open, here(), behind()], [false, TEE, [LIST]]);
});

test("the cart and the game use it, and every way out of the shop's app goes through it", () => {
  const read = (file: string) => readFileSync(file, "utf8");
  assert.match(read("app/components/cart/CartProvider.tsx"), /useBackCloses\('cart', isOpen, setIsOpen\);/);
  assert.match(read("app/components/game/GameModal.tsx"), /useBackCloses\("game", open, setOpen\);/);
  const files = (readdirSync("app", { recursive: true }) as string[]).filter((file) => /\.(tsx?|js)$/.test(file));
  assert.ok(files.length > 100);
  const ways = (way: RegExp) => files.filter((file) => way.test(read(`app/${file}`))).sort();
  assert.deepEqual(ways(/goAway\(/), [
    "components/WebMcpTools.tsx",
    "components/cart/CartDrawer.tsx",
    "gift-card/BuyGiftCard.tsx",
    "lib/back-closes.ts",
    "monthly-deals/page.tsx",
  ]);
  // keep-server-page.ts loads a pressed link's address in full, after a script file of the shop's was lost.
  assert.deepEqual(ways(/location\.(assign|replace)\(|location(\.href)? = /), ["lib/back-closes.ts", "lib/keep-server-page.ts"]);
  // ProductLink.tsx is a link; the press on it is noted.
  assert.deepEqual(ways(/router\.(push|replace)\(/), ["components/WebMcpTools.tsx", "components/product/ProductLink.tsx"]);
  assert.match(read("app/components/WebMcpTools.tsx"), /goInShop\(path, \(to\) => live\.current\.router\.push\(to\)\);/);
});
