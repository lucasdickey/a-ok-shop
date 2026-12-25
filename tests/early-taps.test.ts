/*
 * The script that keeps taps made before the page's buttons work (app/lib/early-taps.ts). These tests run it in a
 * stand-in page: controls with marks, a clock, and a "React" that, once the page works, notes what reaches it.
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

class Card {
  readonly boxes: Control[] = [];
  querySelectorAll() {
    return this.boxes;
  }
}

class Control {
  isConnected = true;
  dimmed = 0;
  /** The gift guide's card it is on, if any. */
  card: Card | null = null;
  private shown = "";
  private readonly send: (type: string, target: Control) => void;
  readonly name: string;
  readonly tagName: string;
  readonly attributes: Record<string, string>;
  /** What a select offers, besides its empty first option. */
  readonly offers: string[];
  /** The option the server sent as selected. */
  served = "";
  constructor(send: Control["send"], name: string, tagName: string, attributes: Record<string, string>, options: string[]) {
    this.send = send;
    this.name = name;
    this.tagName = tagName;
    this.attributes = attributes;
    this.offers = options;
  }
  get value() {
    return this.shown;
  }
  /** As in a browser: a select takes only a value it offers. */
  set value(value: string) {
    this.shown = this.offers.includes(value) ? value : "";
  }
  get options() {
    return ["", ...this.offers].map((value) => ({ value, defaultSelected: value === this.served }));
  }
  get selectedIndex() {
    return this.offers.indexOf(this.shown) + 1;
  }
  getAttribute(name: string) {
    return this.attributes[name] ?? null;
  }
  contains(other: Control) {
    return other === this;
  }
  closest(selector: string): Control | Card | null {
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
  /** What reached React, in order: "click Add", "change Size L". */
  const reached: string[] = [];
  let now = 1_000;
  const frames: Array<() => void> = [];
  const on = (type: string, listener: Listener) => void listeners[type].push(listener);
  const off = (type: string, listener: Listener) => void (listeners[type] = listeners[type].filter((one) => one !== listener));
  const boxes: Control[] = [];
  const document = {
    visibilityState: "visible",
    addEventListener: on,
    removeEventListener: off,
    querySelectorAll: () => boxes,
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
    if (!event.stopped) reached.push([type, target.name, target.value].filter(Boolean).join(" "));
    return event;
  };
  const page = {
    reached,
    send,
    /** The marked selects on the page. */
    boxes,
    control: (name: string, tag: string, mark?: string, more: Record<string, string> = {}, options: string[] = []) =>
      new Control(send, name, tag, { ...(mark ? { "data-early-tap": mark } : {}), ...more }, options),
    pick: (select: Control, value: string) => {
      select.value = value;
      send("change", select);
    },
    wait: (ms: number) => void (now += ms),
    /** The browser draws the page. */
    draw: () => frames.splice(0).forEach((run) => run()),
    now: () => now,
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
  page.boxes.push(size);
  return {
    page,
    size,
    black: page.control("Black", "BUTTON", "pick"),
    white: page.control("White", "BUTTON", "pick"),
    navyPhoto: page.control("Navy photo", "BUTTON", "pick"),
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

test("the add takes the last size and color picked before it, also by a photo", () => {
  const { page, size, black, white, navyPhoto, add } = productPage();
  black.click();
  page.pick(size, "S");
  white.click();
  page.pick(size, "M");
  navyPhoto.click();
  add.click();
  assert.deepEqual(page.works(), ["change Size M", "click Navy photo", "click Add"]);
});

test("a size or color picked after the add cancels it, until Add is tapped again", () => {
  const color = productPage();
  color.page.pick(color.size, "L");
  color.add.click();
  color.navyPhoto.click();
  assert.equal(color.add.dimmed, 0);
  assert.deepEqual(color.page.works(), ["change Size L", "click Navy photo"]);
  const { page, size, add } = productPage();
  page.pick(size, "S");
  add.click();
  page.pick(size, "M");
  assert.equal(page.earlyChoice(), true);
  add.click();
  assert.deepEqual(page.works(), ["change Size M", "click Add"]);
  const between = productPage();
  between.page.pick(between.size, "L");
  between.add.click();
  between.page.step();
  between.white.click(); // While the kept taps are being carried out.
  while (between.page.step());
  assert.deepEqual(between.page.reached, ["change Size L", "click White"]);
});

test("a size that is no longer offered is left alone", () => {
  const { page, size } = productPage();
  page.pick(size, "L");
  size.value = "S";
  size.offers.splice(0, 3, "S", "M");
  assert.deepEqual(page.works(), []);
  assert.equal(size.value, "S");
});

test("an early tap reaches React only when it is carried out, and later taps go straight through", () => {
  const { page, add, menu } = productPage();
  add.click();
  assert.deepEqual(page.reached, []);
  assert.deepEqual(page.works(), ["click Add"]);
  menu.click();
  menu.click();
  assert.deepEqual(page.reached, ["click Add", "click Menu", "click Menu"]);
  page.step();
  assert.equal(page.reached.length, 3);
});

test("a finger still tapping doesn't shut the menu or cart it has just opened", () => {
  for (const name of ["menu", "cart"] as const) {
    const opened = productPage();
    const { page, link } = opened;
    const button = opened[name];
    button.click();
    page.works();
    const early = [`click ${button.name}`];
    page.wait(5_000); // However long the page takes to draw it.
    assert.equal(page.send("click", button).stopped, true);
    page.draw();
    page.wait(OPENING_PAUSE_MS - 1);
    assert.equal(page.send("click", button).stopped, true);
    page.send("click", button, 0); // A key.
    link.click(); // Such as one in the menu.
    assert.deepEqual(page.reached, [...early, `click ${button.name}`, "click Shop"]);
    page.wait(1);
    assert.equal(page.send("click", button, 1, page.now() - 1).stopped, true); // Tapped before, heard only now.
    button.click();
    button.click();
    assert.equal(page.reached.length, 5);
  }
});

test("after an add nothing is ignored here: the cart it opens does that itself", () => {
  const { page, add, checkout, menu } = productPage();
  add.click();
  page.works();
  page.draw();
  checkout.click();
  menu.click();
  assert.deepEqual(page.reached, ["click Add", "click Checkout", "click Menu"]);
});

/** Two cards of the gift guide, each with a color box, a size box and an Add. */
function giftGuide() {
  const page = openPage();
  const [first, second] = ["first", "second"].map((name) => {
    const controls = {
      color: page.control(`Color, ${name}`, "SELECT", "pick", {}, ["White", "Navy"]),
      size: page.control(`Size, ${name}`, "SELECT", "pick", {}, ["S", "M", "L"]),
      add: page.control(`Add, ${name}`, "BUTTON", "add"),
    };
    controls.color.value = controls.color.served = "White";
    const card = new Card();
    card.boxes.push(controls.color, controls.size);
    page.boxes.push(controls.color, controls.size);
    Object.values(controls).forEach((control) => (control.card = card));
    return controls;
  });
  return { page, first, second };
}

test("each card's Add on the gift guide is carried out, with a pick made later on another card", () => {
  const { page, first, second } = giftGuide();
  page.pick(first.size, "L");
  first.add.click();
  page.pick(second.size, "M");
  second.add.click();
  assert.deepEqual([first, second].map(({ add }) => add.dimmed), [1, 1]);
  const done = page.works();
  assert.deepEqual(done.slice(-2), ["click Add, first", "click Add, second"]);
  assert.deepEqual(done.slice(0, -2).sort(), [
    "change Color, first White",
    "change Color, second White",
    "change Size, first L",
    "change Size, second M",
  ]);
  assert.deepEqual([first, second].map(({ add }) => add.dimmed), [0, 0]);
});

test("a pick on a card cancels only that card's Add", () => {
  const { page, first, second } = giftGuide();
  page.pick(first.size, "L");
  first.add.click();
  page.pick(second.size, "M");
  second.add.click();
  page.pick(first.color, "Navy");
  assert.deepEqual(page.works().filter((what) => what.startsWith("click")), ["click Add, second"]);
});

test("a color the browser put back in a card's box goes with an early size or Add", () => {
  const sized = giftGuide();
  sized.first.color.value = "Navy"; // After Back: no change is reported.
  sized.page.pick(sized.first.size, "L");
  sized.first.color.value = "White"; // React shows its own value as it takes over.
  assert.deepEqual(sized.page.works().sort(), ["change Color, first Navy", "change Size, first L"]);
  const added = giftGuide();
  added.first.color.value = "Navy";
  added.first.size.value = "M";
  added.first.add.click();
  assert.deepEqual(added.page.works(), ["change Color, first Navy", "change Size, first M", "click Add, first"]);
});

test("an early pick or add keeps a choice saved earlier from being brought back", () => {
  assert.equal(productPage().page.earlyChoice(), false);
  const picked = productPage();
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

test("once a saved choice may come back, picks and adds go straight to the page, which adds what it shows", () => {
  const { page, size, add, menu } = productPage();
  menu.click();
  assert.equal(page.earlyChoice(), false);
  add.click();
  page.pick(size, "L");
  assert.deepEqual(page.reached, ["click Add", "change Size L"]);
  while (page.step());
  assert.equal(page.reached.length, 2); // Nor is the menu opened over it.
});

test("a finger on the cart or menu button just as the page takes over still opens it, once", () => {
  for (const name of ["menu", "cart"] as const) {
    const opened = productPage();
    const { page } = opened;
    const button = opened[name];
    button.click();
    assert.equal(page.earlyChoice(), false);
    assert.equal(page.send("click", button).stopped, true);
    page.works();
    page.draw();
    page.wait(270);
    page.send("click", button);
    assert.deepEqual(page.reached, [`click ${button.name}`]);
  }
});

test("Add tapped again after React has redrawn a card's boxes keeps the picks made before", () => {
  const { page, first } = giftGuide();
  page.pick(first.color, "Navy");
  page.pick(first.size, "L");
  first.add.click();
  assert.equal(page.earlyChoice(), true);
  first.color.value = "White"; // React's own first values, before the kept taps are carried out.
  first.size.value = "";
  first.add.click();
  assert.deepEqual(page.works(), ["change Color, first Navy", "change Size, first L", "click Add, first"]);
});

/** A link that names size M, after Back: the browser has put back the L picked before, without a word to React. */
function refilledPage() {
  const all = productPage();
  all.size.served = "M";
  all.size.value = "L";
  return all;
}

test("an Add isn't kept while the box shows a size the browser put back, also after a color", () => {
  const { page, size, white, menu, add } = refilledPage();
  menu.click();
  add.click();
  white.click();
  add.click();
  assert.equal(add.dimmed, 0);
  size.value = "M";
  assert.deepEqual(page.works(), ["click White"]);
});

test("nor does it reach React before the box is put right", () => {
  const { page, size, add } = refilledPage();
  assert.equal(page.earlyChoice(), false);
  add.click();
  assert.deepEqual(page.reached, []);
  size.value = "M";
  add.click();
  assert.deepEqual(page.reached, ["click Add"]);
});

test("an Add is kept with the size the address names, or once the shopper has picked one, also while it is carried out", () => {
  const link = productPage();
  link.size.served = link.size.value = "M";
  link.add.click();
  assert.deepEqual(link.page.works(), ["click Add"]);
  const { page, size, add } = refilledPage();
  page.pick(size, "S");
  assert.equal(page.step(), true);
  add.click();
  assert.deepEqual(page.reached.splice(0), ["change Size S"]);
  assert.deepEqual(page.works(), ["click Add"]);
});

test("a size the browser puts back over an early pick isn't added, nor the pick it hides", () => {
  const { page, size, add } = refilledPage();
  size.value = "M";
  page.pick(size, "S");
  size.value = "L"; // The page has arrived whole.
  add.click();
  assert.equal(add.dimmed, 0);
  assert.deepEqual(page.works(), ["change Size S"]);
});

test("an Add kept before the browser refills the box is forgotten as React takes over", () => {
  const plain = refilledPage();
  plain.size.value = "M";
  plain.add.click();
  plain.size.value = "L";
  assert.equal(plain.page.earlyChoice(), false);
  assert.deepEqual(plain.page.works(), []);
  const { page, first, second } = giftGuide();
  page.pick(first.size, "M");
  first.add.click();
  page.pick(second.size, "M");
  second.add.click();
  first.color.value = "Navy";
  assert.equal(page.earlyChoice(), true);
  assert.deepEqual(page.works().filter((what) => what.startsWith("click")), ["click Add, second"]);
});

test("an Add tapped twice survives React's own first drawing of the box", () => {
  const { page, size, add } = productPage();
  page.pick(size, "L");
  add.click();
  assert.equal(page.earlyChoice(), true);
  size.value = "";
  add.click();
  assert.deepEqual(page.works(), ["change Size L", "click Add"]);
});

test("a card's Add takes what its boxes show, also over an earlier pick", () => {
  const { page, first } = giftGuide();
  page.pick(first.size, "L");
  first.color.value = "Navy";
  first.add.click();
  assert.deepEqual(page.works().sort(), ["change Color, first Navy", "change Size, first L", "click Add, first"]);
});

test("opening the size box after Add cancels the add, as it may be about to change", () => {
  const { page, size, add } = productPage();
  page.pick(size, "L");
  add.click();
  page.send("click", size);
  assert.deepEqual(page.works(), ["change Size L"]);
});

test("an add that is too old neither keeps a saved choice away nor the cart shut", () => {
  const { page, add, cart } = productPage();
  add.click();
  page.wait(EARLY_TAP_LIMIT_MS + 1);
  cart.click();
  assert.equal(page.earlyChoice(), false);
  assert.deepEqual(page.works(), ["click Cart"]);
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
    "app/gift-guide/GiftPickCard.tsx pick",
    "app/gift-guide/GiftPickCard.tsx pick",
    "app/products/[handle]/ProductPageClient.tsx pick",
    "app/products/[handle]/ProductPageClient.tsx pick",
    "app/products/[handle]/ProductPageClient.tsx {colorChosenBy(image) ? 'pick' : undefined}",
  ]);
});

test("the layout runs the script in every page's head, and carries taps out after the cart is back", () => {
  const layout = readFileSync("app/layout.tsx", "utf8");
  const head = layout.slice(layout.indexOf("<head>"), layout.indexOf("</head>"));
  assert.ok(head.includes("<script dangerouslySetInnerHTML={{ __html: EARLY_TAPS_SCRIPT }} />"));
  assert.ok(layout.indexOf("<EarlyTaps />") > layout.indexOf("</CartProvider>"));
});

test("a photo is marked just when a tap on it chooses its color, and the gift guide's cards are told apart", () => {
  const product = readFileSync("app/products/[handle]/ProductPageClient.tsx", "utf8");
  assert.ok(product.includes("const color = images[index] && colorChosenBy(images[index]);"));
  assert.ok(readFileSync("app/gift-guide/GiftPickCard.tsx", "utf8").includes("<div data-early-card "));
});

test("an add kept from before the visit counter has loaded is counted once it has", () => {
  const cart = readFileSync("app/components/cart/CartProvider.tsx", "utf8");
  assert.ok(cart.includes("void trackOnceStarted('product_added_to_cart', {"));
});
