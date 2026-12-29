/*
 * The script that keeps taps made before the page's buttons work (app/lib/early-taps.ts). These tests run it in a
 * stand-in page: controls with marks, a clock, and a small "React" that holds a colour and a size, draws them, and
 * puts them in the cart. Until it takes over, the page shows what the server sent.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { EARLY_TAPS_SCRIPT, EARLY_TAP_LIMIT_MS } from "@/app/lib/early-taps";
import { OPENING_PAUSE_MS } from "@/app/lib/cart-open";

type Tapped = {
  type: string;
  target: Control;
  stopped: boolean;
  detail: number;
  timeStamp: number;
  stopImmediatePropagation: () => void;
};
type Listener = (event: Tapped) => void;

/** Where the script looks for a size and a colour box: the page, or a gift guide's card. */
class Root {
  readonly controls: Control[] = [];
  querySelector(selector: string) {
    const [, tag, mark] = selector.match(/^(\w+)\[data-early-tap=(\w+)\]$/) ?? assert.fail(selector);
    return this.controls.find((one) => one.tagName === tag.toUpperCase() && one.attributes["data-early-tap"] === mark) ?? null;
  }
}

class Control {
  isConnected = true;
  dimmed = 0;
  /** The gift guide's card it is on, if any. */
  card: Root | null = null;
  /** What a select offers, besides its empty first option. */
  offers: string[] = [];
  private shown = "";
  private readonly send: (type: string, target: Control) => void;
  readonly name: string;
  readonly tagName: string;
  readonly attributes: Record<string, string>;
  constructor(send: Control["send"], name: string, tagName: string, attributes: Record<string, string>) {
    this.send = send;
    this.name = name;
    this.tagName = tagName;
    this.attributes = attributes;
  }
  get value() {
    return this.tagName === "SELECT" ? this.shown : this.attributes.value ?? "";
  }
  /** As in a browser: a select takes only a value it offers. */
  set value(value: string) {
    this.shown = this.offers.includes(value) ? value : "";
  }
  getAttribute(name: string) {
    return this.attributes[name] ?? null;
  }
  contains(other: Control) {
    return other === this;
  }
  closest(selector: string): Control | Root | null {
    if (selector === "[data-early-card]") return this.card;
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
  const listeners: Record<string, Listener[]> = { click: [], change: [], visibilitychange: [] };
  /** What reached React, in order: "click Menu", "change Size L". */
  const reached: string[] = [];
  /** What went into the cart: "Navy L". */
  const cart: string[] = [];
  const handlers = new Map<Control, () => void>();
  const effects: Array<() => void> = [];
  const draws: Array<() => void> = [];
  let now = 1_000;
  let step = -1;
  /** While a step runs, React has drawn none of what it changes. */
  let stepping = false;
  const frames: Array<() => void> = [];
  const on = (type: string, listener: Listener) => void listeners[type].push(listener);
  const off = (type: string, listener: Listener) => void (listeners[type] = listeners[type].filter((one) => one !== listener));
  const root = new Root();
  const document = {
    visibilityState: "visible",
    addEventListener: on,
    removeEventListener: off,
    querySelector: (selector: string) => root.querySelector(selector),
    querySelectorAll: () => root.controls.filter((one) => one.attributes["data-early-tap"] === "add"),
  };
  const window: Record<string, unknown> = {
    document,
    addEventListener: on,
    removeEventListener: off,
    Date: { now: () => now },
    performance: { now: () => now },
    requestAnimationFrame: (run: () => void) => void frames.push(run),
    Event: class {
      readonly type: string;
      constructor(type: string) {
        this.type = type;
      }
    },
  };
  window.self = window;
  /** The browser draws what React holds. */
  const drawAll = () => draws.forEach((draw) => draw());
  const send = (type: string, target: Control, detail = 1, timeStamp = now) => {
    const event: Tapped = {
      type,
      target,
      stopped: false,
      detail,
      timeStamp,
      stopImmediatePropagation: () => void (event.stopped = true),
    };
    for (const listener of [...listeners[type]]) if (!event.stopped) listener(event);
    if (event.stopped) return event;
    if (type === "click" && target.tagName === "SELECT") return event; // It only opens.
    reached.push([type, target.name, type === "change" && target.value].filter(Boolean).join(" "));
    if (step < 0) return event; // React isn't there: nothing happens.
    handlers.get(target)?.();
    if (!stepping) drawAll();
    return event;
  };
  const page = {
    reached,
    cart,
    handlers,
    effects,
    draws,
    root,
    send,
    control: (name: string, tag: string, mark?: string, more: Record<string, string> = {}, card?: Root) => {
      const control = new Control(send, name, tag, { ...(mark ? { "data-early-tap": mark } : {}), ...more });
      root.controls.push(control);
      if (card) card.controls.push(control);
      control.card = card ?? null;
      return control;
    },
    pick: (select: Control, value: string) => {
      select.value = value;
      send("change", select);
    },
    wait: (ms: number) => void (now += ms),
    /** The next frame. */
    frame: () => frames.splice(0).forEach((run) => run()),
    now: () => now,
    hide: () => {
      document.visibilityState = "hidden";
      listeners.visibilitychange.forEach((listener) => listener({} as Tapped));
      document.visibilityState = "visible";
    },
    earlyChoice: () => (window.earlyChoice as () => boolean)(),
    /**
     * One step of app/components/EarlyTaps.tsx, in which React then draws. In the first, the page's own effects
     * come before it. True while there may be more.
     */
    step: () => {
      if (step < 0) reached.length = 0; // Before this, a tap that reached the page did nothing.
      step += 1;
      stepping = true;
      if (step === 0) effects.forEach((effect) => effect());
      const more = (window.playEarlyTaps as (step: number) => boolean)(step);
      stepping = false;
      drawAll();
      return more;
    },
    works: () => {
      while (page.step());
      return reached;
    },
  };
  createContext(window);
  runInContext(EARLY_TAPS_SCRIPT, window);
  return page;
}
type Page = ReturnType<typeof openPage>;
type Choice = { color: string; size: string };

/** Navy is sold in XS, White isn't. */
const sizesIn = (color: string) => (color === "Navy" ? ["XS", "S", "M", "L"] : ["S", "M", "L"]);

/** A size and an Add, as the product page (ProductPageClient.tsx) and a gift card (GiftPickCard.tsx) hold them. */
function shirt(page: Page, start: Choice, saved: Choice | null, name = "", card?: Root) {
  const held = { ...start };
  const size = page.control(`Size${name}`, "SELECT", "size", {}, card);
  const add = page.control(`Add${name}`, "BUTTON", "add", {}, card);
  const chosen = () => (sizesIn(held.color).includes(held.size) ? held.size : "");
  page.draws.push(() => {
    size.offers = sizesIn(held.color);
    size.value = chosen();
    Object.assign(add.attributes, { "data-early-color": held.color, "data-early-size": chosen() });
  });
  page.draws.at(-1)?.();
  page.handlers.set(size, () => void (held.size = size.value));
  // As in React, a press adds what was last drawn.
  page.handlers.set(add, () => {
    const { "data-early-color": color, "data-early-size": drawn } = add.attributes;
    page.cart.push(drawn ? `${color} ${drawn}` : "Pick a size first");
  });
  page.effects.push(() => {
    if (!page.earlyChoice() && saved) Object.assign(held, saved);
  });
  return { held, size, add };
}

function productPage({ color = "White", size = "", saved = null as Choice | null } = {}) {
  const page = openPage();
  const own = shirt(page, { color, size }, saved);
  const colorButton = (name: string, value: string) => {
    const button = page.control(name, "BUTTON", "color", { value });
    page.handlers.set(button, () => void (own.held.color = value));
    return button;
  };
  return {
    page,
    ...own,
    black: colorButton("Black", "Black"),
    white: colorButton("White", "White"),
    navyPhoto: colorButton("Navy photo", "Navy"),
    cart: page.control("Cart", "BUTTON", "open", { "aria-expanded": "false" }),
    menu: page.control("Menu", "BUTTON", "open", { "aria-expanded": "false" }),
    checkout: page.control("Checkout", "BUTTON"),
    link: page.control("Shop", "A"),
  };
}

/** Two cards of the gift guide, each with a color box, a size box and an Add. */
function giftGuide() {
  const page = openPage();
  const [first, second] = [", first", ", second"].map((name) => {
    const card = new Root();
    const own = shirt(page, { color: "White", size: "" }, null, name, card);
    const color = page.control(`Color${name}`, "SELECT", "color", {}, card);
    color.offers = ["White", "Black", "Navy"];
    page.draws.push(() => void (color.value = own.held.color));
    color.value = "White";
    page.handlers.set(color, () => void (own.held.color = color.value));
    return { ...own, color };
  });
  return { page, first, second };
}

test("a size and then Add to Cart are carried out once each, the size first", () => {
  const { page, size, add } = productPage();
  page.pick(size, "L");
  add.click();
  add.click();
  assert.deepEqual(page.reached, []);
  assert.deepEqual(page.works(), ["change Size L", "click Add"]);
  assert.deepEqual(page.cart, ["White L"]);
  assert.equal(page.step(), false);
  assert.equal(page.reached.length, 2);
});

test("the picks are carried out as React's first effects run, the add once the page is drawn", () => {
  const { page, size, add } = productPage();
  page.pick(size, "L");
  add.click();
  assert.equal(page.step(), true);
  assert.deepEqual(page.reached, ["change Size L"]);
  assert.equal(page.step(), false);
  assert.deepEqual(page.reached, ["change Size L", "click Add"]);
});

test("the last size and the last color tapped are carried out, also by a photo", () => {
  const { page, held, size, black, white, navyPhoto } = productPage();
  black.click();
  page.pick(size, "S");
  white.click();
  page.pick(size, "M");
  navyPhoto.click();
  assert.deepEqual(page.works(), ["change Size M", "click Navy photo"]);
  assert.deepEqual(held, { color: "Navy", size: "M" });
});

test("an add after a color button isn't carried out while the page still shows another color", () => {
  const { page, held, size, navyPhoto, white, add } = productPage();
  page.pick(size, "M");
  navyPhoto.click();
  add.click();
  page.works();
  assert.deepEqual(held, { color: "Navy", size: "M" });
  assert.deepEqual(page.cart, []);
  const same = productPage({ size: "M" });
  same.white.click();
  same.add.click();
  same.page.works();
  assert.deepEqual(same.page.cart, ["White M"]);
  assert.equal(white.dimmed, 0);
});

test("a first tap on Add just as the page has changed to a saved choice is ignored", () => {
  const { page, add } = productPage({ saved: { color: "Navy", size: "M" } });
  page.step();
  add.click(); // Navy M is drawn, but only just.
  page.works();
  page.frame();
  page.wait(OPENING_PAUSE_MS - 1);
  add.click();
  assert.deepEqual(page.cart, []);
  page.wait(1);
  add.click();
  assert.deepEqual(page.cart, ["Navy M"]);
  const steady = productPage({ size: "M" });
  steady.page.works();
  steady.add.click();
  assert.deepEqual(steady.page.cart, ["White M"]);
});

test("with the size the address names, or none, the add is carried out as it stands", () => {
  const named = productPage({ size: "M" });
  named.add.click();
  named.page.works();
  assert.deepEqual(named.page.cart, ["White M"]);
  const none = productPage();
  none.add.click();
  none.page.works();
  assert.deepEqual(none.page.cart, ["Pick a size first"]);
});

test("a size or color picked after the add cancels it, until Add is tapped again", () => {
  const { page, size, white, add } = productPage();
  page.pick(size, "S");
  add.click();
  white.click();
  assert.equal(add.dimmed, 0);
  add.click();
  page.pick(size, "M");
  assert.equal(add.dimmed, 0);
  page.step();
  add.click(); // While the kept taps are being carried out.
  page.works();
  assert.deepEqual(page.cart, ["White M"]);
  const last = productPage();
  last.page.pick(last.size, "L");
  last.add.click();
  last.page.step();
  last.navyPhoto.click();
  last.page.works();
  assert.deepEqual(last.page.cart, []);
});

test("opening the size box after Add cancels the add, as it may be about to change", () => {
  const { page, size, add } = productPage({ size: "L" });
  add.click();
  size.click();
  assert.equal(add.dimmed, 0);
  page.works();
  assert.deepEqual(page.cart, []);
});

test("an add isn't carried out with a size that the browser put in the box without a word to React", () => {
  // Chrome after Back, once the page has arrived whole: before the Add, over a pick, and between two taps on Add.
  const before = productPage({ size: "M" });
  before.size.value = "L";
  before.navyPhoto.click();
  before.add.click();
  before.page.works();
  assert.deepEqual(before.page.cart, []);
  const over = productPage({ size: "M" });
  over.page.pick(over.size, "S");
  over.size.value = "L";
  over.add.click();
  over.page.works();
  assert.deepEqual(over.page.cart, []);
  const between = productPage({ size: "M" });
  between.add.click();
  between.size.value = "L";
  between.add.click();
  between.page.works();
  assert.deepEqual(between.page.cart, []);
  assert.deepEqual([before.add, over.add, between.add].map((add) => add.dimmed), [0, 0, 0]);
});

test("nor, for a moment, on a page that React built anew, without the size picked", () => {
  const { page, held, size, add } = productPage({ size: "M" });
  page.pick(size, "S");
  size.isConnected = false;
  size.value = "M"; // The new page's own box.
  page.works();
  assert.equal(held.size, "M");
  add.click();
  assert.deepEqual(page.cart, []);
  page.frame();
  page.wait(OPENING_PAUSE_MS);
  add.click();
  assert.deepEqual(page.cart, ["White M"]);
});

test("nor when the browser changes the box after the tap", () => {
  const { page, size, add } = productPage({ size: "M" });
  add.click();
  page.step();
  size.value = "L";
  page.works();
  assert.deepEqual(page.cart, []);
});

test("nor with a size the address names, but the page's first color isn't sold in", () => {
  const { page, held, navyPhoto, add } = productPage({ size: "XS" });
  navyPhoto.click();
  add.click();
  page.works();
  assert.deepEqual(held, { color: "Navy", size: "XS" });
  assert.deepEqual(page.cart, []);
});

test("nor with a choice saved from an earlier visit, which comes back unless the shopper has picked", () => {
  const saved = { color: "Navy", size: "M" };
  const { page, held, add } = productPage({ size: "S", saved });
  add.click();
  page.works();
  assert.deepEqual(held, saved);
  assert.deepEqual(page.cart, []);
  const picked = productPage({ saved });
  picked.page.pick(picked.size, "L");
  picked.add.click();
  picked.page.works();
  assert.deepEqual(picked.page.cart, ["White L"]);
  const hook = readFileSync("app/lib/product-choice.ts", "utf8");
  assert.ok(hook.includes("if (!window.earlyChoice?.()) open("));
});

test("a finger still tapping a dropped Add doesn't add what the box has just changed to", () => {
  const { page, size, add } = productPage({ size: "M" });
  size.value = "L";
  add.click();
  page.step();
  add.click(); // The box says M by now.
  page.works();
  page.frame();
  page.wait(OPENING_PAUSE_MS - 1);
  assert.equal(page.send("click", add).stopped, true);
  assert.deepEqual(page.cart, []);
  page.wait(1);
  add.click();
  assert.deepEqual(page.cart, ["White M"]);
});

test("whatever the order of taps, refills and React's steps, what the screen showed all along goes in, and nothing else", () => {
  const orders = ["size", "navy", "white", "refill", "add", "step"] as const;
  type Order = (typeof orders)[number][];
  const starts = [
    { size: "" },
    { size: "M" },
    { size: "XS" },
    { size: "M", saved: { color: "Navy", size: "L" } },
    { size: "M", saved: { color: "White", size: "L" } },
    { saved: { color: "Navy", size: "XS" } },
  ];
  let added = 0;
  const play = (start: (typeof starts)[number], order: Order) => {
    const { page, size, navyPhoto, white, add } = productPage(start);
    const screen = () => `${add.attributes["data-early-color"]} ${size.value}`;
    let atTaps: string[] = [];
    let atStart = "";
    let more = true;
    const step = () => {
      atStart ||= screen();
      more = page.step();
    };
    const pick = (run: () => void) => {
      atTaps = [];
      run();
    };
    for (const one of order) {
      if (!more) break;
      if (one === "size") pick(() => page.pick(size, size.value === "S" ? "L" : "S"));
      if (one === "navy") pick(() => navyPhoto.click());
      if (one === "white") pick(() => white.click());
      if (one === "refill") size.value = "L";
      if (one === "add") {
        atTaps.push(screen());
        add.click();
      }
      if (one === "step") step();
    }
    while (more) step();
    const items = () => page.cart.filter((item) => item !== "Pick a size first");
    const early = items();
    added += early.length;
    const told = `${JSON.stringify(start)} ${order.join(" ")}: saw ${atTaps}, then ${atStart}, got ${early}`;
    assert.ok(early.length <= 1, told);
    const screens = new Set([...atTaps, atStart, screen()]);
    if (early.length) assert.deepEqual(screens, new Set(early), told);
    else if (atTaps.length && size.value && !order.includes("refill")) assert.ok(screens.size > 1, told);
    // A first tap the moment after.
    if (atTaps.length) return;
    add.click();
    if (items().length) assert.deepEqual(items(), [atStart], told);
  };
  const all = (length: number): Order[] =>
    length === 0 ? [[]] : all(length - 1).flatMap((order) => orders.map((one) => [...order, one]));
  for (const start of starts) for (const order of all(5)) play(start, order);
  assert.ok(added > 1_500, `only ${added} adds`);
});

test("each card's Add on the gift guide is carried out, with a pick made later on another card", () => {
  const { page, first, second } = giftGuide();
  page.pick(first.size, "L");
  first.add.click();
  page.pick(second.color, "Navy");
  page.pick(second.size, "M");
  second.add.click();
  assert.deepEqual([first, second].map(({ add }) => add.dimmed), [1, 1]);
  page.works();
  assert.deepEqual(page.cart, ["White L", "Navy M"]);
  assert.deepEqual([first, second].map(({ add }) => add.dimmed), [0, 0]);
});

test("a pick on a card cancels only that card's Add", () => {
  const { page, first, second } = giftGuide();
  page.pick(first.size, "L");
  first.add.click();
  page.pick(second.size, "M");
  second.add.click();
  page.pick(first.color, "Navy");
  page.works();
  assert.deepEqual(page.cart, ["White M"]);
});

test("a card's Add isn't carried out with a color or size its boxes didn't show", () => {
  const { page, first, second } = giftGuide();
  first.color.value = "Navy"; // After Back: no change is reported.
  page.pick(first.size, "L");
  first.add.click();
  second.color.value = "Navy";
  second.size.value = "M";
  second.add.click();
  page.works();
  assert.deepEqual(page.cart, []);
});

test("a size that is no longer offered is left alone", () => {
  const { page, size, held } = productPage({ size: "S" });
  page.draws.length = 0; // React has nothing new to draw.
  page.pick(size, "L");
  size.offers = ["S", "M"];
  size.value = "S";
  assert.deepEqual(page.works(), []);
  assert.equal(held.size, "S");
  assert.equal(size.value, "S");
});

test("a pick made while the kept ones are being carried out counts too, but an add after it doesn't", () => {
  const { page, held, size, add } = productPage();
  page.pick(size, "L");
  page.step();
  page.pick(size, "M");
  add.click();
  page.works();
  assert.equal(held.size, "M");
  assert.deepEqual(page.cart, []);
});

test("later taps go straight through", () => {
  const { page, add, menu } = productPage({ size: "M" });
  add.click();
  page.works();
  menu.click();
  menu.click();
  assert.deepEqual(page.reached, ["click Add", "click Menu", "click Menu"]);
});

test("a finger still tapping doesn't shut the menu or cart it has just opened", () => {
  for (const name of ["menu", "cart"] as const) {
    const opened = productPage();
    const { page, link } = opened;
    const button = opened[name];
    button.click();
    page.step();
    assert.equal(page.send("click", button).stopped, true); // Just as the page takes over.
    page.works();
    const early = [`click ${button.name}`];
    page.wait(5_000); // However long the page takes to draw it, within reason.
    assert.equal(page.send("click", button).stopped, true);
    page.frame();
    page.wait(OPENING_PAUSE_MS - 1);
    assert.equal(page.send("click", button).stopped, true);
    assert.equal(page.send("click", button, 0).stopped, true); // A key.
    link.click(); // Such as one in the menu.
    assert.deepEqual(page.reached, [...early, "click Shop"]);
    page.wait(1);
    assert.equal(page.send("click", button, 1, page.now() - 1).stopped, true); // Tapped before, heard only now.
    button.click();
    button.click();
    assert.equal(page.reached.length, 4);
  }
});

test("a button works again even if the page is never drawn", () => {
  const { page, menu } = productPage();
  menu.click();
  page.works();
  page.wait(EARLY_TAP_LIMIT_MS);
  menu.click();
  assert.deepEqual(page.reached, ["click Menu", "click Menu"]);
});

test("after an add only its own button ignores taps: the cart it opens does that itself", () => {
  const { page, add, checkout, menu } = productPage({ size: "M" });
  add.click();
  page.works();
  page.frame();
  assert.equal(page.send("click", add).stopped, true);
  checkout.click();
  menu.click();
  assert.deepEqual(page.reached, ["click Add", "click Checkout", "click Menu"]);
});

test("an add that is too old doesn't keep the cart shut", () => {
  const { page, add, cart } = productPage({ size: "M" });
  add.click();
  page.wait(EARLY_TAP_LIMIT_MS + 1);
  cart.click();
  assert.deepEqual(page.works(), ["click Cart"]);
});

test("with no tap to carry out and nothing changed, nothing is ignored", () => {
  const { page, size, checkout } = productPage();
  page.pick(size, "L");
  page.works();
  checkout.click();
  assert.deepEqual(page.reached, ["change Size L", "click Checkout"]);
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
  const again = productPage({ size: "M" });
  again.add.click();
  again.page.wait(EARLY_TAP_LIMIT_MS);
  assert.deepEqual(again.page.works(), ["click Add"]);
});

test("an add is forgotten once the shopper has moved on", () => {
  const link = productPage({ size: "M" });
  link.add.click();
  link.link.click();
  assert.deepEqual(link.page.works(), []);
  const away = productPage({ size: "M" });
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
  const { page, add } = productPage({ size: "M" });
  add.click();
  add.isConnected = false;
  assert.deepEqual(page.works(), []);
  const { page: other, menu } = productPage();
  menu.click();
  menu.isConnected = false;
  assert.deepEqual(other.works(), []);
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

test("only what picks a size or color, the adds, the cart button and the menu carry the mark", () => {
  const pages = readdirSync("app", { recursive: true, encoding: "utf8" }).filter((file) => /\.(tsx|jsx|js)$/.test(file));
  const marks = pages.flatMap((file) =>
    (readFileSync(`app/${file}`, "utf8").match(/data-early-tap(="\w+"|=\{.*\})?/g) ?? []).map(
      (mark) => `app/${file} ${mark.replace(/^data-early-tap=?"?|"$/g, "")}`
    )
  );
  // Before adding one: could it lead to payment, to the game, or undo what the shopper did?
  assert.deepEqual(marks.sort(), [
    "app/components/cart/CartButton.tsx open",
    "app/components/layout/Navbar.tsx open",
    "app/components/product/AddToCartButton.tsx add",
    "app/gift-guide/GiftPickCard.tsx add",
    "app/gift-guide/GiftPickCard.tsx color",
    "app/gift-guide/GiftPickCard.tsx size",
    "app/products/[handle]/ProductPageClient.tsx color",
    "app/products/[handle]/ProductPageClient.tsx size",
    "app/products/[handle]/ProductPageClient.tsx {colorChosenBy(image) ? 'color' : undefined}",
  ]);
});

test("each Add says what its own press adds, and each color button the color it picks", () => {
  const button = readFileSync("app/components/product/AddToCartButton.tsx", "utf8");
  assert.match(button, /data-early-tap="add"\s+data-early-color=\{product\.color\}\s+data-early-size=\{product\.size\}\s+onClick=\{handleAddToCart\}/);
  assert.match(button, /const cartItem: CartItem = \{[^}]*size: product\.size,\s+color: product\.color,\s+\};\s+addToCart\(cartItem\);/);
  const card = readFileSync("app/gift-guide/GiftPickCard.tsx", "utf8");
  assert.ok(card.includes("<div data-early-card "));
  assert.match(card, /data-early-tap="add"\s+data-early-color=\{color \?\? undefined\}\s+data-early-size=\{chosenSize \|\| undefined\}\s+onClick=\{add\}/);
  assert.ok(card.includes("cartLineFor({ product, ...lineInputs(product), color, size: chosenSize });"));
  const page = readFileSync("app/products/[handle]/ProductPageClient.tsx", "utf8");
  assert.match(page, /data-early-tap="color"\s+value=\{color\}\s+onClick=\{\(\) => onColorSelect\(color\)\}/);
  assert.match(page, /value=\{colorChosenBy\(image\) \?\? undefined\}/);
  assert.ok(page.includes("const color = images[index] && colorChosenBy(images[index]);"));
});

test("the layout runs the script in every page's head, and carries taps out after the cart is back", () => {
  const layout = readFileSync("app/layout.tsx", "utf8");
  const head = layout.slice(layout.indexOf("<head>"), layout.indexOf("</head>"));
  assert.ok(head.includes("<script dangerouslySetInnerHTML={{ __html: EARLY_TAPS_SCRIPT }} />"));
  assert.ok(layout.indexOf("<EarlyTaps />") > layout.indexOf("</CartProvider>"));
});

test("an add kept from before the visit counter has loaded is counted once it has", () => {
  const cart = readFileSync("app/components/cart/CartProvider.tsx", "utf8");
  assert.ok(cart.includes("void trackOnceStarted('product_added_to_cart', {"));
});
