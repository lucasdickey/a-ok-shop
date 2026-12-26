import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import { GARMENTS, sizeChartFor, type GarmentKey } from "@/app/lib/size-charts";
import { LETTER_ROOM_SCRIPT, markLetterRoom, NARROW_BELOW, NARROW_SHORT_BELOW, SHORT_BELOW, SNUG_BELOW } from "@/app/lib/letter-room";

// With a phone's text at 200% the cart's foot covered the shirt, + and Remove, and Add to Cart ran off the screen.
// Two ways to enlarge have to be told: page zoom, which media queries see, and letters alone, which they don't.

/** Runs the script in a page whose browser draws letters `scale` times as large. */
function page(width: number, height: number, scale: number) {
  const marks: Record<string, string> = {};
  const documentElement = { clientWidth: width, clientHeight: height, setAttribute: (name: string, value: string) => (marks[name] = value) };
  const heard: Record<string, () => void> = {};
  const inBody = new Set<unknown>();
  const document = {
    documentElement,
    createElement: () => ({ style: {}, getBoundingClientRect: () => ({ height: 160 * scale }) }),
    body: { appendChild: (node: unknown) => inBody.add(node), removeChild: (node: unknown) => inBody.delete(node) },
  };
  const window: { addEventListener: unknown; markLetterRoom?: () => void } = { addEventListener: (event: string, listener: () => void) => (heard[event] = listener) };
  new Function("document", "window", LETTER_ROOM_SCRIPT)(document, window);
  assert.equal(inBody.size, 0, "what measures the letters is taken out again");
  const turn = (w: number, h: number, event = "resize") => {
    Object.assign(documentElement, { clientWidth: w, clientHeight: h });
    heard[event]();
  };
  return { marks, heard, window, turn };
}
const room = (width: number, height: number, scale: number) => page(width, height, scale).marks["data-room"];

test("a page at its usual letter size is left alone, however small the screen", () => {
  for (const [width, height, scale] of [[320, 455, 1], [195, 332, 1], [390, 664, 1.04], [390, 664, 0.85], [390, 664, 0], [390, 664, NaN]]) {
    const { marks, heard, window } = page(width, height, scale);
    window.markLetterRoom?.();
    assert.deepEqual([marks, heard], [{}, {}], `${width}x${height} at ${scale}`);
  }
});

test("enlarged letters count as the smaller screen they leave", () => {
  assert.equal(room(390, 664, 1.15), "");
  assert.equal(room(390, 664, 1.3), "snug");
  assert.equal(room(390, 664, 1.5), "short snug narrow");
  assert.equal(room(390, 664, 2), "short snug narrow");
  assert.equal(room(320, 568, 1.3), "short snug narrow");
  assert.equal(room(1280, 720, 2), "short", "a laptop is low, not narrow");
  // A tall phone: its lines stack, so the full cart opened with the shirt's name hidden.
  assert.equal(room(360, 752, 1.5), "short snug narrow");
  assert.equal(room(412, 839, 1.6), "short snug narrow");
});

test("the mark follows the phone when it is turned, and can be set again", () => {
  const { marks, window, turn } = page(390, 664, 2);
  assert.equal(marks["data-room"], "short snug narrow");
  turn(844, 340);
  assert.equal(marks["data-room"], "short");
  turn(390, 664, "pageshow"); // turned on another page, then Back: no resize reaches a page kept in memory
  assert.equal(marks["data-room"], "short snug narrow");
  delete marks["data-room"];
  window.markLetterRoom?.();
  assert.equal(marks["data-room"], "short snug narrow");
});

test("a page drawn wholly in the browser, such as a removed shirt's address, is marked too, by the same script", (t) => {
  // There the browser never runs it, on a reload neither: in Firefox at 130% the header was 157 points high, not 89.
  const ran: string[] = [];
  const window: { markLetterRoom?: () => void } = {};
  const document = {
    createElement: (tag: string) => ({ tag, textContent: "", remove() {} }),
    head: { append: ({ tag, textContent }: { tag: string; textContent: string }) => {
      ran.push(`${tag} ${textContent === LETTER_ROOM_SCRIPT}`);
      window.markLetterRoom = () => ran.push("marked again");
    } },
  };
  Object.assign(globalThis, { window, document });
  t.after(() => ["window", "document"].forEach((name) => Reflect.deleteProperty(globalThis, name)));
  markLetterRoom();
  assert.deepEqual(ran, ["script true"]);
  markLetterRoom(); // and where the browser did run it, only the mark is set again
  assert.deepEqual(ran, ["script true", "marked again"]);
  // The script says that it ran at the usual letter size as well, or each page would measure twice.
  assert.equal(typeof page(390, 664, 1).window.markLetterRoom, "function");
});

test("a size chart too wide for its box gives each size a block of its own, so no column is cut off or hidden", async () => {
  // A phone doesn't show that a table slides, so it could end after Length with nothing to say that Sleeve comes next.
  const source = readFileSync("app/components/product/SizeChart.tsx", "utf8");
  assert.doesNotMatch(source, /overflow-/);
  const { default: config } = await import("../tailwind.config.js");
  const { css } = await postcss([tailwindcss({ ...config, content: [{ raw: source }] })]).process("@tailwind utilities;", { from: undefined });
  const widths = Array.from(css.matchAll(/@container ?\(max-width: ?calc\(([\d.]+)em \+ ([\d.]+)rem\)\)/g), ([, em, rem]) => `${em} ${rem}`);
  assert.equal(new Set(widths).size, 1, "every part of the chart changes at the same width of its box");
  assert.match(source, /text-\[11px\] \[container-type:inline-size\]/);
  // In a cell: the name appears beside its value. In the table: the headings go, and each size is a block.
  assert.deepEqual(Array.from(source.matchAll(/\[@container[^\]]+\]:([a-z-]+)/g), (match) => match[1]), ["flex", "block", "text-right", "hidden", "block"]);
  const [em, rem] = widths[0].split(" ").map(Number);
  // One Cell for each column but the size, under the name its heading has.
  const headings = Array.from(source.matchAll(/<th scope="col"[^>]*>([^<]+)</g), (match) => match[1]);
  assert.deepEqual(Array.from(source.matchAll(/<Cell name="([^"]+)"/g), (match) => match[1]), headings.slice(1));

  // The longest word of each column, in the chart's typewriter letters of 0.6em, and the 1rem of gap each column has.
  const charts = Object.keys(GARMENTS).flatMap((garment) => sizeChartFor(garment as GarmentKey, ["XS", "S", "M", "L", "XL", "2XL"]) ?? []);
  const longest = headings.map((heading, column) => {
    const cells = charts.flatMap(({ rows }) => rows.map((row) => [row.size, row.chest, row.length, row.sleeve ?? ""][column]));
    return Math.max(...[heading, ...cells].flatMap((text) => text.split(/[ /]+/)).map((word) => word.length));
  });
  const letters = 0.6 * longest.reduce((sum, length) => sum + length, 0);
  assert.ok(letters <= em && headings.length <= rem, `the columns need ${letters}em and ${headings.length}rem`);
  // A phone 320 points wide leaves the deal page's chart 216, so at the usual letter size it stays a table there.
  assert.ok(em * 11 + rem * 16 < 216);
});

test("the styles draw the line at the same sizes for page zoom as for letters alone", async () => {
  const { default: config } = await import("../tailwind.config.js");
  const content = [{ raw: "shallow:hidden snug:hidden narrow:hidden" }];
  const { css } = await postcss([tailwindcss({ ...config, content })]).process("@tailwind utilities;", { from: undefined });
  for (const [name, word, query] of [
    ["shallow", "short", `(max-height: ${SHORT_BELOW - 1}px), (max-width: ${SNUG_BELOW - 1}px) and (max-height: 540px) and (min-device-width: 320px), (max-width: ${NARROW_BELOW - 1}px) and (max-height: ${NARROW_SHORT_BELOW - 1}px) and (min-device-width: 320px)`],
    ["snug", "snug", `(max-width: ${SNUG_BELOW - 1}px)`],
    ["narrow", "narrow", `(max-width: ${NARROW_BELOW - 1}px)`],
  ]) {
    assert.ok(css.includes(`@media ${query} {\n    .${name}\\:hidden`), `${name}: by media query`);
    assert.ok(css.includes(`:root[data-room~='${word}'] .${name}\\:hidden`), `${name}: by the mark`);
  }
});

test("every page is marked before anything shows, and again if React draws it afresh", () => {
  // Marked only once the page's code was at work, the header stood on two rows until then and moved the page.
  const layout = readFileSync("app/layout.tsx", "utf8");
  assert.match(layout, /<body [^>]*>\s+\{\/\*.*\*\/\}\s+<script dangerouslySetInnerHTML=\{\{ __html: LETTER_ROOM_SCRIPT \}\} \/>/);
  assert.match(readFileSync("app/components/layout/SiteChrome.tsx", "utf8"), /useLayoutEffect\(markLetterRoom, \[\]\);/);
});

test("rows that ran off the screen may wrap, and the bar at the bottom goes where there is no room for it", () => {
  const add = readFileSync("app/components/product/AddToCartButton.tsx", "utf8");
  assert.match(add, /ref=\{mainRowRef\} className="flex flex-wrap /);
  assert.match(add, /className="fixed inset-x-0 bottom-0 [^"]*\bnarrow:hidden\b/);
});

test("the header stays on one row on laptops and sideways phones until text is very large", () => {
  // A row that may wrap does so before its words do: at 125% a laptop's header broke in two, and on a phone held
  // sideways it left the cart no room for the shirt. An unmarked upright phone may wrap too, or Menu is off the screen
  // wherever the script can't tell that the letters are larger. A marked one may not: at 120% it did as the cart opened.
  assert.ok(readFileSync("app/components/layout/Navbar.tsx", "utf8").includes('<div className="flex narrow:flex-wrap [:root:not([data-room])_&]:max-[479px]:flex-wrap items-center '));
  // Nor may the Cart button grow there, which sent it or Menu off the screen's edge.
  assert.match(readFileSync("app/components/cart/CartButton.tsx", "utf8"), / sm:w-\[100px\] /);
});

test("prices have room to stay whole where long words may break", () => {
  // At 200% two shirts side by side leave a price no room, and "$30.00" broke after "$30."
  for (const file of ["app/products/ProductBrowser.tsx", "app/components/product/GoesWith.tsx"]) {
    assert.match(readFileSync(file, "utf8"), /grid grid-cols-2 narrow:grid-cols-1 /, file);
  }
  assert.match(readFileSync("app/products/[handle]/ProductPageClient.tsx", "utf8"), /<div className="mt-6 flex narrow:flex-wrap [^"]*">\s+<span className="micro">Price<\/span>/);
});

test("a word breaks only where its box can't hold it, but for the large headlines", () => {
  // With "anywhere" on the whole page, a row's two sides shrank to a letter a line: "Touch grass" on the home page.
  const css = readFileSync("app/globals.css", "utf8");
  assert.match(css, /  body \{[^}]*narrow:\[overflow-wrap:break-word\];\s*\}/);
  assert.match(css, /  h1,\s+h2 \{\s*@apply narrow:\[overflow-wrap:anywhere\];\s*\}/);
  assert.equal(css.split("overflow-wrap:anywhere").length, 2, "nowhere else");
  assert.match(readFileSync("app/page.tsx", "utf8"), /<div className="flex-1 narrow:basis-full">\s+<p className="micro[^"]*">Bonus item/);
});
