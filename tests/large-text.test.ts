import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import { NARROW_BELOW, SHORT_BELOW, SNUG_BELOW, markLetterRoom, roomLeft } from "@/app/lib/letter-room";

// With a phone's text at 200% the cart's foot covered the shirt, + and Remove, and Add to Cart ran off the screen.
// Two ways to enlarge have to be told: page zoom, which media queries see, and letters alone, which they don't.

const root = globalThis as { document?: unknown; window?: unknown };
afterEach(() => {
  delete root.document;
  delete root.window;
});

test("a page at its usual letter size is never marked, however small the screen", () => {
  assert.equal(roomLeft(320, 455, 1), "");
  assert.equal(roomLeft(195, 332, 1), "", "page zoom: the media queries see that one");
  assert.equal(roomLeft(390, 664, 1.04), "");
});

test("enlarged letters count as the smaller screen they leave", () => {
  assert.equal(roomLeft(390, 664, 1.15), "");
  assert.equal(roomLeft(390, 664, 1.3), "snug");
  assert.equal(roomLeft(390, 664, 1.5), "short snug narrow");
  assert.equal(roomLeft(390, 664, 2), "short snug narrow");
  assert.equal(roomLeft(320, 568, 1.3), "short snug narrow");
  assert.equal(roomLeft(1280, 720, 2), "short", "a laptop is low, not narrow");
});

/** A page whose browser draws letters `scale` times as large. */
function page(scale: number, width: number, height: number) {
  const html = { dataset: {} as Record<string, string>, clientWidth: width, clientHeight: height };
  const heard = new Set<() => void>();
  let probes = 0;
  root.document = {
    documentElement: html,
    createElement: () => ({ style: {}, getBoundingClientRect: () => ({ height: 160 * scale }), remove: () => probes-- }),
    body: { append: () => probes++ },
  };
  root.window = {
    addEventListener: (_: string, listener: () => void) => heard.add(listener),
    removeEventListener: (_: string, listener: () => void) => heard.delete(listener),
  };
  return { html, heard, probes: () => probes };
}

test("the page is marked as it starts, and again when the phone is turned", () => {
  const { html, heard, probes } = page(2, 390, 664);
  const stop = markLetterRoom();
  assert.equal(html.dataset.room, "short snug narrow");
  assert.equal(probes(), 0, "what measures the letters is taken out again");
  Object.assign(html, { clientWidth: 844, clientHeight: 340 });
  heard.forEach((listener) => listener());
  assert.equal(html.dataset.room, "short");
  stop?.();
  assert.equal(heard.size, 0);
});

test("at the usual letter size the page is left alone", () => {
  const { html, heard } = page(1, 390, 664);
  assert.equal(markLetterRoom(), undefined);
  assert.deepEqual([html.dataset, heard.size], [{}, 0]);
});

test("the styles draw the line at the same sizes for page zoom as for letters alone", async () => {
  const { default: config } = await import("../tailwind.config.js");
  const content = [{ raw: "shallow:hidden snug:hidden narrow:hidden" }];
  const { css } = await postcss([tailwindcss({ ...config, content })]).process("@tailwind utilities;", { from: undefined });
  for (const [name, word, query] of [
    ["shallow", "short", `(max-height: ${SHORT_BELOW - 1}px), (max-width: ${SNUG_BELOW - 1}px) and (max-height: 540px) and (min-device-width: 320px)`],
    ["snug", "snug", `(max-width: ${SNUG_BELOW - 1}px)`],
    ["narrow", "narrow", `(max-width: ${NARROW_BELOW - 1}px)`],
  ]) {
    assert.ok(css.includes(`@media ${query} {\n    .${name}\\:hidden`), `${name}: by media query`);
    assert.ok(css.includes(`:root[data-room~='${word}'] .${name}\\:hidden`), `${name}: by the mark`);
  }
});

test("the layout marks the page once, for every page", () => {
  const chrome = readFileSync("app/components/layout/SiteChrome.tsx", "utf8");
  assert.match(chrome, /useEffect\(markLetterRoom, \[\]\);/);
});

test("rows that ran off the screen may wrap, and the bar at the bottom goes where there is no room for it", () => {
  const add = readFileSync("app/components/product/AddToCartButton.tsx", "utf8");
  assert.match(add, /ref=\{mainRowRef\} className="flex flex-wrap /);
  assert.match(add, /className="fixed inset-x-0 bottom-0 [^"]*\bnarrow:hidden\b/);
});

test("the header stays on one row on laptops and sideways phones until text is very large", () => {
  // A row that may wrap does so before its words do: at 125% a laptop's header broke in two, and on a phone held
  // sideways it left the cart no room for the shirt. An upright phone needs it at once: on a weak signal Menu was
  // off the screen for as long as the page's code took.
  assert.match(readFileSync("app/components/layout/Navbar.tsx", "utf8"), /<div className="flex narrow:flex-wrap max-\[479px\]:flex-wrap items-center /);
  // Nor may the Cart button grow there, which sent it or Menu off the screen's edge.
  assert.match(readFileSync("app/components/cart/CartButton.tsx", "utf8"), / sm:w-\[100px\] /);
});
