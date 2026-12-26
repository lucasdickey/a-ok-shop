import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// The gift guide and the topic pages draw their products with one component (app/components/ProductGroups.tsx),
// which puts each page's words about itself after the first product on phones.

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

/** Every page file that draws its products this way, and words from its paragraphs. */
const PAGES: Array<[file: string, words: string[]]> = [
  ["app/gift-guide/page.tsx", ["T-shirts and hoodies with jokes about", "For AI engineers,", "They&apos;re grouped below", "A–OK gift card</Link> needs no shipping"]],
  ["app/ai-agent-shirts/page.tsx", ["T-shirts and hoodies about AI agents", "One line under each says"]],
  ["app/llm-shirts/page.tsx", ["T-shirts and a hoodie about large language models", "One line under each says"]],
  ["app/gifts-for-data-scientists/page.tsx", ["T-shirts and a hoodie with jokes about", "You don&apos;t have to: one line under each says"]],
  ["app/components/TopicPage.tsx", ["{page.intro}", "One line under each says"]],
];

test("a phone's first screen has the first product: its photo loads early, and the page's words follow it", () => {
  const groups = read("app/components/ProductGroups.tsx");
  // One card alone: every other photo waits until it is scrolled near.
  assert.equal(groups.match(/priority=/g)?.length, 1);
  assert.match(groups, /priority=\{index === 0\}/);
  // Each add keeps the page's own visit tag.
  assert.match(groups, /<GiftPickCard[^>]*\ssourceTag=\{sourceTag\}\s+\/>/);
  assert.match(groups, /<GiftPickCard[\s\S]*\{index === 0 \? <div className="[^"]*\bsm:hidden">\{about\}<\/div> : null\}\s*<\/li>/);
});

test("each page writes its words once, and shows them in one place at any width", () => {
  for (const [file, words] of PAGES) {
    const page = read(file);
    for (const text of words) assert.equal(page.split(text).length - 1, 1, `${file}: ${text}`);
    // Under the heading from sm, and handed to the groups for phones.
    assert.match(page, /<header[\s\S]*<\/h1>\s*<div className="[^"]*\bhidden sm:block">\{about\}<\/div>[\s\S]*<\/header>/, file);
    assert.match(page, /<\/header>\s*<ProductGroups sections=\{sections\} sourceTag=\{[^}]+\} about=\{(about|<>\{about\}\{giftCard\}<\/>)\} \/>/, file);
    // Nothing but the heading, the Christmas line and those hidden words stands above the first product.
    const header = page.slice(page.indexOf("<header"), page.indexOf("</header>"));
    assert.deepEqual(header.match(/<p\b[^>]*>/g), ['<p className="micro">'], file);
  }
  // The gift card line, while it is switched on, is hidden and handed on the same way.
  const guide = read("app/gift-guide/page.tsx");
  assert.match(guide, /<div className="hidden sm:block">\{giftCard\}<\/div>\s*<\/header>/);
  assert.match(guide, /about=\{<>\{about\}\{giftCard\}<\/>\} \/>/);
});
