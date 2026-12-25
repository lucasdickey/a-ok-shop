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
const cartApi = { cart: CART as Props[], isOpen: true, subtotal: 30, setSaving: { cents: 0 }, added: null, closeCart() {}, noteCheckout() {}, takeLinesNow() {} };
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
  Object.assign(cartApi, { isOpen: true, subtotal: 30 });
  documentStandIn.body.style = {};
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
