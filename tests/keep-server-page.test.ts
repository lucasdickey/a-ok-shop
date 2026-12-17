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
import { runInNewContext } from "node:vm";
import { KEEP_SERVER_PAGE_SCRIPT } from "@/app/lib/keep-server-page";

type Listener = { type: string; handler: (event: { target: unknown }) => void; capture: unknown };
type QueueEntry = [Array<string | number>, Record<string, unknown>, ((loader: Loader) => void)?];
type Loader = { e: (chunk: string | number) => Promise<unknown> };

/** Runs the script in a fresh page, with the loader's queue as it is before the loader starts. */
function runScript() {
  const listeners: Listener[] = [];
  const page: { addEventListener: (...args: unknown[]) => void; webpackChunk_N_E?: QueueEntry[]; self?: unknown } = {
    addEventListener: (type, handler, capture) =>
      listeners.push({ type: type as string, handler: handler as Listener["handler"], capture }),
  };
  page.self = page;
  runInNewContext(KEEP_SERVER_PAGE_SCRIPT, page);
  return { listeners, queue: page.webpackChunk_N_E ?? [] };
}

/** A script element in a page, removable as the browser's is. */
function scriptIn(src: string) {
  const parent = { children: [] as unknown[], removeChild(child: unknown) { this.children = this.children.filter((c) => c !== child); } };
  const script = { tagName: "SCRIPT", src, parentNode: parent };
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
  const page: { addEventListener: () => void; webpackChunk_N_E: { push: (entry: QueueEntry) => void }; self?: unknown } = {
    addEventListener: () => undefined,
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
  assert.match(config, /library: isClient \|\| isEdgeServer \? "_N_E" : undefined/);
  assert.doesNotMatch(config, /chunkLoadingGlobal/);
  assert.match(KEEP_SERVER_PAGE_SCRIPT, /self\.webpackChunk_N_E = self\.webpackChunk_N_E \|\| \[\]/);
});
