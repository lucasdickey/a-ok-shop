import { before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as jsxRuntime from "react/jsx-runtime";
import type Stripe from "stripe";
import ts from "typescript";
import { getProductByHandle } from "@/app/lib/catalog";
import { OPENING_PAUSE_MS } from "@/app/lib/cart-open";
import { standardCartTime, standardShortLine } from "@/app/lib/delivery-time";
import { MONTHLY_DEAL_HANDLE } from "@/app/lib/monthly-deal";
import { DOWNLOAD_HANDLES } from "@/app/lib/shipping";
import { createStoreCheckoutSession } from "@/app/lib/store-checkout";

/*
 * A shopper pressed Checkout, then Back while Stripe's page was loading. Chrome stayed in the shop, and the cart's
 * button said "Opening checkout…" until the page was loaded again (24 December 2026). Safari does go on to Stripe
 * after Back, and until then it fails anything the page asks the shop's server, so a quick second press must not ask.
 *
 * These tests press the shop's own buttons. Their files are compiled here and run with a stand-in for the browser's
 * window and for React's state and effects; the shop's server answers when the test says so (`answer`).
 */

type Props = Record<string, any>;
type Element = { type: unknown; props: Props };

let slots: any[];
let next: number;
let effects: Array<() => void>;
let changed: boolean;
let listeners: Array<{ type: string; hear: (event: object) => void }>;
let waiting: Array<(response: object) => void>;
let sentTo: string[];
let told: string[];
let now: number;
let draw: (props?: Props) => Element;

const useEffect = (run: () => unknown, deps?: unknown[]) => {
  const held = (slots[next++] ??= {});
  if (held.deps && deps?.every((dep, i) => Object.is(dep, held.deps[i]))) return;
  held.deps = deps;
  effects.push(() => {
    held.undo?.();
    held.undo = run();
  });
};
const react = {
  useState(first: unknown) {
    const at = next++;
    if (!(at in slots)) slots[at] = typeof first === "function" ? first() : first;
    const set = (value: unknown) => {
      const now = typeof value === "function" ? value(slots[at]) : value;
      if (!Object.is(slots[at], now)) [slots[at], changed] = [now, true];
    };
    return [slots[at], set];
  },
  useRef: (current: unknown) => (slots[next++] ??= { current }),
  useEffect,
  useLayoutEffect: useEffect,
};

const CART = [{ id: "1", title: "A-OK World Model Tee", price: 30, quantity: 1, image: "/tee.png", variantId: "1", size: "M", color: "Black" }];
const cartApi = { cart: CART as Props[], isOpen: true, openedByAdd: false, subtotal: 30, setSaving: { cents: 0 }, added: null, closeCart() {}, noteCheckout() {}, takeLinesNow() {}, expressPicked: false, pickExpress: (picked: boolean) => void (cartApi.expressPicked = picked) };
const windowStandIn = {
  innerWidth: 1280,
  location: {
    pathname: "/products/a-ok-world-model-tee",
    set href(url: string) {
      sentTo.push(url);
    },
  },
  addEventListener: (type: string, hear: () => void) => void listeners.push({ type, hear }),
  removeEventListener: () => {},
};
const documentStandIn = {
  body: { style: {} as Record<string, string> },
  // A desktop window, with a scrollbar 15 wide while the page scrolls.
  documentElement: {
    get clientWidth() {
      return documentStandIn.body.style.overflow === "hidden" ? 1280 : 1265;
    },
  },
  querySelector: () => null,
  addEventListener: (type: string, hear: () => void) => void listeners.push({ type, hear }),
  removeEventListener() {},
};

const DRAWER = "app/components/cart/CartDrawer.tsx";
const GIFT_CARDS = "app/gift-card/BuyGiftCard.tsx";
const code = new Map<string, string>();
const real: Record<string, any> = { react, "react/jsx-runtime": jsxRuntime };
before(async () => {
  for (const file of [DRAWER, GIFT_CARDS]) {
    const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    });
    code.set(file, outputText);
    // The shop's libraries are real; other components are their names.
    for (const [, name] of Array.from(outputText.matchAll(/require\("([^"]+)"\)/g))) {
      real[name] ??= name.startsWith("@/app/lib/")
        ? await import(name)
        : { __esModule: true, default: name.split("/").pop(), useCart: () => cartApi, loadVisitorCountry: async () => null };
    }
  }
});

const settle = () => {
  let shown: Element;
  do {
    [next, effects, changed] = [0, [], false];
    shown = draw();
    effects.forEach((run) => run());
  } while (changed);
  return shown;
};
const nodes = (node: any): Element[] =>
  Array.isArray(node) ? node.flatMap(nodes) : node?.props ? [node, ...nodes(node.props.children)] : [];
const text = (node: any): string =>
  Array.isArray(node) ? node.map(text).join("") : node?.props ? text(node.props.children) : typeof node === "string" ? node : "";
const button = () => nodes(settle()).find((e) => e.type === "button" && /^(Checkout|Opening checkout…)/.test(text(e)))!;
/** The button's words, without the total that a phone held sideways shows after "Checkout". */
const says = () => text(button()).replace(/( \$[\d.]+)?\s*↗$/, "");

const press = () => void button().props.onClick();
const say = (type: string, event = {}) => listeners.filter((listener) => listener.type === type).forEach(({ hear }) => hear(event));
/** The shop's server answers the oldest question it was asked. */
async function answer(response: object) {
  waiting.shift()!(response);
  await new Promise(setImmediate);
}
const STRIPE = "https://checkout.stripe.com/c/pay/1";
const opens = (url: string) => ({ ok: true, json: async () => ({ url }) });
const OPENS = opens(STRIPE);

/** Opens a page with this component on it. */
function open(file: string) {
  [slots, listeners, waiting, sentTo, told, now, cartApi.cart] = [[], [], [], [], [], 0, CART];
  Object.assign(cartApi, { isOpen: true, openedByAdd: false, subtotal: 30, closeCart() {}, expressPicked: false });
  documentStandIn.body.style = {};
  const exports: Record<string, any> = {};
  new Function("require", "exports", "window", "document", "fetch", "alert", "console", "Date", "performance", code.get(file)!)(
    (name: string) => real[name],
    exports,
    windowStandIn,
    documentStandIn,
    () => new Promise((resolve) => waiting.push(resolve)),
    (message: string) => told.push(message),
    { ...console, error() {} },
    { now: () => now },
    { now: () => now }
  );
  draw = exports.default;
}

beforeEach(() => {
  open(DRAWER);
  assert.equal(says(), "Checkout");
});

test("Back or Forward while Stripe's page loads frees Checkout, and the next press opens Stripe", async () => {
  press();
  await answer(OPENS);
  assert.deepEqual([says(), sentTo], ["Opening checkout…", [STRIPE]]);
  say("popstate");
  assert.equal(says(), "Checkout");
  press();
  press();
  assert.deepEqual([says(), sentTo, waiting.length], ["Opening checkout…", [STRIPE, STRIPE], 0]);
  say("popstate");
  assert.equal(says(), "Checkout");
});

test("a changed cart, or a minute gone by, asks the shop's server again", async () => {
  press();
  await answer(OPENS);
  say("popstate");
  cartApi.cart = [{ ...CART[0], quantity: 2 }];
  press();
  assert.equal(waiting.length, 1);
  await answer(opens(STRIPE + "2"));
  say("popstate");
  now += 60_000;
  press();
  assert.equal(waiting.length, 1);
  await answer(opens(STRIPE + "2"));
  assert.deepEqual(sentTo, [STRIPE, STRIPE + "2", STRIPE + "2"]);
});

test("a second press while Stripe's page is on its way asks for no second checkout", async () => {
  press();
  press();
  assert.equal(waiting.length, 1);
  await answer(OPENS);
  press();
  assert.deepEqual([waiting.length, sentTo.length], [0, 1]);
});

test("Back while the shop's server is still being asked frees nothing: Stripe's page is yet to open", async () => {
  press();
  say("popstate");
  assert.equal(says(), "Opening checkout…");
  press();
  assert.equal(waiting.length, 1);
  await answer(OPENS);
  assert.deepEqual(sentTo, [STRIPE]);
  // So it is for a later checkout, after a first one that Back called off.
  say("popstate");
  now += 60_000;
  press();
  say("popstate");
  assert.equal(says(), "Opening checkout…");
  press();
  assert.equal(waiting.length, 1);
});

test("so it is after coming back from Stripe to the page as it was left", async () => {
  press();
  await answer(OPENS);
  say("pageshow", { persisted: true });
  assert.equal(says(), "Checkout");
  press();
  say("popstate");
  assert.equal(says(), "Opening checkout…");
});

/** The line above Checkout that says why it failed. */
const problem = () => text(nodes(settle()).find((e) => e.props.role === "alert")!);
const refuses = (body: object) => ({ ok: false, json: async () => body });

test("a checkout the server refuses says why and frees the button, as before", async () => {
  press();
  await answer(refuses({ error: "Choose a size for A-OK World Model Tee." }));
  assert.deepEqual([says(), told.length, sentTo.length], ["Checkout", 1, 0]);
});

test("the cart itself gives the reason too, beside Checkout, for apps whose browsers hide message boxes", async () => {
  assert.equal(problem(), "", "the line is there before it has anything to say, so a screen reader hears it change");
  press();
  await answer(refuses({ error: "Choose a size for A-OK World Model Tee." }));
  assert.equal(problem(), "Choose a size for A-OK World Model Tee. Please update your cart and try again.");
  assert.deepEqual(told, [problem()]);
  // In the row that a phone held sideways keeps on screen.
  const row = nodes(settle()).find((e) => /(^| )shallow:sticky shallow:bottom-0( |$)/.test(e.props.className))!;
  assert.deepEqual(nodes(row).filter((e) => e.props.role === "alert" || e.type === "button").map((e) => e.type), ["p", "button"]);
});

test("the reason goes with the next press, or once the shopper changes the cart, but not when only a price does", async () => {
  const fail = async () => {
    press();
    assert.equal(problem(), "");
    await answer(refuses({}));
    assert.match(problem(), /^There was an error/);
  };
  await fail();
  await fail();
  cartApi.cart = [{ ...CART[0], price: 32, addedPrice: 30 }];
  assert.match(problem(), /^There was an error/);
  cartApi.cart = [{ ...CART[0], quantity: 2 }];
  assert.equal(problem(), "");
  await fail();
  press();
  await answer(OPENS);
  assert.deepEqual([problem(), sentTo], ["", [STRIPE]]);
});

test("a price that changed stays explained when the cart takes the new one; a line removed meanwhile isn't", async () => {
  const changed = { error: "The price of A-OK World Model Tee is now $32.00", lines: [{ price: 32, handle: "a-ok-world-model-tee" }] };
  cartApi.takeLinesNow = () => void (cartApi.cart = [{ ...CART[0], price: 32, addedPrice: 30 }]);
  press();
  await answer(refuses(changed));
  assert.match(problem(), /is now \$32\.00/);
  cartApi.takeLinesNow = () => {};
  press();
  cartApi.cart = [{ ...CART[0], id: "2" }];
  await answer(refuses(changed));
  assert.equal(problem(), "");
});

test("a reason that went with a change stays gone when the shopper changes back", async () => {
  press();
  await answer(refuses({}));
  assert.match(problem(), /^There was an error/);
  cartApi.cart = [{ ...CART[0], quantity: 2 }];
  assert.equal(problem(), "");
  cartApi.cart = CART;
  assert.equal(problem(), "", "+ and then −");

  // Express is offered for a shirt the shop knows.
  cartApi.cart = [{ ...CART[0], handle: "a-ok-shape-mismatch-tee" }];
  press();
  await answer(refuses({}));
  assert.match(problem(), /^There was an error/);
  const tickExpress = (checked: boolean) =>
    nodes(settle()).find((e) => e.type === "input" && e.props.type === "checkbox")!.props.onChange({ target: { checked } });
  tickExpress(true);
  assert.equal(problem(), "");
  tickExpress(false);
  assert.equal(problem(), "", "Express on and off");
});

test("a reason goes when the cart is shut; one that comes while it is shut waits for the next opening", async () => {
  const shut = (isShut: boolean) => {
    cartApi.isOpen = !isShut;
    settle();
  };
  press();
  await answer(refuses({}));
  assert.match(problem(), /^There was an error/);
  shut(true);
  shut(false);
  assert.equal(problem(), "");

  press();
  shut(true);
  await answer(refuses({}));
  shut(false);
  assert.match(problem(), /^There was an error/);
  shut(true);
  shut(false);
  assert.equal(problem(), "", "shown once");
});

/** The part of the page the cart covers, and what a press there does: whether the cart lets it through to its button. */
const layer = () => nodes(settle()).find((e) => e.props.onClickCapture)!;
function getsThrough(detail: number, timeStamp: number, [clientX, clientY] = [0, 0]) {
  let stopped = 0;
  const stop = () => void stopped++;
  layer().props.onClickCapture({ detail, timeStamp, clientX, clientY, preventDefault: stop, stopPropagation: stop });
  assert.ok(stopped === 0 || stopped === 2, "neither the button nor a checkbox's own tick");
  return stopped === 0;
}

test("a cart that an add opened ignores a double tap's second tap for a second, never a key", () => {
  [cartApi.isOpen, now] = [false, 5000];
  settle();
  Object.assign(cartApi, { isOpen: true, openedByAdd: true });
  assert.ok(nodes(layer()).some((e) => e.type === "button" && /^Checkout/.test(text(e))), "Checkout is inside");
  assert.deepEqual([4990, 5150, 5999].map((at) => getsThrough(1, at)), [false, false, false]);
  assert.deepEqual([5150, 5999].map((at) => getsThrough(0, at)), [true, true], "Enter, Space");
  assert.equal(getsThrough(1, 5000 + OPENING_PAUSE_MS), true);
  // By the press's own time, not by when a slow phone gets round to it.
  now = 9000;
  assert.equal(getsThrough(2, 5400), false);
});

test("a cart that the shopper opened takes every press at once", () => {
  [cartApi.isOpen, now] = [false, 5000];
  settle();
  cartApi.isOpen = true;
  assert.equal(getsThrough(1, 5001), true);
});

test("in an open cart, the second tap of a double tap on a suggestion's Add does nothing, wherever the new line moved things", () => {
  const ADD: [number, number] = [330, 260];
  const add = (at: number) => {
    cartApi.cart = CART;
    assert.equal(getsThrough(1, at, ADD), true, "Add itself");
    cartApi.cart = [...CART, { ...CART[0], id: "2" }];
  };
  add(5000);
  assert.deepEqual([5120, 5300, 5999].map((at) => getsThrough(1, at, [336, 251])), [false, false, false]);
  assert.equal(getsThrough(0, 5300, ADD), true, "Enter, Space");
  add(10_000);
  assert.equal(getsThrough(1, 10_200, [190, 500]), true, "Checkout, or anything else that is meant");
  add(20_000);
  assert.equal(getsThrough(1, 20_000 + OPENING_PAUSE_MS, ADD), true, "a second later");
});

test("in an open cart, quick presses that add no line all count: +, − and Remove", () => {
  assert.deepEqual([5000, 5100, 5200].map((at) => getsThrough(1, at, [120, 200])), [true, true, true]);
  cartApi.cart = [{ ...CART[0], quantity: 2 }];
  assert.equal(getsThrough(1, 5300, [120, 200]), true);
  cartApi.cart = [];
  assert.equal(getsThrough(1, 5400, [120, 200]), true);
});

test("in that second, a press beside the cart doesn't shut it, while the header stays in use", () => {
  let shut = 0;
  [cartApi.isOpen, now] = [false, 5000];
  settle();
  Object.assign(cartApi, { isOpen: true, openedByAdd: true, closeCart: () => void shut++ });
  const drawer = nodes(settle()).find((e) => e.props.id === "cart-drawer")!;
  drawer.props.ref.current = { contains: () => false, focus() {} };
  layer().props.ref.current = { contains: (target: Props) => target.beside };
  const down = (beside: boolean, timeStamp: number) => {
    shut = 0;
    say("mousedown", { detail: 1, timeStamp, target: { beside, closest: () => null } });
    return shut > 0;
  };
  assert.deepEqual([down(true, 5150), down(false, 5150), down(true, 6000)], [false, true, true]);
});

test("only an add that opens the cart starts that second", () => {
  const provider = readFileSync("app/components/cart/CartProvider.tsx", "utf8");
  assert.equal(provider.split("setOpenedByAdd(true)").length, 2);
  assert.match(provider, /if \(next === 'open'\) \{\s+openCart\(\);\s+setOpenedByAdd\(true\);/);
  assert.match(provider, /const openCart = \(\) => \{[^}]*setOpenedByAdd\(false\);/);
});

test("the gift card buttons work again after coming back from Stripe to the page as it was left", async () => {
  open(GIFT_CARDS);
  const show = draw;
  draw = () => show({ choices: [{ cents: 2500, label: "a $25 card" }] });
  const buy = () => nodes(settle()).find((e) => e.type === "button")!;
  void buy().props.onClick();
  await answer(OPENS);
  assert.deepEqual([buy().props.disabled, sentTo], [true, [STRIPE]]);
  say("pageshow", { persisted: true });
  assert.equal(buy().props.disabled, false);
});

test("the open cart keeps the scrollbar's width free, so the header doesn't shift sideways", () => {
  assert.deepEqual(documentStandIn.body.style, { paddingRight: "15px", overflow: "hidden" });
  cartApi.isOpen = false;
  settle();
  assert.deepEqual(documentStandIn.body.style, { paddingRight: "", overflow: "unset" }, "and gives it back when it closes");
});

test("the Checkout button carries the same total as the cart's TOTAL line, and drops it while Stripe's page opens", () => {
  const rows = () => nodes(settle()).filter((e) => e.type === "div" && /^TOTAL/.test(text(e)));
  assert.deepEqual(rows().map(text), ["TOTAL$39.99"]);
  assert.match(text(button()), /^Checkout \$39\.99\s*↗$/);
  cartApi.subtotal = 84;
  assert.deepEqual([rows().map(text), says(), text(button()).includes(" $84.00")], [["TOTAL$84.00"], "Checkout", true]);
  press();
  assert.match(text(button()), /^Opening checkout…\s*↗$/);
});

test("one spoken line gives the number of items and the total, and stays there while its words change", () => {
  const line = () => {
    const drawer = nodes(settle()).find((e) => e.props.id === "cart-drawer")!;
    return drawer.props.children.find((e: Element) => e.props.role === "status") as Element;
  };
  assert.equal(line().props.className, "sr-only");
  assert.equal(text(line()), "1 item in your cart. Total $39.99.");
  Object.assign(cartApi, { cart: [{ ...CART[0], quantity: 2 }], subtotal: 54 });
  assert.match(text(line()), /^2 items in your cart\. Total \$[\d.]+\.$/);
  Object.assign(cartApi, { cart: [], subtotal: 0 });
  assert.equal(text(line()), "Your cart is empty.");
});

test("with two shirts in the cart, each line's buttons say which shirt they are for", () => {
  cartApi.cart = [CART[0], { ...CART[0], id: "2", title: "A-OK Off By One Tee" }];
  const names = nodes(settle()).map((e) => e.props["aria-label"]).filter(Boolean);
  assert.deepEqual(
    names,
    CART.concat({ ...CART[0], title: "A-OK Off By One Tee" }).flatMap(({ title }) => [`Decrease quantity, ${title}`, `Increase quantity, ${title}`, `Remove ${title}`])
  );
});

test("held sideways, and only there, the return rule and the total stay on screen with Checkout", () => {
  /** The words in the pinned row above and on the button, each with the classes that show or hide it. */
  const pinned = () => {
    const row = nodes(settle()).find((e) => /(^| )shallow:sticky shallow:bottom-0( |$)/.test(e.props.className))!;
    assert.ok(nodes(row).some((e) => e.type === "button" && /^Checkout/.test(text(e))), "Checkout is in the pinned row");
    return nodes(row)
      .map((e) => [text(e).trim(), (e.props.className ?? "").split(" ").filter((name: string) => /(^|:)(hidden|block|inline|flex)$/.test(name)).join(" ")])
      .filter(([words, shown]) => words && shown);
  };
  assert.deepEqual(pinned(), [["No returns or exchanges, even for size.", "hidden shallow:block"], ["$39.99", "hidden shallow:inline"]]);
  // The full rule, with the refund, is read just before the button, so a screen reader skips the short one.
  const rules = nodes(settle()).filter((e) => e.type === "p" && /no returns or exchanges/i.test(text(e)));
  assert.deepEqual(rules.map((e) => [/we'll refund it\.$/.test(text(e)), e.props["aria-hidden"]]), [[true, undefined], [false, "true"]]);
  // The cap has no size to speak of.
  cartApi.cart = [{ ...CART[0], title: "A-OK Cap", size: undefined }];
  assert.equal(pinned()[0][0], "No returns or exchanges.");
});

test("Checkout is faded for as long as it ignores taps, and only then", () => {
  const faded = () => /(^| )cart-pause( |$)/.test(button().props.className);
  assert.equal(faded(), false, "a cart that the shopper opened");
  Object.assign(cartApi, { isOpen: false, openedByAdd: true });
  assert.equal(faded(), false, "shut");
  cartApi.isOpen = true;
  assert.equal(faded(), true, "opened by an add");
  const seconds = readFileSync("app/globals.css", "utf8").match(/\.cart-pause \{\s+animation: cart-pause ([\d.]+)s step-end;/)?.[1];
  assert.equal(Number(seconds) * 1000, OPENING_PAUSE_MS);
});

test("an answer that can't be read is told like a lost connection, not in the browser's words", async () => {
  const unreadable = [
    () => JSON.parse("<!DOCTYPE html>"),
    // Safari's own error for it, which isn't a SyntaxError by class.
    () => {
      throw new DOMException("The string did not match the expected pattern.", "SyntaxError");
    },
  ];
  for (const read of unreadable) {
    told = [];
    press();
    await answer({ ok: true, json: async () => read() });
    assert.equal(problem(), "There was an error processing your order. Please try again.");
    assert.deepEqual([says(), told, sentTo.length], ["Checkout", [problem()], 0]);
  }
});

/** A line as the cart keeps it, for a product on sale. */
function lineOf(handle: string, size?: string, color?: string): Props {
  const product = getProductByHandle(handle)!;
  const option = (node: (typeof product.variants.edges)[number]["node"], name: string) =>
    node.selectedOptions?.find((o) => o.name.toLowerCase() === name)?.value;
  const { node } = product.variants.edges.find(
    ({ node }) => node.availableForSale && (!size || option(node, "size") === size) && (!color || option(node, "color") === color)
  )!;
  return { ...CART[0], id: node.id, variantId: node.id, title: product.title, handle, size: option(node, "size"), color: option(node, "color") };
}

/** A cart where the time doesn't fit beside "Shipping" on one line, for the size of its letters (measured in a browser). */
const NARROW = "[@container(max-width:19.8rem)]";

/** What a cart shows of an element, narrower than that or not: what the other one hides is left out. */
function onScreen(node: any, narrow: boolean): any {
  if (Array.isArray(node)) return node.map((child) => onScreen(child, narrow));
  if (!node?.props) return node;
  const classes = String(node.props.className ?? "").split(" ");
  const hidden = narrow ? classes.includes(`${NARROW}:hidden`) : classes.includes("hidden") && classes.includes(`${NARROW}:block`);
  return hidden ? null : { ...node, props: { ...node.props, children: onScreen(node.props.children, narrow) } };
}

/**
 * The cart's words on standard delivery, or undefined where it has none. They stand in the Shipping row, in the foot
 * that stays in view with Checkout (until 2 January 2027 they were in the part that scrolls, out of sight on most
 * phones), and nowhere else in the cart. In a narrow cart, or one with large letters, that row has no room for them:
 * there they stand once in the part that scrolls, so that the foot is no taller and covers no item's buttons.
 */
function standardTime(): string | undefined {
  const time = /up to \d+ business days(?: to the US)?(?! in all)/g;
  const [wide, narrow] = [false, true].map((isNarrow) => {
    const cart = onScreen(settle(), isNarrow);
    const foot = nodes(cart).find((e) => /(^| )sticky bottom-0( |$)/.test(e.props.className));
    const rows = foot ? nodes(foot).filter((e) => e.type === "dt").map(text) : [];
    const beside = rows.filter((row) => /^(Shipping|Ships )/.test(row)).flatMap((row) => row.match(time) ?? []);
    return { all: text(cart).match(time) ?? [], beside, inFoot: (foot && text(foot).match(time)) ?? [] };
  });
  assert.deepEqual(wide.all, wide.beside, "said once, beside what shipping costs");
  assert.ok(wide.all.length <= 1, wide.all.join(" / "));
  assert.deepEqual(narrow.inFoot, [], "in a narrow cart the foot has no room for it");
  assert.deepEqual(narrow.all, wide.all.map(() => standardCartTime(false)), "in a narrow cart, once, where it scrolls");
  // The cart's own width decides, not the screen's: on a computer the cart is 420 wide however large the letters.
  const panel = nodes(settle()).find((e) => e.props.id === "cart-drawer")!;
  assert.match(panel.props.className, /(^| )\[container-type:inline-size\]( |$)/);
  return wide.all[0];
}

/** The note above Pay on Stripe's page, for the cart as it is. */
async function noteAtStripe(express = false): Promise<string> {
  const asked: Stripe.Checkout.SessionCreateParams[] = [];
  const create = async (params: Stripe.Checkout.SessionCreateParams) => {
    asked.push(params);
    return { id: "cs_test_1", url: STRIPE, status: "open" };
  };
  const stripe = { checkout: { sessions: { create, list: async () => ({ data: [] }) } } } as unknown as Stripe;
  const items = cartApi.cart.map(({ variantId, quantity, size, color }) => ({ variantId, quantity, size, color }));
  const result = await createStoreCheckoutSession(stripe, items, { baseUrl: "https://a-ok.ai", giftMessage: true, express });
  assert.ok(!("error" in result), JSON.stringify(result));
  return (asked[0].custom_text?.submit as { message: string }).message;
}

const TEE = "a-ok-world-model-tee";

test("the cart gives the US time that the item's page and Stripe's page give, and no other country's", async () => {
  // With whether the order goes to the US only: then the row has said so, and the time leaves the place out.
  const carts: Array<[string, Props[], boolean]> = [
    ["a tee", [lineOf(TEE, "M", "Black")], false],
    ["two different items", [lineOf(TEE, "M", "Black"), lineOf("a-ok-escape-key-hoodie", "M", "Navy")], false],
    // One item, or one size, that goes to the US only keeps the whole order there.
    ["a tee and the cap", [lineOf(TEE, "M", "Black"), lineOf("a-ok-cap")], true],
    ["a size that goes to the US only", [lineOf(TEE, "M", "Black"), lineOf(TEE, "XS", "Green")], true],
  ];
  for (const [name, cart, usOnly] of carts) {
    cartApi.cart = cart;
    const line = standardTime();
    assert.equal(line, standardCartTime(usOnly), name);
    assert.ok(text(settle()).includes(`${usOnly ? "Ships to the US only" : "Shipping"}, ${line}`), name);
    const time = `allow ${line!.match(/up to \d+ business days/)![0]}`;
    for (const said of [standardShortLine(), standardShortLine(["US"]), await noteAtStripe()]) {
      assert.ok(said.includes(`${time} in the US`), `${name}: ${line} / ${said}`);
    }
    assert.doesNotMatch(text(settle()), /\d+ in Canada/, name);
  }
  // The monthly deal has a checkout of its own, to the US only (tests/monthly-deal-delivery.test.ts).
  cartApi.cart = [{ ...CART[0], handle: MONTHLY_DEAL_HANDLE }];
  assert.equal(standardTime(), standardCartTime(true));
});

test("the cart gives no standard time with Express ticked, for downloads alone, or when it is empty", async () => {
  cartApi.cart = [lineOf(TEE, "M", "Black")];
  const tickExpress = (checked: boolean) =>
    nodes(settle()).find((e) => e.type === "input" && e.props.type === "checkbox")!.props.onChange({ target: { checked } });
  tickExpress(true);
  assert.equal(standardTime(), undefined);
  assert.match(await noteAtStripe(true), /With express, /);
  tickExpress(false);
  assert.equal(standardTime(), standardCartTime(false));

  // A made-up download, as the shop may sell none.
  const downloads = DOWNLOAD_HANDLES as Set<string>;
  downloads.add("a-download");
  try {
    cartApi.cart = [{ ...CART[0], handle: "a-download", size: undefined, color: undefined }];
    assert.equal(standardTime(), undefined);
    // Beside a download, what ships still has its time.
    cartApi.cart = [...cartApi.cart, lineOf(TEE, "M", "Black")];
    assert.equal(standardTime(), standardCartTime(false));
  } finally {
    downloads.delete("a-download");
  }

  cartApi.cart = [];
  assert.equal(standardTime(), undefined);
});

test("a cart that can't go express says why, once, where the Express choice would stand", () => {
  const reasons = () => nodes(settle()).filter((e) => e.type === "p" && /^No Express with /.test(text(e))).map(text);
  const choice = () => nodes(settle()).some((e) => e.type === "input" && e.props.type === "checkbox");
  const why = "No Express with the A-OK Cap, so this ships standard.";
  cartApi.cart = [lineOf(TEE, "M", "Black")];
  assert.deepEqual([choice(), reasons()], [true, []]);
  cartApi.cart = [...cartApi.cart, lineOf("a-ok-cap")];
  assert.deepEqual([choice(), reasons()], [false, [why]]);
  // Ticked before the cap came: the reason stands beside the total (tests/cart-delivery-words.test.ts), and only there.
  cartApi.expressPicked = true;
  assert.deepEqual([choice(), reasons()], [false, [why]]);
  cartApi.expressPicked = false;

  // A tee saved before the cart kept each item's handle, until GoesWithCart has looked it up: it can go express, so
  // it isn't named, and neither is the cap until every item is known.
  const old = { ...lineOf(TEE, "M", "Black"), handle: undefined };
  for (const lines of [[old], [old, lineOf("a-ok-cap")]]) {
    cartApi.cart = lines;
    assert.deepEqual([choice(), reasons()], [false, []]);
  }
  cartApi.cart = [{ ...old, handle: TEE }, lineOf("a-ok-cap")];
  assert.deepEqual(reasons(), [why]);
});
