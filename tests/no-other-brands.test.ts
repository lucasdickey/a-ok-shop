import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { GET as llmsTxt } from "@/app/llms.txt/route";
import { GET as agentsMd } from "@/app/agents.md/route";
import { GET as indexMd } from "@/app/index.md/route";

/*
 * The brand rules (scripts/chaos-monkeys/BRAND.md) keep other companies' names and marks out of the
 * shop's own art and text. The Monkey Theorem page and the README once joked about HBO adaptations
 * and the Bard in Supreme hoodies, and llms.txt called the game a Pac-Man mashup; the Ape-ocalypse
 * Drip hoodie's art now says "anime" and "AI-made", and so does the copy.
 *
 * This test reads the shop's own copy (the README, the catalog, the shop's data files, every page,
 * component and library file under app/ with its code comments set aside, and the agent text pages
 * as served) and finds none of the names below. Garment makers, the services the shop runs on and
 * the image models credited on Chaos Monkeys are not on the list: those must be named.
 */

const OTHER_BRANDS =
  /\b(HBO|Supreme|Nike|Air Jordans?|Adidas|Vans|Converse|Netflix|Disney|Pac-?Man|Bored Ape|Planet of the Apes|Donkey Kong)\b/;

/** Block comments, JSX comments and whole-line `//` comments: notes for the code's readers, never shown. */
const withoutComments = (code: string) =>
  code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const filesUnder = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return filesUnder(path);
    return /\.(tsx?|json|md)$/.test(entry.name) ? [path] : [];
  });

const found = (text: string) => text.match(OTHER_BRANDS)?.[0];

test("the README and the catalog name no other company's brand", () => {
  for (const path of ["README.md", "product-catalog.json"]) {
    assert.equal(found(readFileSync(path, "utf8")), undefined, `${path} names another brand`);
  }
});

test("no page, component, data file or library file under app/ names another company's brand", () => {
  const files = filesUnder("app");
  assert.ok(files.includes(join("app", "components", "MonkeyTheorem.tsx")), "the Monkey Theorem page is read");
  for (const path of files) {
    const text = readFileSync(path, "utf8");
    const copy = path.endsWith(".json") || path.endsWith(".md") ? text : withoutComments(text);
    assert.equal(found(copy), undefined, `${path} names another brand`);
  }
});

test("the agent text pages, as served, name no other company's brand", async () => {
  const pages = [
    ["llms.txt", llmsTxt],
    ["agents.md", agentsMd],
    ["index.md", indexMd],
  ] as const;
  for (const [name, get] of pages) {
    const response = await get();
    const body = await response.text();
    assert.ok(body.length > 200, `${name} is served`);
    assert.equal(found(body), undefined, `${name} names another brand`);
  }
});
