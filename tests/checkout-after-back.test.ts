import { before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as jsxRuntime from "react/jsx-runtime";
import ts from "typescript";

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

const useEffect = (run: () => void, deps?: unknown[]) => {
  const held = (slots[next++] ??= {});
  if (held.deps && deps?.every((dep, i) => Object.is(dep, held.deps[i]))) return;
  held.deps = deps;
  effects.push(run);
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
const cartApi = { cart: CART, isOpen: true, subtotal: 30, setSaving: { cents: 0 }, added: null, closeCart() {}, noteCheckout() {} };
const windowStandIn = {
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
  body: { style: {} },
  querySelector: () => null,
  addEventListener() {},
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
  // A made-up shipping charge under $50, whatever the shop's own line is, so this cart's total differs from its subtotal.
  const shipping = await import("@/app/lib/free-shipping");
  real["@/app/lib/free-shipping"] = {
    ...shipping,
    cartTotal: (subtotalCents: number, expressCents = subtotalCents < 5000 ? 999 : 0) => shipping.cartTotal(subtotalCents, expressCents),
  };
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
const says = () => text(button()).replace(/\s*↗$/, "");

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
  const exports: Record<string, any> = {};
  new Function("require", "exports", "window", "document", "fetch", "alert", "console", "Date", code.get(file)!)(
    (name: string) => real[name],
    exports,
    windowStandIn,
    documentStandIn,
    () => new Promise((resolve) => waiting.push(resolve)),
    (message: string) => told.push(message),
    { ...console, error() {} },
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

test("a checkout the server refuses says why and frees the button, as before", async () => {
  press();
  await answer({ ok: false, json: async () => ({ error: "Choose a size for A-OK World Model Tee." }) });
  assert.deepEqual([says(), told.length, sentTo.length], ["Checkout", 1, 0]);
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
