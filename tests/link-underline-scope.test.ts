import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// globals.css underlines every link with no class of its own (a:not([class])) in the shop's red,
// so links inside sentences look clickable. A link that wraps a card, a picture or a block must
// carry a class, or its whole card gets that underline (as the gallery's 31 cards once did).

const root = path.resolve(fileURLToPath(import.meta.url), "../..");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(js|jsx|ts|tsx|mdx)$/.test(name) ? [full] : [];
  });
}

// The opening tag of a <Link> or <a>, up to its closing ">" (skipping "=>" inside handlers).
const OPEN_TAG = /<(Link|a)(\s(?:[^>]|=>)*?)?>/g;

// A block or a picture: anything of these inside a class-less link gets the underline.
const BLOCK = /<(div|p|h[1-6]|ul|ol|li|dl|table|section|article|aside|header|footer|figure|picture|img|svg|Image|ProductPhoto|span className)\b/;

/** What a link holds: from the end of its opening tag to its own closing tag, past any link of the same kind inside. */
function linkContents(source: string, tag: string, from: number): string | null {
  const tags = new RegExp(`<${tag}(\\s(?:[^>]|=>)*?)?>|</${tag}>`, "g");
  tags.lastIndex = from;
  let depth = 1;
  for (let m = tags.exec(source); m; m = tags.exec(source)) {
    if (m[0].startsWith("</")) depth -= 1;
    else if (!m[0].endsWith("/>")) depth += 1;
    if (depth === 0) return source.slice(from, m.index);
  }
  return null;
}

/** "file:line" for each class-less link in this source that holds a block or a picture anywhere inside it. */
function linksWrappingBlocks(source: string, file: string): string[] {
  const offenders: string[] = [];
  for (const match of Array.from(source.matchAll(OPEN_TAG))) {
    const attrs = match[2] ?? "";
    if (/\bclassName\s*=|\{\s*\.\.\./.test(attrs) || match[0].endsWith("/>")) continue;
    const inside = linkContents(source, match[1], match.index! + match[0].length);
    if (inside !== null && BLOCK.test(inside)) {
      offenders.push(`${file}:${source.slice(0, match.index).split("\n").length}`);
    }
  }
  return offenders;
}

test("links that wrap a block or a picture carry a class, so the text-link underline skips them", () => {
  const offenders = sourceFiles(path.join(root, "app")).flatMap((file) =>
    linksWrappingBlocks(readFileSync(file, "utf8"), path.relative(root, file))
  );
  assert.deepEqual(offenders, []);
});

test("the check reads the whole link, not only what follows its opening tag", () => {
  const laterBlock = `<Link href="/x">\n  Words first\n  <h3>Then a heading</h3>\n</Link>`;
  assert.deepEqual(linksWrappingBlocks(laterBlock, "f.tsx"), ["f.tsx:1"]);
  const nested = `<a href="/x">Text <a href="/y">more</a> then <div>a block</div></a>`;
  assert.deepEqual(linksWrappingBlocks(nested, "f.tsx"), ["f.tsx:1"]);
  const sentence = `<p>See <Link href="/x">our returns</Link>.</p><div>After the link</div>`;
  assert.deepEqual(linksWrappingBlocks(sentence, "f.tsx"), []);
  const withClass = `<Link href="/x" className="block"><div>Card</div></Link>`;
  assert.deepEqual(linksWrappingBlocks(withClass, "f.tsx"), []);
});

test("the gallery's picture cards keep their own class", () => {
  const gallery = readFileSync(path.join(root, "app/gallery/page.js"), "utf8");
  assert.match(gallery, /<Link href=\{image\.url\} target="_blank" rel="noopener noreferrer" className="block">/);
});
