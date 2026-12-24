import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

/*
 * On a phone, people press Back to close a panel. With the cart open that left it open and changed the page behind
 * it, and with the game open it closed the game but left the page too (24 December 2026).
 *
 * app/lib/back-closes.ts runs here as it is, in a stand-in for a browser tab. As in a real one, history.back() only
 * asks: the step back is taken a moment later (`settle`), and whatever is pressed meanwhile comes first.
 */

type Entry = { page: string; state: Record<string, unknown> | null };
type Press = { button: number; target: { closest: () => Link | null }; preventDefault: () => void; stopPropagation: () => void };
type Link = { target: string; hasAttribute: () => boolean; click: () => void };
type Panel = { open: boolean; set: (open: boolean) => void };

let entries: Entry[];
let at: number;
let asked: Array<() => void>;
let timers: Array<() => void>;
let listeners: Array<{ type: string; hear: (event?: unknown) => void }>;
let draw: Array<() => void>;
let back: { useBackCloses: (name: string, open: boolean, setOpen: (open: boolean) => void) => void; leavePanelStep: (goOn?: () => void) => void };

const say = (type: string, event?: unknown) => {
  for (const { hear } of listeners.filter((listener) => listener.type === type)) hear(event);
  draw.forEach((run) => run());
};
const windowStandIn = {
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
  addEventListener: (type: string, hear: () => void) => void listeners.push({ type, hear }),
  removeEventListener: (type: string, hear: () => void) => {
    listeners = listeners.filter((listener) => listener.type !== type || listener.hear !== hear);
  },
  setTimeout: (run: () => void) => timers.push(run),
  clearTimeout: (timer: number) => void delete timers[timer - 1],
};

/** The shopper's own Back (-1) or Forward (1). */
function go(step: number) {
  assert.ok(entries[at + step], "there is a page that way");
  at += step;
  say("popstate");
}
/** The browser gets round to the steps back it was asked for. */
const settle = () => {
  while (asked.length) asked.shift()!();
};

/** A document of the shop, with its cart and game; `load` again for a reload. */
function load() {
  listeners = [];
  draw = [];
  asked = [];
  timers = [];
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

/** Presses a link: the window hears of it first, then the page, which opens it as Next.js does. */
function press(page: string, { button = 0, target = "" } = {}) {
  const link: Link = { target, hasAttribute: () => false, click: () => press(page) };
  let held = false;
  const event: Press = { button, target: { closest: () => link }, preventDefault: () => (held = true), stopPropagation: () => {} };
  say("click", event);
  if (!held && !target) windowStandIn.history.pushState({ __NA: true }, "", page);
  return held;
}

const LIST = "/products";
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
  let left: string[] | null = null;
  shop.cart.set(false);
  back.leavePanelStep(() => (left = [here(), ...behind()]));
  assert.equal(left, null, "not before the step back is taken: the two would race");
  settle();
  assert.deepEqual(left, [TEE, LIST]);
  back.leavePanelStep(() => (left = ["at once"]));
  assert.deepEqual(left, ["at once"], "with no panel open");
});

test("Checkout still leaves if the browser never answers", () => {
  shop.cart.set(true);
  let left = 0;
  back.leavePanelStep(() => (left += 1));
  asked = [];
  timers.forEach((run) => run());
  assert.equal(left, 1);
  assert.equal(press("/"), false, "and links aren't held for ever");
});

test("a page loaded again with the cart open opens it again, and Back closes it", () => {
  shop.cart.set(true);
  shop = load();
  assert.deepEqual([shop.cart.open, shop.game.open], [true, false]);
  go(-1);
  assert.deepEqual([shop.cart.open, here(), behind()], [false, TEE, [LIST]]);
});

test("the cart and the game use it, and Checkout goes through it", () => {
  const read = (file: string) => readFileSync(file, "utf8");
  assert.match(read("app/components/cart/CartProvider.tsx"), /useBackCloses\('cart', isOpen, setIsOpen\);/);
  assert.match(read("app/components/game/GameModal.tsx"), /useBackCloses\("game", open, setOpen\);/);
  const drawer = read("app/components/cart/CartDrawer.tsx");
  assert.match(drawer, /leavePanelStep\(\(\) => \{\s+window\.location\.href = url;\s+\}\);/);
  assert.equal(drawer.match(/window\.location\.href = /g)?.length, 1);
});
