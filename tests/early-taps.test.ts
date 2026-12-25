/*
 * The script that keeps taps made before the page's buttons work (app/lib/early-taps.ts). These tests run it in a
 * stand-in page: controls with marks, a clock, and a "React" that, once the page works, notes what reaches it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { EARLY_TAPS_SCRIPT, EARLY_TAP_LIMIT_MS, EARLY_TAP_SETTLE_MS } from "@/app/lib/early-taps";

type Tapped = {
  type: string;
  target: Control;
  stopped: boolean;
  prevented: boolean;
  detail: number;
  preventDefault: () => void;
  stopImmediatePropagation: () => void;
};
type Listener = (event: Tapped) => void;

class Control {
  isConnected = true;
  dimmed = 0;
  private shown = "";
  private readonly send: (type: string, target: Control) => void;
  readonly name: string;
  readonly tagName: string;
  readonly attributes: Record<string, string>;
  readonly options: string[];
  constructor(send: Control["send"], name: string, tagName: string, attributes: Record<string, string>, options: string[]) {
    this.send = send;
    this.name = name;
    this.tagName = tagName;
    this.attributes = attributes;
    this.options = options;
  }
  get value() {
    return this.shown;
  }
  /** As in a browser: a select takes only a value it offers. */
  set value(value: string) {
    this.shown = this.options.includes(value) ? value : "";
  }
  getAttribute(name: string) {
    return this.attributes[name] ?? null;
  }
  closest(selector: string): Control | null {
    if (selector === "[data-early-tap]") return "data-early-tap" in this.attributes ? this : null;
    return selector.split(",").includes(this.tagName.toLowerCase()) ? this : null;
  }
  animate() {
    this.dimmed += 1;
    let running = true;
    return {
      cancel: () => {
        if (running) this.dimmed -= 1;
        running = false;
      },
    };
  }
  click() {
    this.send("click", this);
  }
  dispatchEvent(event: { type: string }) {
    this.send(event.type, this);
  }
}

function openPage() {
  const listeners: Record<string, Listener[]> = { click: [], change: [], mousedown: [], visibilitychange: [] };
  /** What reached React, in order: "click Add", "change Size L". */
  const reached: string[] = [];
  let now = 1_000;
  let timers: Array<{ at: number; run: () => void }> = [];
  const on = (type: string, listener: Listener) => void listeners[type].push(listener);
  const off = (type: string, listener: Listener) => void (listeners[type] = listeners[type].filter((one) => one !== listener));
  const document = { visibilityState: "visible", addEventListener: on, removeEventListener: off };
  const window: Record<string, unknown> = {
    document,
    addEventListener: on,
    removeEventListener: off,
    Date: { now: () => now },
    setTimeout: (run: () => void, ms: number) => void timers.push({ at: now + ms, run }),
    Event: class {
      readonly type: string;
      constructor(type: string) {
        this.type = type;
      }
    },
  };
  window.self = window;
  const send = (type: string, target: Control, detail = 1) => {
    const event: Tapped = {
      type,
      target,
      stopped: false,
      prevented: false,
      detail,
      preventDefault: () => void (event.prevented = true),
      stopImmediatePropagation: () => void (event.stopped = true),
    };
    for (const listener of [...listeners[type]]) if (!event.stopped) listener(event);
    if (!event.stopped) reached.push([type, target.name, target.value].filter(Boolean).join(" "));
    return event;
  };
  const page = {
    reached,
    send,
    control: (name: string, tag: string, mark?: string, more: Record<string, string> = {}, options: string[] = []) =>
      new Control(send, name, tag, { ...(mark ? { "data-early-tap": mark } : {}), ...more }, options),
    pick: (select: Control, value: string) => {
      select.value = value;
      send("change", select);
    },
    wait: (ms: number) => {
      now += ms;
      const due = timers.filter((timer) => timer.at <= now);
      timers = timers.filter((timer) => timer.at > now);
      due.forEach((timer) => timer.run());
    },
    hide: () => {
      document.visibilityState = "hidden";
      listeners.visibilitychange.forEach((listener) => listener({} as Tapped));
      document.visibilityState = "visible";
    },
    /** One step of app/components/EarlyTaps.tsx. */
    step: () => (window.playEarlyTaps as () => boolean)(),
    earlyChoice: () => (window.earlyChoice as () => boolean)(),
    /** React has taken over: it shows its own values, and EarlyTaps carries out what was kept. */
    works: () => {
      reached.length = 0; // Before this, a tap that reached the page did nothing.
      while (page.step());
      return reached;
    },
  };
  createContext(window);
  runInContext(EARLY_TAPS_SCRIPT, window);
  return page;
}

/** A product page's controls. */
function productPage() {
  const page = openPage();
  const size = page.control("Size", "SELECT", "pick", {}, ["S", "M", "L"]);
  return {
    page,
    size,
    black: page.control("Black", "BUTTON", "pick"),
    white: page.control("White", "BUTTON", "pick"),
    add: page.control("Add", "BUTTON", "add"),
    cart: page.control("Cart", "BUTTON", "open", { "aria-expanded": "false" }),
    menu: page.control("Menu", "BUTTON", "open", { "aria-expanded": "false" }),
    checkout: page.control("Checkout", "BUTTON"),
    link: page.control("Shop", "A"),
  };
}

test("a size and then Add to Cart are carried out once each, the size first", () => {
  const { page, size, add } = productPage();
  page.pick(size, "L");
  add.click();
  add.click();
  size.value = ""; // React shows its own value as it takes over.
  assert.deepEqual(page.works(), ["change Size L", "click Add"]);
  assert.equal(page.step(), false);
  assert.equal(page.reached.length, 2);
});

test("the page has a step to draw the picks before the add", () => {
  const { page, size, add } = productPage();
  page.pick(size, "L");
  add.click();
  assert.equal(page.step(), true);
  assert.deepEqual(page.reached, ["change Size L"]);
  assert.equal(page.step(), false);
  assert.deepEqual(page.reached, ["change Size L", "click Add"]);
});

test("the add takes the last size and color picked, before or after it", () => {
  const { page, size, black, white, add } = productPage();
  black.click();
  page.pick(size, "S");
  add.click();
  white.click();
  page.pick(size, "M");
  assert.deepEqual(page.works(), ["click White", "change Size M", "click Add"]);
});

test("a size that is no longer offered is left alone", () => {
  const { page, size } = productPage();
  page.pick(size, "L");
  size.value = "S";
  size.options.splice(0, 3, "S", "M");
  assert.deepEqual(page.works(), []);
  assert.equal(size.value, "S");
});

test("an early tap reaches React only when it is carried out, and later taps go straight through", () => {
  const { page, add, menu } = productPage();
  add.click();
  assert.deepEqual(page.reached, []);
  assert.deepEqual(page.works(), ["click Add"]);
  page.wait(EARLY_TAP_SETTLE_MS);
  menu.click();
  menu.click();
  assert.deepEqual(page.reached, ["click Add", "click Menu", "click Menu"]);
  page.step();
  assert.equal(page.reached.length, 3);
});

test("a finger still tapping as the cart slides in presses neither Checkout nor a link", () => {
  const { page, size, add, checkout, link } = productPage();
  add.click();
  assert.deepEqual(page.works(), ["click Add"]);
  page.wait(EARLY_TAP_SETTLE_MS - 1);
  assert.equal(page.send("mousedown", add).stopped, true);
  assert.equal(page.send("mousedown", size).stopped, true); // Any press outside the cart would shut it.
  assert.equal(page.send("click", checkout).stopped, true);
  assert.equal(page.send("click", link).prevented, true);
  assert.equal(page.send("click", size).prevented, false);
  page.wait(1);
  checkout.click();
  assert.deepEqual(page.reached, ["click Add", "click Size", "click Checkout"]);
});

test("a key pressed in that moment still works", () => {
  const { page, add, checkout } = productPage();
  add.click();
  page.works();
  page.send("click", checkout, 0);
  assert.deepEqual(page.reached, ["click Add", "click Checkout"]);
});

test("each card's Add on the gift guide is carried out", () => {
  const { page, add, cart } = productPage();
  const other = page.control("Add the other", "BUTTON", "add");
  add.click();
  other.click();
  add.click();
  cart.click();
  assert.deepEqual([add, other, cart].map((button) => button.dimmed), [1, 1, 0]);
  assert.deepEqual(page.works(), ["click Add the other", "click Add"]);
  assert.deepEqual([add, other].map((button) => button.dimmed), [0, 0]);
});

test("an early pick or add keeps a choice saved earlier from being brought back", () => {
  const picked = productPage();
  assert.equal(picked.page.earlyChoice(), false);
  picked.page.pick(picked.size, "L");
  assert.equal(picked.page.earlyChoice(), true);
  picked.page.works();
  assert.equal(picked.page.earlyChoice(), false);
  const added = productPage();
  added.add.click();
  assert.equal(added.page.earlyChoice(), true);
  const opened = productPage();
  opened.menu.click();
  assert.equal(opened.page.earlyChoice(), false);
  const hook = readFileSync("app/lib/product-choice.ts", "utf8");
  assert.ok(hook.includes("if (!window.earlyChoice?.()) open("));
});

test("with no tap to carry out, nothing is ignored", () => {
  const { page, size, checkout } = productPage();
  page.pick(size, "L");
  page.works();
  checkout.click();
  assert.deepEqual(page.reached, ["change Size L", "click Checkout"]);
});

test("a tap made while the kept ones are being carried out counts too", () => {
  const { page, size, add } = productPage();
  page.pick(size, "L");
  page.step();
  page.pick(size, "M");
  add.click();
  while (page.step());
  assert.deepEqual(page.reached, ["change Size L", "change Size M", "click Add"]);
});

test("of the cart and the menu only the last one tapped opens, and neither after an add", () => {
  const first = productPage();
  first.cart.click();
  first.menu.click();
  assert.deepEqual(first.page.works(), ["click Menu"]);
  const second = productPage();
  second.add.click();
  second.cart.click();
  assert.deepEqual(second.page.works(), ["click Add"]);
});

test("a cart that is already open is not shut", () => {
  const { page, cart } = productPage();
  cart.click();
  cart.attributes["aria-expanded"] = "true"; // Back from Stripe's page: the cart opens by itself.
  assert.deepEqual(page.works(), []);
  assert.equal(cart.dimmed, 0);
});

test("an add is forgotten after the limit, a size never", () => {
  const { page, size, add } = productPage();
  page.pick(size, "L");
  add.click();
  page.wait(EARLY_TAP_LIMIT_MS + 1);
  assert.deepEqual(page.works(), ["change Size L"]);
  const again = productPage();
  again.add.click();
  again.page.wait(EARLY_TAP_LIMIT_MS);
  assert.deepEqual(again.page.works(), ["click Add"]);
});

test("an add is forgotten once the shopper has moved on", () => {
  const link = productPage();
  link.add.click();
  link.link.click();
  assert.deepEqual(link.page.works(), []);
  const away = productPage();
  away.add.click();
  away.page.hide();
  assert.deepEqual(away.page.works(), []);
});

test("a link or an unmarked button, such as Checkout, is never held back nor pressed", () => {
  const { page, link, checkout } = productPage();
  link.click();
  checkout.click();
  assert.deepEqual(page.reached, ["click Shop", "click Checkout"]);
  assert.deepEqual(page.works(), []);
});

test("a button taken out of the page is not pressed", () => {
  const { page, add } = productPage();
  add.click();
  add.isConnected = false;
  assert.deepEqual(page.works(), []);
});

test("a kept button is dimmed until its tap is carried out or forgotten", () => {
  const { page, black, white, cart, add, link } = productPage();
  black.click();
  white.click();
  cart.click();
  add.click();
  add.click();
  assert.deepEqual([black, white, cart, add].map((button) => button.dimmed), [0, 1, 0, 1]);
  link.click();
  assert.equal(add.dimmed, 0);
  add.click();
  page.works();
  assert.deepEqual([white, add].map((button) => button.dimmed), [0, 0]);
});

test("only sizes, colors, adds, the cart button and the menu carry the mark", () => {
  const pages = readdirSync("app", { recursive: true, encoding: "utf8" }).filter((file) => /\.(tsx|jsx|js)$/.test(file));
  const marks = pages.flatMap((file) =>
    (readFileSync(`app/${file}`, "utf8").match(/data-early-tap(="\w+")?/g) ?? []).map(
      (mark) => `app/${file} ${mark.split('"')[1]}`
    )
  );
  // Before adding one: could it lead to payment, to the game, or undo what the shopper did?
  assert.deepEqual(marks.sort(), [
    "app/components/cart/CartButton.tsx open",
    "app/components/layout/Navbar.tsx open",
    "app/components/product/AddToCartButton.tsx add",
    "app/gift-guide/GiftPickCard.tsx add",
    "app/gift-guide/GiftPickCard.tsx pick",
    "app/gift-guide/GiftPickCard.tsx pick",
    "app/products/[handle]/ProductPageClient.tsx pick",
    "app/products/[handle]/ProductPageClient.tsx pick",
  ]);
});

test("the layout runs the script in every page's head, and carries taps out after the cart is back", () => {
  const layout = readFileSync("app/layout.tsx", "utf8");
  const head = layout.slice(layout.indexOf("<head>"), layout.indexOf("</head>"));
  assert.ok(head.includes("<script dangerouslySetInnerHTML={{ __html: EARLY_TAPS_SCRIPT }} />"));
  assert.ok(layout.indexOf("<EarlyTaps />") > layout.indexOf("</CartProvider>"));
});
