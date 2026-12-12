import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// A product card's name and price share a line from sm up. With a long name on a narrow card (the
// Hallucination Club tees four across at 1024px), a price that can't wrap and a name that can't
// shrink below its longest word ran past the card's right edge, hiding part of the dollar figure.
// The line must wrap, and the name must start from no width and grow into it, so the price drops
// below the name only when it doesn't fit beside it. These tests read the card's classes: the
// repository runs no browser, so they guard the layout rules that keep the price inside.

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const card = readFileSync(path.join(root, "app/components/product/ProductCard.tsx"), "utf8");

// The <h3> that holds the name link and the price, and its parts.
const heading = card.match(/<h3 className="([^"]*)">([\s\S]*?)<\/h3>/);
assert.ok(heading, "ProductCard has its name-and-price <h3>");
const [, headingClasses, headingBody] = heading;
// The name links through ProductLink, a next/link that writes the plain product address.
const name = headingBody.match(/<(?:Product)?Link\b[^>]*className="([^"]*)"/);
const price = headingBody.match(/<span className="([^"]*)">\$\{price\.toFixed\(2\)\}<\/span>/);

const classes = (list: string) => list.split(/\s+/).filter(Boolean);

test("the name-and-price line wraps wherever it is a row", () => {
  const h3 = classes(headingClasses);
  assert.ok(h3.includes("sm:flex-row"), "the name and price share a row from sm");
  assert.ok(h3.includes("sm:flex-wrap"), "that row must wrap, or a price that doesn't fit runs past the card");
  // justify-between only spreads items that already fit; it gives a long name's price no way out.
  assert.ok(!h3.some((c) => /justify-between$/.test(c)), "the name grows into the line instead of justify-between");
});

test("the name starts from no width and grows, so only its longest word decides the wrap", () => {
  assert.ok(name, "the name is a <Link> with classes inside the <h3>");
  const link = classes(name[1]);
  assert.ok(link.includes("sm:flex-1"), "sm:flex-1 (flex: 1 1 0%) lets the price sit beside a name whose longest word leaves room");
  assert.ok(!link.includes("min-w-0"), "min-w-0 would let the name shrink to nothing, so the price would never wrap and the name would spill instead");
  assert.ok(link.includes("max-w-full"), "a name is never wider than its card");
  assert.ok(link.includes("[overflow-wrap:break-word]"), "a single word longer than the card breaks rather than run past its edge");
});

test("the price never shrinks or breaks", () => {
  assert.ok(price, "the price is a <span> with classes inside the <h3>");
  assert.ok(classes(price[1]).includes("shrink-0"), "a squeezed price would break across lines");
});
