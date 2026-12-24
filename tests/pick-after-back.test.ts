import { before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as jsxRuntime from "react/jsx-runtime";
import ts from "typescript";
import { lineInputs } from "@/app/lib/cart-line";
import { getProductByHandle } from "@/app/lib/catalog";
import { productLinkHrefs } from "@/app/lib/product-link";
import { productPagePhotoOrder } from "@/app/lib/product-photo";

/*
 * A shopper picked Black, size M, on a tee, opened another and pressed Back: the first colour was there again, with
 * no size, and that is what Add to Cart added. Clothes can't be returned, so Back and Forward bring back what the
 * shopper last saw on that visit to the page, and never a pick from another visit.
 *
 * These tests press the product page's and the gift card's own buttons. Their files are compiled here and run in a
 * stand-in for a browser tab, with its history, and for React's state and effects. As Next.js does, the tab draws a
 * page after Back from what the server sent when it was first opened, whatever its address says by then, and it wipes
 * what a page added to its own entry in the history when it has to fetch that page again (`refetch`).
 */

const PAGE = "app/products/[handle]/ProductPageClient.tsx";
const CARD = "app/gift-guide/GiftPickCard.tsx";
const CHOICE = "app/lib/product-choice.ts";

type Props = Record<string, any>;
type Element = { type: unknown; props: Props };
type Component = (props: Props) => unknown;
type Exports = Record<string, any>;

// --- React's state and effects ------------------------------------------------------------------------------

type Effect = { deps?: unknown[]; cleanup?: unknown };
type Instance = { slots: any[]; next: number; effects: Array<() => void> };
let drawing: Instance;
let changed = false;
const slot = <T,>(first: () => T): { at: number; slots: any[] } => {
  const { slots } = drawing;
  const at = drawing.next++;
  if (!(at in slots)) slots[at] = first();
  return { at, slots };
};
const react = {
  useState(first: unknown) {
    const { at, slots } = slot(() => (typeof first === "function" ? first() : first));
    const set = (value: unknown) => {
      if (Object.is(slots[at], value)) return;
      slots[at] = value;
      changed = true;
    };
    return [slots[at], set];
  },
  useRef(current: unknown) {
    const { at, slots } = slot(() => ({ current }));
    return slots[at];
  },
  useMemo: (make: () => unknown) => make(),
  useEffect(run: () => unknown, deps?: unknown[]) {
    const { at, slots } = slot<Effect>(() => ({}));
    const effect: Effect = slots[at];
    if (effect.deps && deps && deps.every((dep, i) => Object.is(dep, effect.deps![i]))) return;
    effect.deps = deps;
    drawing.effects.push(() => {
      if (typeof effect.cleanup === "function") effect.cleanup();
      effect.cleanup = run();
    });
  },
};

/** What a page shows, drawn until nothing changes, as React does. */
function mount(root: Element) {
  const instances = new Map<string, Instance>();
  let shown: Element[] = [];
  const walk = (node: unknown, path: string): Element[] => {
    if (Array.isArray(node)) return node.flatMap((child, i) => walk(child, `${path}/${child?.key ?? i}`));
    if (!node || typeof node !== "object" || !("props" in node)) return [];
    const element = node as Element;
    if (typeof element.type !== "function") return [element, ...walk(element.props.children, `${path}/${String(element.type)}`)];
    const here = `${path}/${element.type.name}`;
    if (!instances.has(here)) instances.set(here, { slots: [], next: 0, effects: [] });
    drawing = instances.get(here)!;
    drawing.next = 0;
    return walk((element.type as Component)(element.props), here);
  };
  const settle = () => {
    do {
      changed = false;
      shown = walk(root, "");
      // A child's effects run before its parent's.
      for (const instance of Array.from(instances.values()).reverse()) instance.effects.splice(0).forEach((run) => run());
    } while (changed);
  };
  settle();
  finishTasks();
  return {
    find: (match: (element: Element) => boolean): Element => {
      const found = shown.find(match);
      assert.ok(found, "not on the page");
      return found;
    },
    press: (run: () => void) => {
      run();
      settle();
      finishTasks();
    },
    unmount: () =>
      instances.forEach(({ slots }) => slots.forEach((held) => typeof held?.cleanup === "function" && held.cleanup())),
  };
}
type Mounted = ReturnType<typeof mount>;

let tasks: Array<() => void> = [];
const finishTasks = () => tasks.splice(0).forEach((run) => run());

// --- The browser's tab --------------------------------------------------------------------------------------

type Entry = { path: string; search: string; state: object | null; draw: () => Element };
let entries: Entry[];
let at: number;
let stored: Map<string, string>;
let listeners: Array<{ type: string; hear: () => void }>;
let page: Mounted | null;
let cart: Props[];
let app: { ProductPageContent: Component; GiftPickCard: Component; pageOpened: () => void };
const say = (type: string) => listeners.filter((listener) => listener.type === type).forEach(({ hear }) => hear());

const windowStandIn = {
  get location() {
    const { path, search } = entries[at];
    return { pathname: path, search, hash: "", href: `https://a-ok.ai${path}${search}` };
  },
  history: {
    get state() {
      return entries[at].state;
    },
    replaceState(state: object | null, _title: string, url?: string) {
      const to = new URL(url ?? windowStandIn.location.href, "https://a-ok.ai");
      Object.assign(entries[at], { state, path: to.pathname, search: to.search });
    },
  },
  sessionStorage: {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
  },
  addEventListener: (type: string, hear: () => void) => void listeners.push({ type, hear }),
  removeEventListener: (type: string, hear: () => void) => {
    listeners = listeners.filter((listener) => listener.type !== type || listener.hear !== hear);
  },
};

const compiled = new Map<string, { code: string; real: Exports }>();
before(async () => {
  for (const file of [PAGE, CARD, CHOICE]) {
    const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    });
    const real: Exports = { react, "react/jsx-runtime": jsxRuntime };
    // The shop's libraries are real; other components are their names.
    for (const [, name] of Array.from(outputText.matchAll(/require\("([^"]+)"\)/g))) {
      real[name] ??= name.startsWith("@/app/lib/")
        ? await import(name)
        : {
            __esModule: true,
            default: name.split("/").pop(),
            CanadaSizesNote: "CanadaSizesNote",
            useCart: () => ({ cart, addToCart: (line: Props) => void cart.push(line) }),
          };
    }
    compiled.set(file, { code: outputText, real });
  }
});

/** A document: the shop's scripts, started afresh, on a page the browser `loaded` in one of its three ways. */
function load(loaded: "navigate" | "reload" | "back_forward") {
  listeners = [];
  const run = (file: string, given: Exports = {}): Exports => {
    const { code, real } = compiled.get(file)!;
    const exports: Exports = {};
    new Function("require", "exports", "window", "performance", "queueMicrotask", code)(
      (name: string) => given[name] ?? real[name],
      exports,
      windowStandIn,
      { getEntriesByType: () => [{ type: loaded }] },
      (task: () => void) => void tasks.push(task)
    );
    return exports;
  };
  const choice = { "@/app/lib/product-choice": run(CHOICE) };
  app = {
    ProductPageContent: run(PAGE, choice).ProductPageContent,
    GiftPickCard: run(CARD, choice).default,
    pageOpened: choice["@/app/lib/product-choice"].forgetPastReturn ?? (() => {}), // SiteChrome's, for each page.
  };
  show();
}

function show() {
  page = mount(entries[at].draw());
  app.pageOpened();
}

const element = (type: unknown, props: Props): Element => ({ type, props });

/** A page of the shop, as the server draws it for an address. */
function serverPage(address: string): Entry {
  const { pathname, search, searchParams } = new URL(address, "https://a-ok.ai");
  const handle = pathname.replace("/products/", "");
  if (handle === pathname) {
    const cards = GUIDE.map((name) => getProductByHandle(name)!);
    const draw = () =>
      element("main", { children: cards.map((product, index) => ({ ...element(app.GiftPickCard, { product, index, priority: false, sourceTag: "gift-guide" }), key: product.handle })) });
    return { path: pathname, search, state: null, draw };
  }
  const product = getProductByHandle(handle)!;
  const { variants, price } = lineInputs(product);
  const images = productPagePhotoOrder(product.images.edges.map(({ node }) => node)).map((photo) => ({ ...photo, alt: photo.altText }));
  const values = (name: string) => product.options!.find((option) => option.name === name)!.values;
  const props = {
    product, images, variants, price, colorOptions: values("Color"), sizeOptions: values("Size"), colorAvailability: {}, sizeAvailability: {},
    isClothingItem: true, hasSizeOptions: true, hasColorOptions: true,
    requestedColor: searchParams.get("color") ?? undefined, requestedSize: searchParams.get("size") ?? undefined,
  };
  return { path: pathname, search, state: null, draw: () => element(app.ProductPageContent, props) };
}

const TEE = "/products/a-ok-world-model-tee";
const OTHER = "/products/a-ok-key-rotation-tee";
const GUIDE = ["a-ok-fine-tuning-tee", "a-ok-world-model-tee", "a-ok-key-rotation-tee"];

/** Follows a link inside the shop. */
function link(address: string) {
  entries = [...entries.slice(0, at + 1), serverPage(address)];
  at = entries.length - 1;
  page?.unmount();
  show();
}
/** Presses Back (-1) or Forward (1) inside the shop, `during` which the old page is still there to press. */
function go(step: number, { refetch = false, during = () => {} } = {}) {
  at += step;
  say("popstate");
  during();
  const { path, search } = entries[at];
  if (refetch) entries[at] = serverPage(path + search);
  page!.unmount();
  show();
}
/** Goes to a #section of the page on screen, or back from one: another entry, the same page. */
function goToSection(step: number) {
  if (step > 0) entries = [...entries.slice(0, at + 1), { ...entries[at], state: null }];
  at += step;
  page!.press(() => say("popstate"));
}
/** Opens an address from outside the shop, or typed in. */
function open(address: string) {
  entries = [...entries.slice(0, at + 1), serverPage(address)];
  at = entries.length - 1;
  load("navigate");
}
/** The page on screen, asked of the server again at the address it has now. */
function loadAgain(how: "reload" | "back_forward") {
  const { path, search, state } = entries[at];
  entries[at] = { ...serverPage(path + search), state };
  load(how);
}

const named = (name: string) => (e: Element) => typeof e.type === "string" && e.type === name;
const pickColor = (color: string) =>
  page!.press(() => page!.find((e) => e.props["aria-label"] === `Select ${color} color`).props.onClick());
const pickSize = (size: string) =>
  page!.press(() => page!.find((e) => e.props.id === "size-select").props.onChange({ target: { value: size } }));

/** The tee on screen: its address, chosen colour and size, picture, bar at the bottom and cart line, which must agree. */
function tee() {
  const address = windowStandIn.location.search;
  const color = page!.find((e) => e.props["aria-pressed"] === true && /^Select /.test(e.props["aria-label"])).props.title as string;
  const size = page!.find((e) => e.props.id === "size-select").props.value as string;
  const button = page!.find(named("AddToCartButton")).props;
  const picture = page!.find(named("ProductPhoto")).props.alt as string;
  assert.ok(picture.startsWith(color), `the picture (${picture}) is in ${color}`);
  assert.deepEqual([button.product.color, button.product.size ?? ""], [color, size], "what Add to Cart adds");
  assert.deepEqual([button.barLabel.color, button.sizePicker.value ?? ""], [color, size], "the bar at the bottom");
  const inAddress = new URLSearchParams(address).get("color");
  if (inAddress) assert.equal(inAddress, color, "the colour in the address");
  return { address, color, size };
}

/** A gift card on screen: its colour and size, and the colour of its picture. */
function card(handle: string) {
  const [color, size] = ["color", "size"].map((part) => page!.find((e) => e.props.id === `gift-${handle}-${part}`).props.value as string);
  assert.equal(page!.find((e) => e.type === "ProductCard" && e.props.product.handle === handle).props.color, color);
  return { color, size };
}
const pickOnCard = (handle: string, part: "color" | "size", value: string) =>
  page!.press(() => page!.find((e) => e.props.id === `gift-${handle}-${part}`).props.onChange({ target: { value } }));
/** Presses one of a card's links to its product's page: "Size chart and details", or its photo or name (ProductCard's). */
function pressCardLink(handle: string, which: "ProductLink" | "ProductCard") {
  const { props } = page!.find((e) => e.type === which && (e.props.handle ?? e.props.product.handle) === handle);
  link(productLinkHrefs(handle, props.color, props.size).clickHref);
}

beforeEach(() => {
  entries = [];
  at = -1;
  stored = new Map();
  page = null;
  cart = [];
});

// --- The tests ----------------------------------------------------------------------------------------------

test("Back and Forward bring back the colour and size picked on each tee: address, picture, bar and cart", () => {
  open(`${TEE}?color=White&src=x01`);
  assert.deepEqual(tee(), { address: "?color=White&src=x01", color: "White", size: "" });
  pickColor("Black");
  pickSize("M");
  link(`${OTHER}?color=Red`);
  pickColor("Yellow");
  pickSize("XL");
  go(-1);
  assert.deepEqual(tee(), { address: "?color=Black&src=x01", color: "Black", size: "M" });
  go(1);
  assert.deepEqual(tee(), { address: "?color=Yellow", color: "Yellow", size: "XL" });
  go(-1);
  assert.deepEqual(tee(), { address: "?color=Black&src=x01", color: "Black", size: "M" });
});

test("a size picked in the colour the link opened on comes back too, and a plain address stays plain", () => {
  open(`${TEE}?color=White`);
  pickSize("L");
  link(OTHER);
  pickColor("Yellow");
  pickSize("S");
  go(-1);
  assert.deepEqual(tee(), { address: "?color=White", color: "White", size: "L" });
  go(1);
  assert.deepEqual(tee(), { address: "", color: "Yellow", size: "S" });
});

test("a tee opened twice keeps two picks: Back and Forward show what the shopper last saw on that visit", () => {
  open(`${TEE}?color=White`);
  pickColor("Black");
  pickSize("M");
  link("/gift-guide");
  link(`${TEE}?color=Red`);
  assert.deepEqual(tee(), { address: "?color=Red", color: "Red", size: "" }, "a link opens on its own colour");
  go(-1);
  go(-1);
  assert.deepEqual(tee(), { address: "?color=Black", color: "Black", size: "M" });
  go(1);
  go(1);
  pickColor("Yellow");
  pickSize("L");
  go(-1);
  go(-1);
  assert.deepEqual(tee(), { address: "?color=Black", color: "Black", size: "M" }, "not the second visit's Yellow, L");
  go(1);
  go(1);
  assert.deepEqual(tee(), { address: "?color=Yellow", color: "Yellow", size: "L" });
});

test("a colour chosen on the guide's card isn't swapped for one picked on the tee before", () => {
  const [first] = GUIDE;
  open(`/products/${first}`);
  pickColor("Blue");
  pickSize("M");
  link("/gift-guide");
  pickOnCard(first, "color", "Green");
  link(`/products/${first}?color=Green`);
  link(OTHER);
  go(-1);
  assert.deepEqual(tee(), { address: "?color=Green", color: "Green", size: "" });
});

test("nor is the colour an ad's link named, after Back in the shop and after Back from Stripe's page", () => {
  open(TEE);
  pickColor("Black");
  pickSize("M");
  open(`${TEE}?color=Red&src=ad`);
  link(OTHER);
  go(-1);
  const asLinked = { address: "?color=Red&src=ad", color: "Red", size: "" };
  assert.deepEqual(tee(), asLinked);
  loadAgain("back_forward");
  assert.deepEqual(tee(), asLinked);
});

test("a visit on the plain address, left without a size, doesn't get the size of a later visit", () => {
  open(TEE);
  const { color } = tee();
  link("/gift-guide");
  link(`${TEE}?color=Black`);
  pickSize("M");
  go(-1);
  go(-1);
  assert.deepEqual(tee(), { address: "", color, size: "" });
});

test("a page Back has to fetch again still has the visit's own pick, and has it the next time too", () => {
  open(`${TEE}?color=White`);
  pickColor("Black");
  pickSize("M");
  link(OTHER);
  loadAgain("reload");
  // While the page is on its way, the old one still takes a press.
  go(-1, { refetch: true, during: () => pickColor("Yellow") });
  assert.deepEqual(tee(), { address: "?color=Black", color: "Black", size: "M" });
  link("/gift-guide");
  go(-1);
  assert.deepEqual(tee(), { address: "?color=Black", color: "Black", size: "M" });
});

test("a visit that left no note opens as it always did", () => {
  open(`${TEE}?color=White`);
  pickColor("Black");
  pickSize("M");
  link(OTHER);
  entries[0].state = null;
  go(-1);
  assert.deepEqual([tee().color, tee().size], ["White", ""]);
});

test("a size the shopper took back stays off, though the address still names one", () => {
  open(`${TEE}?color=White&size=L`);
  pickSize("");
  link(OTHER);
  go(-1);
  assert.equal(tee().size, "");
});

test("the browser's Back from Stripe's page, which loads the shop again, keeps the size too", () => {
  open(`${TEE}?color=White`);
  pickColor("Black");
  pickSize("M");
  loadAgain("back_forward");
  assert.deepEqual(tee(), { address: "?color=Black", color: "Black", size: "M" });
});

test("a link's colour and size, a fresh visit and a reload open as they did", () => {
  open(`${TEE}?color=White`);
  pickColor("Black");
  pickSize("M");
  // A reload follows the address: it has the colour picked, and names no size.
  loadAgain("reload");
  assert.deepEqual(tee(), { address: "?color=Black", color: "Black", size: "" });
  pickSize("M");
  open(`${TEE}?color=Red&size=S&src=ad`);
  assert.deepEqual(tee(), { address: "?color=Red&size=S&src=ad", color: "Red", size: "S" });
  link(`${TEE}?color=White`);
  assert.deepEqual(tee(), { address: "?color=White", color: "White", size: "" });
  stored.clear();
  open(TEE);
  assert.equal(tee().size, "", "a fresh visit has no size");
});

test("a colour or size no longer sold is not brought back", () => {
  open(`${TEE}?color=White`);
  pickColor("Black");
  pickSize("M");
  link(OTHER);
  // As if Black and M had since been taken off sale.
  const [visit] = entries;
  visit.state = JSON.parse(JSON.stringify(visit.state).replace('"Black"', '"Navy"').replace('"M"', '"9XL"'));
  assert.match(JSON.stringify(visit.state), /Navy.*9XL/);
  go(-1);
  assert.deepEqual([tee().color, tee().size], ["White", ""]);
});

/** As if a colour had been taken off sale while the shopper was on another page. */
function takeOffSale(visit: Entry, color: string) {
  visit.state = JSON.parse(JSON.stringify(visit.state).replaceAll(`"${color}"`, '"Sold out"'));
  assert.match(JSON.stringify(visit.state), /"color":"Sold out","size":"L"/);
}

test("a size picked in a colour no longer sold isn't left chosen in another colour, on a tee or a card", () => {
  open(`${TEE}?color=White`);
  pickColor("Black");
  pickSize("L");
  link(OTHER);
  takeOffSale(entries[0], "Black");
  go(-1);
  assert.deepEqual([tee().color, tee().size], ["White", ""]);

  const [first] = GUIDE;
  link("/gift-guide");
  const start = card(first);
  pickOnCard(first, "color", "Blue");
  pickOnCard(first, "size", "L");
  const visit = entries[at];
  link(OTHER);
  takeOffSale(visit, "Blue");
  go(-1);
  assert.deepEqual(card(first), start);
  assert.equal(start.size, "");
});

test("nor by the tab's saved choice, which a plain address opens on", () => {
  open(TEE);
  const { color } = tee();
  pickColor("Black");
  pickSize("L");
  for (const [key, value] of Array.from(stored)) stored.set(key, value.replace('"Black"', '"Sold out"'));
  assert.match(Array.from(stored.values()).join(), /"color":"Sold out","size":"L"/);
  open(TEE);
  assert.deepEqual(tee(), { address: "", color, size: "" });
});

test("Back brings back every card's own pick on the gift guide; a link to the guide starts anew", () => {
  const [first, second, third] = GUIDE;
  open("/gift-guide");
  const start = card(first);
  assert.equal(start.size, "");
  const untouched = card(third);
  pickOnCard(first, "color", "Blue");
  pickOnCard(first, "size", "L");
  pickOnCard(second, "size", "S");
  link(`/products/${first}?color=Blue`);
  assert.equal(tee().size, "", "the product's own page has its own pick");
  link("/gift-guide");
  assert.deepEqual(card(first), start, "opened by a link");
  link("/llm-shirts");
  assert.deepEqual(card(first), start, "another page's card");
  go(-1);
  go(-1);
  go(-1);
  assert.deepEqual(card(first), { color: "Blue", size: "L" });
  assert.equal(card(second).size, "S");
  assert.deepEqual(card(third), untouched);
});

for (const which of ["ProductLink", "ProductCard"] as const) {
  test(`a card's colour and size go along to the tee's own page (${which}), and each visit keeps its own`, () => {
    const [tested] = GUIDE;
    open("/gift-guide");
    pickOnCard(tested, "color", "Blue");
    pickOnCard(tested, "size", "L");
    pressCardLink(tested, which);
    assert.deepEqual(tee(), { address: "?color=Blue&size=L", color: "Blue", size: "L" });
    pickColor("Red");
    pickSize("S");
    assert.deepEqual(tee(), { address: "?color=Red&size=S", color: "Red", size: "S" });
    go(-1);
    assert.deepEqual(card(tested), { color: "Blue", size: "L" });
    go(1);
    assert.deepEqual(tee(), { address: "?color=Red&size=S", color: "Red", size: "S" });
    go(-1);
    pickOnCard(tested, "size", "M");
    pressCardLink(tested, which);
    assert.deepEqual(tee(), { address: "?color=Blue&size=M", color: "Blue", size: "M" }, "the card's pick, not the page's earlier one");
  });
}

test("a card with no size picked opens the tee's page without one, also after an earlier pick there", () => {
  const [first] = GUIDE;
  open(`/products/${first}`);
  pickColor("Blue");
  pickSize("M");
  link("/gift-guide");
  pickOnCard(first, "color", "Blue");
  pressCardLink(first, "ProductLink");
  assert.deepEqual(tee(), { address: "?color=Blue", color: "Blue", size: "" });
});

test("a size the card's new colour isn't sold in doesn't go along", () => {
  open("/gift-guide");
  pickOnCard("a-ok-world-model-tee", "color", "Black");
  pickOnCard("a-ok-world-model-tee", "size", "XS");
  pickOnCard("a-ok-world-model-tee", "color", "White");
  pressCardLink("a-ok-world-model-tee", "ProductLink");
  assert.deepEqual(tee(), { address: "?color=White", color: "White", size: "" });
});

test("a size in an address counts only if the tee is sold in it, in that colour", () => {
  for (const size of ["XS", "9XL", "", "%3Cb%3EM%3C%2Fb%3E", "constructor"]) {
    open(`${TEE}?color=White&size=${size}`);
    assert.deepEqual([tee().color, tee().size], ["White", ""], size);
  }
});

test("a Back between a page's own #sections brings its picks too, and isn't kept for the next link to the page", () => {
  const [first] = GUIDE;
  open("/gift-guide");
  const start = card(first);
  pickOnCard(first, "size", "L");
  goToSection(1);
  assert.equal(card(first).size, "L");
  pickOnCard(first, "size", "S");
  goToSection(-1);
  assert.equal(card(first).size, "L");
  link(OTHER);
  link("/gift-guide");
  assert.deepEqual(card(first), start);
  go(-1);
  go(-1);
  assert.equal(card(first).size, "L");
});

test("one visit's cards are noted in the history at one go, as Safari allows only so many", () => {
  let times = 0;
  const { replaceState } = windowStandIn.history;
  windowStandIn.history.replaceState = (...args) => {
    times++;
    replaceState(...args);
  };
  open("/gift-guide");
  windowStandIn.history.replaceState = replaceState;
  assert.equal(times, 1);
});

test("every page of the shop listens for Back and Forward", () => {
  const chrome = readFileSync("app/components/layout/SiteChrome.tsx", "utf8");
  assert.match(chrome, /^import \{ forgetPastReturn \} from "@\/app\/lib\/product-choice";/m);
  assert.match(chrome, /useEffect\(forgetPastReturn, \[pathname\]\);[^}]*isChromeFree/);
});
