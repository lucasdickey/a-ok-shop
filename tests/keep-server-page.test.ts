/*
 * The script that keeps the server's page on screen when a script file fails to load
 * (app/lib/keep-server-page.ts). On 17 December 2026 Google's live test of the Refusal tee page ended
 * twice on Next.js's "Application error" screen, with no title, main address or product data, because
 * one script file didn't load. These tests run the script as a browser would, with a stand-in for the
 * script loader, and check the layout puts it first in every page's head.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { KEEP_SERVER_PAGE_SCRIPT } from "@/app/lib/keep-server-page";
import { productPhotoLoader } from "@/app/lib/product-photo";

type Listener = { type: string; handler: (event: { target: unknown }) => void; capture: unknown };
type QueueEntry = [Array<string | number>, Record<string, unknown>, ((loader: Loader) => void)?];
type Loader = { e: (chunk: string | number) => Promise<unknown> };

/** Runs the script in a fresh page, with the loader's queue as it is before the loader starts. */
function runScript() {
  const listeners: Listener[] = [];
  const page: { addEventListener: (...args: unknown[]) => void; webpackChunk_N_E?: QueueEntry[]; self?: unknown; document?: unknown } = {
    addEventListener: (type, handler, capture) =>
      listeners.push({ type: type as string, handler: handler as Listener["handler"], capture }),
    document: { addEventListener: () => undefined, querySelectorAll: () => [] },
  };
  page.self = page;
  runInNewContext(KEEP_SERVER_PAGE_SCRIPT, page);
  return { listeners, queue: page.webpackChunk_N_E ?? [] };
}

/** A script element in a page, removable as the browser's is. The server's own have an async attribute; the loader's don't. */
function scriptIn(src: string, { fromServer = true } = {}) {
  const parent = { children: [] as unknown[], removeChild(child: unknown) { this.children = this.children.filter((c) => c !== child); } };
  const script = {
    tagName: "SCRIPT",
    src,
    parentNode: parent,
    hasAttribute: (name: string) => name === "async" && fromServer,
    getAttribute: (name: string) => (name === "src" ? src.replace("https://a-ok.ai", "") : null),
  };
  parent.children.push(script);
  return { parent, script };
}

/**
 * Hands the queued entries to a loader the way webpack's does when it starts (its JSONP callback): an
 * entry's function runs only when one of its chunk ids isn't loaded yet, and then marks them loaded.
 */
function startLoader(queue: QueueEntry[], loader: Loader) {
  const loaded: Record<string, 0> = {};
  for (const [ids, , run] of queue) {
    if (ids.some((id) => loaded[String(id)] !== 0) && run) run(loader);
    for (const id of ids) loaded[String(id)] = 0;
  }
}

/** Settles within a few turns of the event loop, or reports that it hasn't. */
const settled = (promise: Promise<unknown>) =>
  Promise.race([
    promise.then(() => "resolved", () => "rejected"),
    new Promise((resolve) => setTimeout(() => resolve("pending"), 50)),
  ]);

test("a script file of the site's own that fails is taken out of the page at once", () => {
  const { listeners } = runScript();
  const errors = listeners.filter((listener) => listener.type === "error");
  assert.equal(errors.length, 1);
  // Load errors don't bubble: only a listener in the capture phase hears a script file fail.
  assert.equal(errors[0].capture, true);

  const own = scriptIn("https://a-ok.ai/_next/static/chunks/2972-7af37a008515d887.js");
  errors[0].handler({ target: own.script });
  assert.deepEqual(own.parent.children, [], "the failed copy goes, so the loader asks for the file afresh");

  // Anything else is left alone: another site's script, an image, a page error with no element.
  const other = scriptIn("https://va.vercel-scripts.com/v1/script.js");
  errors[0].handler({ target: other.script });
  assert.equal(other.parent.children.length, 1);
  const image = { tagName: "IMG", src: "https://a-ok.ai/_next/static/media/x.png", parentNode: other.parent };
  errors[0].handler({ target: image });
  errors[0].handler({ target: null });
  assert.equal(other.parent.children.length, 1);
});

test("the script joins the loader's queue with a chunk id no file has, so the loader runs it on starting", () => {
  const { queue } = runScript();
  assert.equal(queue.length, 1);
  const [ids, modules, run] = queue[0];
  // Copied out of the sandbox, whose arrays and objects have its own prototypes.
  assert.deepEqual(Array.from(ids), ["keep-server-page"]);
  assert.deepEqual({ ...modules }, {});
  assert.equal(typeof run, "function");
});

test("a file that loads is answered at once, as before", async () => {
  const calls: Array<string | number> = [];
  const loader: Loader = { e: (chunk) => (calls.push(chunk), Promise.resolve(`loaded ${chunk}`)) };
  startLoader(runScript().queue, loader);
  assert.equal(await loader.e(2972), "loaded 2972");
  assert.deepEqual(calls, [2972]);
});

test("a file that fails once is asked for again, and the page goes on", async () => {
  const calls: Array<string | number> = [];
  const loader: Loader = {
    e: (chunk) => (calls.push(chunk), calls.length === 1 ? Promise.reject(new Error("ChunkLoadError")) : Promise.resolve("loaded")),
  };
  startLoader(runScript().queue, loader);
  assert.equal(await loader.e(6207), "loaded");
  assert.deepEqual(calls, [6207, 6207]);
});

test("a file that fails twice is never answered, so React leaves the server's page in place", async () => {
  const calls: Array<string | number> = [];
  const loader: Loader = { e: (chunk) => (calls.push(chunk), Promise.reject(new Error("ChunkLoadError"))) };
  startLoader(runScript().queue, loader);
  assert.equal(await settled(loader.e(2972)), "pending", "no error reaches React, so no error screen");
  assert.deepEqual(calls, [2972, 2972], "tried twice, no more");
});

test("the script works whether it runs before the loader starts or after", async () => {
  // After: the loader's queue already exists, and runs each new entry's function as it is pushed.
  const loader: Loader = { e: () => Promise.reject(new Error("ChunkLoadError")) };
  const page: { addEventListener: () => void; webpackChunk_N_E: { push: (entry: QueueEntry) => void }; self?: unknown; document?: unknown } = {
    addEventListener: () => undefined,
    document: { addEventListener: () => undefined },
    webpackChunk_N_E: { push: (entry) => entry[2]?.(loader) },
  };
  page.self = page;
  runInNewContext(KEEP_SERVER_PAGE_SCRIPT, page);
  assert.equal(await settled(loader.e(1)), "pending");
});

test("every page's head holds the script, ahead of the loader", () => {
  const layout = readFileSync("app/layout.tsx", "utf8");
  assert.match(layout, /import \{ KEEP_SERVER_PAGE_SCRIPT \} from "\.\/lib\/keep-server-page";/);
  // The layout's first head item. Next.js puts its own tags ahead of it, but its loader's file at the end
  // of the page, so the script always joins the queue before the loader starts.
  assert.match(
    layout,
    /<head>\s*(\{\/\*[\s\S]*?\*\/\}\s*)?<script dangerouslySetInnerHTML=\{\{ __html: KEEP_SERVER_PAGE_SCRIPT \}\} \/>/
  );
});

test("the shop's list has no placeholder that could replace its product grid", () => {
  // A Suspense placeholder around the grid swapped the server's grid for "Loading products..." when the
  // grid's script file failed and anything above it changed, leaving Google no product links. The page
  // is drawn on each visit, so the server sends the whole grid without one.
  const page = readFileSync("app/products/page.tsx", "utf8");
  assert.match(page, /export const dynamic = "force-dynamic";/);
  assert.doesNotMatch(page, /<Suspense\b/);
  assert.match(page, /<ProductBrowser products=\{products\.map\(toCardProduct\)\}/);
});

test("Next.js still names the loader's queue webpackChunk_N_E, as the script expects", () => {
  // webpack names the queue after the library: "webpackChunk" + "_N_E". A Next.js update that renamed
  // it would leave the script doing nothing, so this fails first.
  const config = readFileSync("node_modules/next/dist/build/webpack-config.js", "utf8");
  assert.match(config, /library: isClient \|\| isEdgeServer \? \{\s*name: '_N_E',/);
  assert.doesNotMatch(config, /chunkLoadingGlobal/);
  assert.match(KEEP_SERVER_PAGE_SCRIPT, /self\.webpackChunk_N_E = self\.webpackChunk_N_E \|\| \[\]/);
  // Next.js 16 builds with Turbopack unless told otherwise, whose loader has no such queue. It also knows its files by
  // their exact addresses, so asking for a lost one under another address (point 6) doesn't start the page.
  const { scripts } = JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> };
  assert.match(scripts.build, /next build --webpack$/);
  assert.match(scripts["vercel-build"], /next build --webpack$/);
});

/** A photo's preload link: its srcset, or its address when it has only one. */
type PhotoAhead = { imagesrcset?: string; href?: string };

/** A script tag the script adds, as the browser gives it. */
type AddedScript = { src: string; onload?: () => void };

/**
 * A page at an address, with the script run in it: its listeners, the loader's queue and where it went. The page asks
 * for the files in askedAhead, and the photos in photosAhead, ahead of time, with a preload link each.
 */
function runScriptAt(address: string, { askedAhead = [] as string[], photosAhead = [] as PhotoAhead[] } = {}) {
  const listeners: Listener[] = [];
  const location = {
    href: address,
    origin: new URL(address).origin,
    assigned: [] as string[],
    assign(to: string) {
      this.assigned.push(to);
    },
    reloads: 0,
    reload() {
      this.reloads++;
    },
  };
  // What the document hears. Kept apart: a file's load event never reaches the window, as an error does.
  const onDocument: Listener[] = [];
  const navigator = { onLine: true };
  const added: AddedScript[] = [];
  const page: Record<string, unknown> = {
    location,
    navigator,
    addEventListener: (type: string, handler: Listener["handler"], capture: unknown) =>
      listeners.push({ type, handler, capture }),
    document: {
      addEventListener: (type: string, handler: Listener["handler"], capture: unknown) =>
        onDocument.push({ type, handler, capture }),
      querySelectorAll: (selector: string) => {
        if (selector === 'link[rel="preload"][as="script"]') return askedAhead.map((href) => ({ href }));
        assert.equal(selector, 'link[rel="preload"][as="image"]');
        return photosAhead.map(({ imagesrcset, href = "" }) => ({
          href,
          getAttribute: (name: string) => (name === "imagesrcset" ? (imagesrcset ?? null) : null),
        }));
      },
      createElement: () => ({ src: "" }),
      head: { appendChild: (script: AddedScript) => added.push(script) },
    },
  };
  page.self = page;
  runInNewContext(KEEP_SERVER_PAGE_SCRIPT, page);
  // A handler that stops the event (the game window, on the document in the capture phase) leaves only
  // the window's capture-phase listeners to hear it.
  const fire = (type: string, event: unknown, { stoppedBeforeBubbling = false } = {}) => {
    for (const listener of listeners)
      if (listener.type === type && (listener.capture === true || !stoppedBeforeBubbling))
        (listener.handler as (e: unknown) => void)(event);
  };
  /** A script file arrives and runs. */
  const arrive = (script: unknown) => {
    for (const listener of onDocument) if (listener.type === "load" && listener.capture === true) listener.handler({ target: script });
  };
  return { listeners, queue: (page.webpackChunk_N_E ?? []) as QueueEntry[], location, navigator, added, fire, arrive };
}

/** A link as the browser gives it, with what a click on it (or on something inside it) did. */
function linkTo(address: string, attributes: { target?: string; download?: boolean } = {}) {
  const url = new URL(address);
  return {
    tagName: "A",
    href: url.href,
    origin: url.origin,
    target: attributes.target ?? "",
    hasAttribute: (name: string) => name === "download" && Boolean(attributes.download),
    parentNode: null,
  };
}
/** A click, by default one that Next.js or the game takes, so that the browser itself goes nowhere. */
function clickOn(
  target: unknown,
  keys: Partial<Record<"button" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "defaultPrevented", unknown>> = {}
) {
  const event = {
    target,
    button: 0,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    defaultPrevented: true,
    ...keys,
    prevented: false,
    stopped: false,
    preventDefault() {
      this.prevented = true;
    },
    stopImmediatePropagation() {
      this.stopped = true;
    },
  };
  return event;
}

/** A loader whose every file fails, started on the script's queue. */
function failingLoader(queue: QueueEntry[]) {
  const loader: Loader = { e: () => Promise.reject(new Error("ChunkLoadError")) };
  startLoader(queue, loader);
  return loader;
}

test("clicks on links are heard before the page's own handlers, so a dead link can still be taken over", () => {
  const { listeners } = runScriptAt("https://a-ok.ai/products");
  const clicks = listeners.filter((listener) => listener.type === "click");
  // One in the capture phase, ahead of the page's handlers; one bubbling, after them, to tell which
  // clicks the page took in place.
  assert.deepEqual(
    clicks.map((listener) => listener.capture === true),
    [true, false]
  );
});

test("a click on a link inside the site whose file fails twice loads the clicked address in full", async () => {
  const page = runScriptAt("https://a-ok.ai/products");
  const loader = failingLoader(page.queue);
  // The product card's picture sits inside the link: the click starts there.
  const link = linkTo("https://a-ok.ai/products/a-ok-refusal-tee");
  const click = clickOn({ tagName: "IMG", parentNode: link });
  page.fire("click", click);
  assert.equal(click.prevented, false, "Next.js takes the click as usual while nothing has failed");
  assert.equal(await settled(loader.e(6207)), "pending", "still no error screen");
  assert.deepEqual(page.location.assigned, ["https://a-ok.ai/products/a-ok-refusal-tee"]);
});

test("with no click on its way, a file that fails twice still leaves the page as it is", async () => {
  // Google's renderer, or Next.js fetching a link's files ahead of time: nobody asked to leave the page.
  const page = runScriptAt("https://a-ok.ai/products/a-ok-refusal-tee");
  assert.equal(await settled(failingLoader(page.queue).e(2972)), "pending");
  assert.deepEqual(page.location.assigned, []);
});

test("after a file failed twice, every later click on a link inside the site loads its address in full", async () => {
  const page = runScriptAt("https://a-ok.ai/products");
  await settled(failingLoader(page.queue).e(6207));
  assert.deepEqual(page.location.assigned, []);

  // React keeps the unanswered request, so Next.js would wait on it forever: the script takes the click.
  for (const address of ["https://a-ok.ai/products/a-ok-refusal-tee", "https://a-ok.ai/products?category=t-shirts"]) {
    const click = clickOn(linkTo(address));
    page.fire("click", click);
    assert.equal(click.prevented, true);
    assert.equal(click.stopped, true, "Next.js doesn't also start its own navigation");
  }
  assert.deepEqual(page.location.assigned, [
    "https://a-ok.ai/products/a-ok-refusal-tee",
    "https://a-ok.ai/products?category=t-shirts",
  ]);
});

test("a click that already arrived, or that Back undid, loads nothing when a file fails later", async () => {
  const arrived = runScriptAt("https://a-ok.ai/products");
  arrived.fire("click", clickOn(linkTo("https://a-ok.ai/products/a-ok-refusal-tee")));
  arrived.location.href = "https://a-ok.ai/products/a-ok-refusal-tee";
  await settled(failingLoader(arrived.queue).e(1));
  assert.deepEqual(arrived.location.assigned, []);

  const undone = runScriptAt("https://a-ok.ai/products");
  undone.fire("click", clickOn(linkTo("https://a-ok.ai/products/a-ok-refusal-tee")));
  undone.fire("popstate", {});
  await settled(failingLoader(undone.queue).e(1));
  assert.deepEqual(undone.location.assigned, []);
});

test("clicks that aren't a plain click on a link inside the site are left alone, even after a file failed", async () => {
  const page = runScriptAt("https://a-ok.ai/products#top");
  await settled(failingLoader(page.queue).e(1));
  const product = "https://a-ok.ai/products/a-ok-refusal-tee";
  const ignored = [
    clickOn(linkTo(product), { metaKey: true }),
    clickOn(linkTo(product), { ctrlKey: true }),
    clickOn(linkTo(product), { shiftKey: true }),
    clickOn(linkTo(product), { altKey: true }),
    clickOn(linkTo(product), { button: 1 }),
    clickOn(linkTo(product, { target: "_blank" })),
    clickOn(linkTo(product, { download: true })),
    clickOn(linkTo("https://x.com/apesonkeys")),
    clickOn(linkTo("https://a-ok.ai/products#main")), // the same page: "Back to top" and the like
    clickOn({ tagName: "BUTTON", parentNode: null }), // the cart button, colour swatches
    clickOn(null),
  ];
  for (const click of ignored) page.fire("click", click);
  assert.deepEqual(page.location.assigned, []);
  assert.ok(ignored.every((click) => !click.prevented && !click.stopped));
});

test("after the game opens in place, a later failure with no click sends the shopper nowhere", async () => {
  // The header's /game link: the game window stops the click on the document and opens the game on the
  // same page, so the address never changes. The shopper then plays, closes it with Escape or the Close
  // button, and a file fails twice later with nobody clicking a link.
  for (const press of ["keydown", "pointerdown"]) {
    const page = runScriptAt("https://a-ok.ai/products");
    const loader = failingLoader(page.queue);
    page.fire("click", clickOn(linkTo("https://a-ok.ai/game")), { stoppedBeforeBubbling: true });
    page.fire(press, {});
    assert.equal(await settled(loader.e(6207)), "pending");
    assert.deepEqual(page.location.assigned, [], `after a ${press}, the game page doesn't load`);
  }
});

test("the game's own file failing twice straight after its click still loads the game page in full", async () => {
  const page = runScriptAt("https://a-ok.ai/products");
  const loader = failingLoader(page.queue);
  page.fire("click", clickOn(linkTo("https://a-ok.ai/game")), { stoppedBeforeBubbling: true });
  assert.equal(await settled(loader.e(4410)), "pending");
  assert.deepEqual(page.location.assigned, ["https://a-ok.ai/game"], "rather than an empty game window");
});

test("a click Next.js is taking stays on its way through key and pointer presses", async () => {
  // A shopper who presses keys or clicks elsewhere while the product page's file fails still gets there.
  const page = runScriptAt("https://a-ok.ai/products");
  const loader = failingLoader(page.queue);
  page.fire("click", clickOn(linkTo("https://a-ok.ai/products/a-ok-refusal-tee")));
  page.fire("keydown", {});
  page.fire("pointerdown", {});
  assert.equal(await settled(loader.e(6207)), "pending");
  assert.deepEqual(page.location.assigned, ["https://a-ok.ai/products/a-ok-refusal-tee"]);
});

test("a click whose navigation finished is forgotten, even if the shopper comes back another way", async () => {
  const page = runScriptAt("https://a-ok.ai/products");
  let fail = false;
  const loader: Loader = { e: () => (fail ? Promise.reject(new Error("ChunkLoadError")) : Promise.resolve("loaded")) };
  startLoader(page.queue, loader);
  page.fire("click", clickOn(linkTo("https://a-ok.ai/products/a-ok-refusal-tee")));
  page.location.href = "https://a-ok.ai/products/a-ok-refusal-tee";
  await loader.e(2972); // the product page asks for a file after it arrived
  page.location.href = "https://a-ok.ai/products"; // back by the search box, not a link or Back
  fail = true;
  assert.equal(await settled(loader.e(6207)), "pending");
  assert.deepEqual(page.location.assigned, []);
});

test("a click the browser itself follows is never followed again by the script, so Back finds the page", async () => {
  // Before the page works a link is a plain link. WebKit cuts off the files still on their way at the click, and
  // the loader sees each fail twice. Going to the address again would replace this page in the history. React, half
  // started, stops such a click before it reaches the window's bubbling listener.
  for (const stoppedBeforeBubbling of [true, false]) {
    const page = runScriptAt("https://a-ok.ai/products/a-ok-refusal-tee");
    const loader = failingLoader(page.queue);
    page.fire("click", clickOn(linkTo("https://a-ok.ai/returns"), { defaultPrevented: false }), { stoppedBeforeBubbling });
    assert.equal(await settled(loader.e(6207)), "pending");
    assert.deepEqual(page.location.assigned, []);
  }
});

const OWN_FILE = "https://a-ok.ai/_next/static/chunks/app/gift-guide/page-6374d218ade05249.js";

test("a page left before all its files came is loaded again when Back brings it back whole", () => {
  const page = runScriptAt("https://a-ok.ai/gift-guide");
  page.fire("error", { target: scriptIn(OWN_FILE).script });
  assert.equal(page.location.reloads, 0, "not while the page is open: the loader may still get the file");
  page.fire("pageshow", { persisted: false });
  assert.equal(page.location.reloads, 0, "not as a page first shows: a slow page is left to load");
  page.fire("pageshow", { persisted: true });
  assert.equal(page.location.reloads, 1);
});

test("with no signal at Back, the page stays readable and loads again once the signal returns", () => {
  const page = runScriptAt("https://a-ok.ai/gift-guide");
  page.fire("error", { target: scriptIn(OWN_FILE).script });
  page.navigator.onLine = false;
  page.fire("pageshow", { persisted: true });
  assert.equal(page.location.reloads, 0, "the browser's no-connection page would take its place");
  page.navigator.onLine = true;
  page.fire("online", {});
  assert.equal(page.location.reloads, 1);

  // The missing file came while the page waited: it works now, and is left alone.
  const healed = runScriptAt("https://a-ok.ai/gift-guide");
  healed.fire("error", { target: scriptIn(OWN_FILE).script });
  healed.navigator.onLine = false;
  healed.fire("pageshow", { persisted: true });
  healed.arrive(scriptIn(OWN_FILE, { fromServer: false }).script);
  healed.navigator.onLine = true;
  healed.fire("online", {});
  assert.equal(healed.location.reloads, 0);
});

test("a page that has all its files is never loaded again", () => {
  const untouched = runScriptAt("https://a-ok.ai/gift-guide");
  untouched.arrive(scriptIn(OWN_FILE).script);
  untouched.fire("pageshow", { persisted: true });
  assert.equal(untouched.location.reloads, 0);

  // A file failed, and the loader's second try brought it: the page works, and may hold a picked size.
  const recovered = runScriptAt("https://a-ok.ai/gift-guide");
  recovered.fire("error", { target: scriptIn(OWN_FILE).script });
  recovered.arrive(scriptIn(OWN_FILE, { fromServer: false }).script);
  recovered.fire("pageshow", { persisted: true });
  assert.equal(recovered.location.reloads, 0);

  // What was cut off belongs to another page, fetched ahead for a link, or isn't the shop's own.
  const working = runScriptAt("https://a-ok.ai/gift-guide");
  working.fire("error", { target: scriptIn("https://a-ok.ai/_next/static/chunks/app/terms/page-1.js", { fromServer: false }).script });
  working.fire("error", { target: scriptIn("https://va.vercel-scripts.com/v1/script.js").script });
  working.fire("error", { target: { tagName: "IMG", src: "https://a-ok.ai/_next/static/media/x.png" } });
  working.fire("pageshow", { persisted: true });
  assert.equal(working.location.reloads, 0);
});

const LOADER = "/_next/static/chunks/webpack-ffdcc1aa78d761c9.js";

test("the loader's own file, once lost, is asked for once more under an address WebKit hasn't seen fail", () => {
  const page = runScriptAt("https://a-ok.ai/gift-guide", { askedAhead: ["https://a-ok.ai" + LOADER] });
  const { parent, script } = scriptIn("https://a-ok.ai" + LOADER);
  page.fire("error", { target: script });
  assert.deepEqual(parent.children, []);
  assert.deepEqual(page.added.map((again) => again.src), [LOADER + "?again"]);

  // It came: the page works, so Back leaves it alone.
  page.added[0].onload?.();
  page.fire("pageshow", { persisted: true });
  assert.equal(page.location.reloads, 0);
});

test("a second request for the loader's file that fails too is the last on that page, and Back loads the page again", () => {
  const page = runScriptAt("https://a-ok.ai/gift-guide", { askedAhead: ["https://a-ok.ai" + LOADER] });
  page.fire("error", { target: scriptIn("https://a-ok.ai" + LOADER).script });
  page.fire("error", { target: scriptIn("https://a-ok.ai" + LOADER + "?again", { fromServer: false }).script });
  assert.equal(page.added.length, 1);
  assert.equal(page.location.reloads, 0, "the server's page stays, readable, its links plain links");
  page.fire("pageshow", { persisted: true });
  assert.equal(page.location.reloads, 1);
});

test("the lost file is known by its preload link, whatever its name, and keeps the rest of its address", () => {
  // Next.js can add the deployment to every file's address (deploymentId), so that a page gets its own build's files.
  const address = "/_next/static/chunks/2-jw2lm306laj.js?dpl=dpl_1";
  const page = runScriptAt("https://a-ok.ai/gift-guide", { askedAhead: ["https://a-ok.ai" + address] });
  page.fire("error", { target: scriptIn("https://a-ok.ai" + address).script });
  assert.deepEqual(page.added.map((again) => again.src), [address + "&again"]);
});

test("nothing is asked for again when nothing failed, or when what failed wasn't asked for ahead of time", () => {
  const page = runScriptAt("https://a-ok.ai/gift-guide", { askedAhead: ["https://a-ok.ai" + LOADER] });
  page.arrive(scriptIn("https://a-ok.ai" + LOADER).script);
  page.fire("pageshow", { persisted: false });
  page.fire("pageshow", { persisted: true });
  // The loader asks for these itself, under their own addresses.
  page.fire("error", { target: scriptIn(OWN_FILE).script });
  page.fire("error", { target: scriptIn("https://a-ok.ai/_next/static/chunks/6207-1.js", { fromServer: false }).script });
  // The preload link's own error, ahead of the script tag's.
  page.fire("error", { target: { tagName: "LINK", href: "https://a-ok.ai" + LOADER } });
  assert.deepEqual(page.added, []);
});

test("Next.js still asks for the loader's file, and no other script, ahead of time with a preload link", async () => {
  // Its own copy of React writes both tags. Without the link the script wouldn't ask for the file again.
  const load = createRequire(import.meta.url);
  const React = load("next/dist/compiled/react") as typeof import("react");
  const { renderToReadableStream } = load("next/dist/compiled/react-dom/server.edge") as typeof import("react-dom/server.edge");
  const page = React.createElement("html", null, React.createElement("body", null, React.createElement("script", { src: "/_next/static/chunks/1.js", async: true })));
  const html = await new Response(await renderToReadableStream(page, { bootstrapScripts: [LOADER] })).text();
  const links = html.match(/<link [^>]*>/g) ?? [];
  assert.equal(links.length, 1);
  assert.match(links[0], /rel="preload" as="script"/);
  assert.ok(links[0].includes(`href="${LOADER}"`));
  assert.match(html, new RegExp(`<script src="${LOADER}"[^>]* async=""`));
});

const PHOTO = "https://a-ok.ai/images/products/sized/640/a-ok-refusal-tee-black.webp";
const PHOTO_SET = "/images/products/sized/384/a-ok-refusal-tee-black.webp 384w, /images/products/sized/640/a-ok-refusal-tee-black.webp 640w";

/** A photo as the browser gives it: currentSrc is the copy it chose. */
const photoIn = (currentSrc: string, { srcset = "", src = currentSrc } = {}) => ({ tagName: "IMG", currentSrc, srcset, src });

test("a main photo, once lost, is asked for once more under an address WebKit hasn't seen fail", () => {
  const page = runScriptAt("https://a-ok.ai/products/a-ok-refusal-tee", { photosAhead: [{ imagesrcset: PHOTO_SET }] });
  const largest = "https://a-ok.ai/images/products/a-ok-refusal-tee-black.webp";
  const photo = photoIn(PHOTO, { srcset: PHOTO_SET, src: largest });
  page.fire("error", { target: photo });
  assert.equal(photo.srcset, PHOTO + "?again", "the copy that the browser chose, and no other");
  assert.equal(photo.src, largest);

  // Lost again: the new address has no preload link, so that was the last request.
  photo.currentSrc = PHOTO + "?again";
  page.fire("error", { target: photo });
  assert.equal(photo.srcset, PHOTO + "?again");

  // Another color's photo, which React puts in the same tag, has its own second try.
  photo.currentSrc = PHOTO;
  photo.srcset = PHOTO_SET;
  page.fire("error", { target: photo });
  assert.equal(photo.srcset, PHOTO + "?again");
  assert.equal(page.location.reloads, 0);
});

test("a lost main photo that has one address only, or a question mark in it, is asked for again too", () => {
  const plain = "https://a-ok.ai/images/products/new-tee.webp";
  const resized = "https://a-ok.ai/_next/image?url=%2Fimages%2Fdeal.webp&w=828&q=75";
  const page = runScriptAt("https://a-ok.ai/monthly-deals", { photosAhead: [{ href: plain }, { imagesrcset: "deal 1x" }] });
  const one = photoIn(plain);
  page.fire("error", { target: one });
  assert.equal(one.src, plain + "?again");
  assert.equal(one.srcset, "", "React changes src alone for such a photo, so nothing may stand before it");
  const other = photoIn(resized, { srcset: "deal 1x" });
  page.fire("error", { target: other });
  assert.equal(other.srcset, resized + "&again");
});

test("no other photo is touched: one that loads, or one that wasn't asked for ahead of time", () => {
  const page = runScriptAt("https://a-ok.ai/products/a-ok-refusal-tee", { photosAhead: [{ imagesrcset: PHOTO_SET }] });
  const main = photoIn(PHOTO, { srcset: PHOTO_SET });
  page.arrive(main);
  const small = photoIn(PHOTO, { srcset: "/images/products/sized/384/a-ok-refusal-tee-black.webp 384w" });
  const plain = photoIn("https://a-ok.ai/images/a-ok-qr.svg");
  for (const target of [small, plain]) page.fire("error", { target });
  // The preload link's own error.
  page.fire("error", { target: { tagName: "LINK", href: "" } });
  assert.equal(main.srcset, PHOTO_SET);
  assert.equal(small.srcset, "/images/products/sized/384/a-ok-refusal-tee-black.webp 384w");
  assert.equal(plain.src, "https://a-ok.ai/images/a-ok-qr.svg");
  assert.deepEqual(page.added, []);
});

test("a main photo's preload link still holds the same addresses as the photo, which is how the script knows it", async () => {
  const load = createRequire(import.meta.url);
  const React = load("react") as typeof import("react");
  const { renderToReadableStream } = load("react-dom/server.edge") as typeof import("react-dom/server.edge");
  const { default: Image } = load("next/image") as typeof import("next/image");
  // As app/components/ProductPhoto.tsx draws a photo with smaller copies, and one without.
  const draw = async (src: string, how: { loader: typeof productPhotoLoader } | { unoptimized: true }) => {
    const photo = React.createElement(Image, { src, alt: "", fill: true, priority: true, sizes: "100vw", ...how });
    const page = React.createElement("html", null, React.createElement("body", null, photo));
    const html = await new Response(await renderToReadableStream(page)).text();
    const link = html.match(/<link rel="preload" as="image"[^>]*>/)?.[0] ?? "";
    const image = html.match(/<img [^>]*>/)?.[0] ?? "";
    const value = (tag: string, name: string) => tag.match(new RegExp(` ${name}="([^"]*)"`, "i"))?.[1];
    return { link: (name: string) => value(link, name), image: (name: string) => value(image, name) };
  };
  const sized = await draw("/images/products/a-ok-shape-mismatch-tee-black.webp", { loader: productPhotoLoader });
  assert.match(sized.image("srcset") ?? "", /sized\/640\/a-ok-shape-mismatch-tee-black\.webp 640w/);
  assert.equal(sized.link("imagesrcset"), sized.image("srcset"));
  const plain = await draw("/images/a-ok-qr.svg", { unoptimized: true });
  assert.equal(plain.image("srcset"), undefined);
  assert.equal(plain.link("href"), plain.image("src"));
});
