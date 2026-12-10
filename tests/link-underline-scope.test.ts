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

test("links that wrap a block or a picture carry a class, so the text-link underline skips them", () => {
  const offenders: string[] = [];
  for (const file of sourceFiles(path.join(root, "app"))) {
    const source = readFileSync(file, "utf8");
    for (const match of Array.from(source.matchAll(OPEN_TAG))) {
      const attrs = match[2] ?? "";
      if (/\bclassName\s*=|\{\s*\.\.\./.test(attrs)) continue;
      const after = source.slice(match.index! + match[0].length).trimStart();
      if (/^<(div|img|Image|section|article|figure|span className)/.test(after)) {
        const line = source.slice(0, match.index).split("\n").length;
        offenders.push(`${path.relative(root, file)}:${line}`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});

test("the gallery's picture cards keep their own class", () => {
  const gallery = readFileSync(path.join(root, "app/gallery/page.js"), "utf8");
  assert.match(gallery, /<Link href=\{image\.url\} target="_blank" rel="noopener noreferrer" className="block">/);
});
