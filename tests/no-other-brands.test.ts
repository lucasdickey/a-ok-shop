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
 * Drip hoodie's art now says "anime" and "AI-made", and so does the copy. The old storefront mockups
 * in public/design-concepts (shown from /concepts) once nodded to a 1984 computer ad, two music
 * startups, a chatbot maker and a film; they now say it in the shop's own words.
 *
 * This test reads the shop's own copy (the README, the catalog, the shop's data files, every page,
 * component and library file under app/ with its code comments set aside, the agent text pages as
 * served, and every page, script and data file in public/ as it is served) and finds none of the
 * names below, in any capitals. Garment makers, the services the shop runs on and the image models
 * credited on Chaos Monkeys are not on the list: those must be named.
 */

/** Names that are never an everyday word: caught in any capitals ("pacman", "PAC-MAN", "Pac Man"). */
const NAMES =
  /\b(HBO|Nike|Air Jordans?|Adidas|Netflix|Disney|Pac[- ]?Man|Bored Apes?|Planet of the Apes|Donkey Kong|Suno|Udio|12 Monkeys|MacBooks?|Docker)\b/i;

/**
 * Names that are also everyday words ("supreme comfort", "delivery vans", "to converse", "an apple"):
 * caught only when capitalised in the middle of a sentence, where only the name would be.
 */
const EVERYDAY_WORD_NAMES = /\b(Supreme|SUPREME|Vans|VANS|Converse|CONVERSE|Apple|APPLE)\b/g;

/** What comes just before a word that starts a sentence, a heading, a list item or a quoted line. */
const SENTENCE_START = /(^|[.!?:;"“'‘(\[>•·|—–])\s*$/;

/**
 * The AI products the mockups used to joke about. The shop's own app names some of them as services
 * it sells through (the ChatGPT shopping feed), so only public/, which needs none, is held to these.
 */
const PUBLIC_ONLY_NAMES = /\b(OpenAI|ChatGPT|GPT-\d+)\b/i;

/** The first other company's name in a text, or undefined. */
function otherBrandIn(text: string, extra?: RegExp): string | undefined {
  const name = text.match(NAMES)?.[0] ?? (extra ? text.match(extra)?.[0] : undefined);
  if (name) return name;
  for (const match of text.matchAll(EVERYDAY_WORD_NAMES)) {
    const before = text.slice(Math.max(0, match.index - 20), match.index);
    if (!SENTENCE_START.test(before)) return match[0];
  }
  return undefined;
}

/** Block comments, JSX comments and whole-line `//` comments: notes for the code's readers, never shown. */
const withoutComments = (code: string) =>
  code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const filesUnder = (dir: string, kinds: RegExp): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return filesUnder(path, kinds);
    return kinds.test(entry.name) ? [path] : [];
  });

test("the matcher catches other companies' names in any capitals, and leaves everyday words alone", () => {
  for (const text of [
    "Play our PAC-MAN game",
    "a pacman mashup",
    "a Pac Man nod",
    "hbo adaptations",
    "the Bard wearing Supreme hoodies",
    "fresh SUPREME drop",
    "a nod to suno and udio",
    "Homage to “12 Monkeys.”",
    "the iconic 1984 Apple ad",
    "a 16” macbook",
  ]) {
    assert.ok(otherBrandIn(text), `"${text}" is caught`);
  }
  for (const text of [
    "supreme comfort",
    "Supreme comfort, every day.",
    "Tees. Vans are not involved.",
    "printed on canvas",
    "clean audio, no udios", // "udios" is not the name
    "we converse with models",
    "an apple a day",
    "the infinite-monkey theorem",
    "a retro maze chase",
  ]) {
    assert.equal(otherBrandIn(text), undefined, `"${text}" is left alone`);
  }
  assert.equal(otherBrandIn("the ChatGPT shopping feed"), undefined, "a service the app sells through is allowed in app/");
  assert.ok(otherBrandIn("the ChatGPT of hoodies", PUBLIC_ONLY_NAMES), "public/ holds no chatbot product names");
});

test("the README and the catalog name no other company's brand", () => {
  for (const path of ["README.md", "product-catalog.json"]) {
    assert.equal(otherBrandIn(readFileSync(path, "utf8")), undefined, `${path} names another brand`);
  }
});

test("no page, component, data file or library file under app/ names another company's brand", () => {
  const files = filesUnder("app", /\.(tsx?|json|md)$/);
  assert.ok(files.includes(join("app", "components", "MonkeyTheorem.tsx")), "the Monkey Theorem page is read");
  for (const path of files) {
    const text = readFileSync(path, "utf8");
    const copy = path.endsWith(".json") || path.endsWith(".md") ? text : withoutComments(text);
    assert.equal(otherBrandIn(copy), undefined, `${path} names another brand`);
  }
});

test("no page, script or data file in public/, the design mockups included, names another company's brand", () => {
  const files = filesUnder("public", /\.(html|js|json|txt|md)$/);
  assert.ok(files.includes(join("public", "design-concepts", "04-retro-arcade.html")), "the design mockups are read");
  assert.ok(files.includes(join("public", "design-concepts", "round-five-data.js")), "the mockups' product copy is read");
  for (const path of files) {
    // Served as written, so comments count too.
    assert.equal(otherBrandIn(readFileSync(path, "utf8"), PUBLIC_ONLY_NAMES), undefined, `${path} names another brand`);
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
    assert.equal(otherBrandIn(body), undefined, `${name} names another brand`);
  }
});

/*
 * The brand rules also keep partisan politics out. The "Go MAS-OK" mockup once opened with
 * "Step aside, MAGA" and was titled after the campaign slogan. "A-OK For America" and the old
 * product's file names ("make-america-go-a-ok-0.png") are not slogans, and are left alone.
 */
const PARTISAN_SLOGANS = /\bMAGA\b|\bMake\s+America\b/i;

test("the matcher catches the campaign slogan, and leaves the shop's own America line alone", () => {
  for (const text of ["Step aside, MAGA.", "Slogan: “Make America Go MAS-OK”", "maga hats"]) {
    assert.ok(PARTISAN_SLOGANS.test(text), `"${text}" is caught`);
  }
  for (const text of ["A-OK For America", "/images/products/make-america-go-a-ok-0.png", "Go MAS-OK", "magazine"]) {
    assert.equal(PARTISAN_SLOGANS.test(text), false, `"${text}" is left alone`);
  }
});

test("the README, the catalog, app/ and public/ carry no partisan slogan", () => {
  const files = [
    "README.md",
    "product-catalog.json",
    ...filesUnder("app", /\.(tsx?|json|md)$/),
    ...filesUnder("public", /\.(html|js|json|txt|md)$/),
  ];
  assert.ok(files.includes(join("public", "design-concepts", "round-five-data.js")), "the mockups' product copy is read");
  for (const path of files) {
    assert.equal(readFileSync(path, "utf8").match(PARTISAN_SLOGANS)?.[0], undefined, `${path} carries a partisan slogan`);
  }
});
