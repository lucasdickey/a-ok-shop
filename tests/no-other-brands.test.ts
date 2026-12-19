import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { GET as llmsTxt } from "@/app/llms.txt/route";
import { GET as agentsMd } from "@/app/agents.md/route";
import { GET as indexMd } from "@/app/index.md/route";
import { GET as newsFeed } from "@/app/feed.xml/route";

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

/**
 * What may stand between a name's parts: nothing, spaces, or any hyphen or dash ("Pac–Man" with an
 * en dash, "Donkey-Kong", "Mac Book", a non-breaking hyphen, a minus sign, a zero-width space).
 */
const JOIN_CHARS = String.raw`\s\u00AD\u200B\u2010-\u2015\u2060\u2212_-`;
const JOIN = `[${JOIN_CHARS}]*`;
const JOIN_CHAR = new RegExp(`^[${JOIN_CHARS}]$`);

/** The named HTML codes for a space, hyphen or dash ("&nbsp;", "&ndash;"), case as HTML spells them. */
const NAMED_JOIN_CODES: Record<string, string> = {
  Tab: "\t",
  NewLine: "\n",
  nbsp: "\u00A0",
  NonBreakingSpace: "\u00A0",
  shy: "\u00AD",
  ensp: "\u2002",
  emsp: "\u2003",
  emsp13: "\u2004",
  emsp14: "\u2005",
  numsp: "\u2007",
  puncsp: "\u2008",
  thinsp: "\u2009",
  ThinSpace: "\u2009",
  hairsp: "\u200A",
  VeryThinSpace: "\u200A",
  ZeroWidthSpace: "\u200B",
  NegativeVeryThinSpace: "\u200B",
  NegativeThinSpace: "\u200B",
  NegativeMediumSpace: "\u200B",
  NegativeThickSpace: "\u200B",
  hyphen: "\u2010",
  dash: "\u2010",
  ndash: "\u2013",
  mdash: "\u2014",
  horbar: "\u2015",
  MediumSpace: "\u205F",
  NoBreak: "\u2060",
  minus: "\u2212",
  lowbar: "_",
  UnderBar: "_",
};

/** An HTML code: named ("&ndash;"), decimal ("&#8211;") or hex ("&#x2013;"), and whether a semicolon closes it. */
const HTML_CODE = /&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|([A-Za-z][A-Za-z0-9]*))(;?)/g;

/**
 * The space and dash codes a browser reads with no semicolon, even glued to the next letter
 * ("Twelve&nbspMonkeys" shows as "Twelve Monkeys"): the only two of them on HTML's short list of
 * old codes that need none.
 */
const LEGACY_JOIN_CODE = /^(nbsp|shy)/;

/**
 * Writes out the HTML codes for spaces, hyphens and dashes ("Pac&ndash;Man", "Twelve&nbsp;Monkeys",
 * "Pac&#x2013;Man"), as a browser shows them, so a name split by one is caught like any other. Other
 * codes ("&amp;", "&copy;") stay as written, and so does a code written out as text ("&amp;ndash;").
 */
function withJoinCodesWrittenOut(text: string): string {
  return text.replace(HTML_CODE, (code, decimal?: string, hex?: string, name?: string, semicolon = "") => {
    let char: string | undefined;
    if (name !== undefined) {
      if (Object.hasOwn(NAMED_JOIN_CODES, name)) {
        char = NAMED_JOIN_CODES[name];
      } else {
        const legacy = name.match(LEGACY_JOIN_CODE)?.[1];
        if (legacy) return NAMED_JOIN_CODES[legacy] + name.slice(legacy.length) + semicolon;
      }
    } else {
      const point = decimal !== undefined ? Number.parseInt(decimal, 10) : Number.parseInt(hex ?? "", 16);
      char = point <= 0x10ffff ? String.fromCodePoint(point) : undefined;
    }
    return char !== undefined && JOIN_CHAR.test(char) ? char : code;
  });
}

/**
 * A JavaScript escape: "\u0050", "\u{50}" or "\x50", after an even number of backslashes, so an
 * escaped backslash ("\\u0050", which shows as the text "\u0050") is left as written.
 */
const JS_ESCAPE = /(?<!\\)((?:\\\\)*)\\(?:u([0-9a-fA-F]{4})|u\{([0-9a-fA-F]+)\}|x([0-9a-fA-F]{2}))/g;

/**
 * Writes out JavaScript escapes in strings ("P\u0061c-Man", "Pac\u2013Man", "\x4E\x69\x6B\x65"),
 * as the page shows them, so a name spelled with them is caught like any other.
 */
function withEscapesWrittenOut(text: string): string {
  return text.replace(JS_ESCAPE, (escape, backslashes: string, four?: string, braced?: string, two?: string) => {
    const point = Number.parseInt(four ?? braced ?? two ?? "", 16);
    return point <= 0x10ffff ? backslashes + String.fromCodePoint(point) : escape;
  });
}

/** A text as a reader sees it: JavaScript escapes, then HTML codes for spaces and dashes, written out. */
const asShown = (text: string) => withJoinCodesWrittenOut(withEscapesWrittenOut(text));

/** Builds a name pattern from its parts, with JOIN between them. */
const parts = (...words: string[]) => words.join(JOIN);

/**
 * Names that are never an everyday word: caught in any capitals ("pacman", "PAC-MAN", "Pac Man"),
 * with their plurals where the name takes one ("Nikes", "MacBooks"). A possessive ("Nike's",
 * "Disney’s") ends at the apostrophe, so the name before it is caught as it stands.
 */
const NAMES = new RegExp(
  String.raw`\b(` +
    [
      "HBO",
      "Nikes?",
      parts("Air", "Jordans?"),
      "Adidas",
      "Netflix",
      "Disney",
      parts("Pac", "Mans?"),
      parts("Bored", "Apes?"),
      parts("Planet", "of", "the", "Apes"),
      parts("Donkey", "Kongs?"),
      "Suno",
      "Udio",
      parts("12", "Monkeys"),
      parts("Mac", "Books?"),
      "Docker",
    ].join("|") +
    String.raw`)\b`,
  "i"
);

/**
 * Names whose words are also everyday words in lower case ("twelve monkeys at twelve keyboards"):
 * caught written as a title ("Twelve Monkeys", "TWELVE MONKEYS"), where only the film would be.
 */
const TITLED_NAMES = new RegExp(String.raw`\b(${parts("(?:Twelve|TWELVE)", "(?:Monkeys|MONKEYS)")})\b`);

/**
 * Names that are also everyday words ("supreme comfort", "delivery vans", "to converse", "an apple"):
 * caught only when capitalised in the middle of a sentence, where only the name would be.
 */
const EVERYDAY_WORD_NAMES = /\b(Supreme|SUPREME|Vans|VANS|Converse|CONVERSE|Apple|APPLE)\b/g;

/** What comes just before a word that starts a sentence, a heading, a list item or a quoted line. */
const SENTENCE_START = /(^|[.!?:;"“'‘(\[>•·|—–])\s*$/;

/**
 * The AI products the mockups used to joke about. The shop's own app names some of them as services
 * it sells through (the ChatGPT shopping feed), and the Chaos Monkeys and the concept gallery credit
 * the image model that drew them (GPT-6), so only public/, which needs none, is held to these. Any
 * version is caught: "GPT-4o", "GPT 4.1", "gpt4o".
 */
const PUBLIC_ONLY_NAMES = new RegExp(String.raw`\b(OpenAI|${parts("Chat", "GPT")}|${parts("GPT", String.raw`\d\w*`)})`, "i");

/** The first other company's name in a text, or undefined. Escapes and HTML codes count as written out. */
function otherBrandIn(written: string, extra?: RegExp): string | undefined {
  const text = asShown(written);
  const name =
    text.match(NAMES)?.[0] ?? text.match(TITLED_NAMES)?.[0] ?? (extra ? text.match(extra)?.[0] : undefined);
  if (name) return name;
  for (const match of Array.from(text.matchAll(EVERYDAY_WORD_NAMES))) {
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
    // Plurals, possessives, and any dash or space between a name's parts.
    "laced like a pair of Nikes",
    "Nike's swoosh",
    "Disney’s castle",
    "NIKES",
    "a Pac–Man maze", // en dash
    "a Pac—Man maze", // em dash
    "a pac‑man maze", // non-breaking hyphen
    "Pac-Mans everywhere",
    "a Donkey-Kong barrel",
    "DONKEY–KONG",
    "donkeykong",
    "Homage to Twelve Monkeys.",
    "TWELVE MONKEYS",
    "Twelve-Monkeys",
    "12-Monkeys",
    "Air-Jordans",
    "Bored-Ape yacht",
    "Planet-of-the-Apes",
    "a Mac Book Pro",
  ]) {
    assert.ok(otherBrandIn(text), `"${text}" is caught`);
  }
  for (const text of ["rendered by GPT-4o", "GPT 4o", "gpt4o", "GPT–4.1", "Chat GPT", "Chat-GPT"]) {
    assert.ok(otherBrandIn(text, PUBLIC_ONLY_NAMES), `"${text}" is caught in public/`);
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
    "twelve monkeys at twelve keyboards",
    "Twelve monkeys, one keyboard.",
    "a donkey, a king",
    "pacing mantra",
    "bored, apex predator",
    "a mac, a book",
  ]) {
    assert.equal(otherBrandIn(text), undefined, `"${text}" is left alone`);
  }
  assert.equal(otherBrandIn("the ChatGPT shopping feed"), undefined, "a service the app sells through is allowed in app/");
  assert.ok(otherBrandIn("the ChatGPT of hoodies", PUBLIC_ONLY_NAMES), "public/ holds no chatbot product names");
  assert.equal(otherBrandIn("the gpt partition table", PUBLIC_ONLY_NAMES), undefined, "a GPT with no version is left alone");
});

test("the matcher catches names whose dashes or spaces are HTML codes, and leaves ordinary coded text alone", () => {
  const codes = [
    ...["&ndash;", "&#8211;", "&#x2013;", "&#X2013;", "&#x02013;"],
    ...["&mdash;", "&#8212;", "&#x2014;", "&horbar;", "&minus;", "&#x2212;"],
    ...["&hyphen;", "&dash;", "&#8208;", "&#8209;", "&#x2011;", "&#45;", "&#x2D;", "&#x2d;", "&shy;", "&#173;"],
    ...["&nbsp;", "&#160;", "&#xA0;", "&#xa0;", "&NonBreakingSpace;", "&#32;", "&#x20;"],
    ...["&ensp;", "&emsp;", "&thinsp;", "&hairsp;", "&numsp;", "&#8239;", "&MediumSpace;"],
    ...["&ZeroWidthSpace;", "&#8203;", "&NoBreak;", "&lowbar;", "&#95;", "&Tab;", "&NewLine;", "&#10;"],
    ...[" &ndash; ", "&nbsp;&mdash;&nbsp;", "&nbsp; "],
  ];
  // Every name of more than one part that the matcher knows.
  const names = [
    ["Pac", "Man"],
    ["PAC", "MAN"],
    ["Pac", "Mans"],
    ["Air", "Jordans"],
    ["Bored", "Ape"],
    ["Planet", "of", "the", "Apes"],
    ["Donkey", "Kong"],
    ["12", "Monkeys"],
    ["Twelve", "Monkeys"],
    ["TWELVE", "MONKEYS"],
    ["Mac", "Book"],
  ];
  for (const code of codes) {
    for (const name of names) {
      const text = `a ${name.join(code)} nod`;
      assert.ok(otherBrandIn(text), `"${text}" is caught`);
    }
    for (const name of [["Chat", "GPT"], ["GPT", "4o"], ["gpt", "4.1"]]) {
      const text = `drawn by ${name.join(code)}`;
      assert.ok(otherBrandIn(text, PUBLIC_ONLY_NAMES), `"${text}" is caught in public/`);
    }
  }
  for (const text of [
    "<p>Play our Pac&ndash;Man game</p>",
    "Homage to “Twelve&nbsp;Monkeys.”",
    "a Donkey&#45;Kong barrel",
    "a Pac&#8211Man nod", // a browser reads a number code with no closing semicolon too
    "the Bard&nbsp;in Supreme&nbsp;hoodies", // a capitalised everyday-word name after a coded space
  ]) {
    assert.ok(otherBrandIn(text), `"${text}" is caught`);
  }
  for (const text of [
    "twelve&nbsp;monkeys at twelve&nbsp;keyboards",
    "Twelve&nbsp;monkeys, one keyboard.",
    "a donkey&mdash;a king",
    "pacing&nbsp;mantra",
    "supreme&nbsp;comfort",
    "Tees.&nbsp;Vans are not involved.",
    "Supreme&nbsp;comfort &mdash; every day.",
    "&mdash;&nbsp;Converse with the apes",
    "a mac,&nbsp;a book",
    "bored,&#160;apex predator",
    "Fish &amp; chips &copy; 2026 A&#8209;OK",
    "Pac&amp;ndash;Man", // a code written out as text shows as "&ndash;", so the name is not there
    "Pac&#99999999;Man", // not a character at all
    "Pac&ndashMan", // not a code a browser reads
    "the gpt&nbsp;partition table",
  ]) {
    assert.equal(otherBrandIn(text, PUBLIC_ONLY_NAMES), undefined, `"${text}" is left alone`);
  }
});

test("the matcher catches names spelled with JavaScript escapes or a loose &nbsp, and leaves look-alikes alone", () => {
  for (const text of [
    // JavaScript escapes in a string, for a letter, the whole name or the dash between its parts.
    'title: "P\\u0061c-Man maze"',
    'title: "\\u0050\\u0061\\u0063\\u002D\\u004D\\u0061\\u006E"',
    'title: "Pac\\u2013Man"',
    'title: "Pac\\u{2013}Man"',
    'title: "Twelve\\u00A0Monkeys"',
    "copy: '\\x4E\\x69\\x6B\\x65 drop'",
    'copy: "Air\\u00a0Jordans"',
    'copy: "\\\\\\u0050ac-Man"', // an escaped backslash, then an escape: the name is still shown
    'blurb: "Pac\\u0026ndash;Man"', // an escape that spells out an HTML code
    'blurb: "the Bard in \\u0053upreme hoodies"',
    // A no-break space or soft hyphen code with no semicolon, glued to the next word.
    "Homage to Twelve&nbspMonkeys.",
    "a Pac&nbspMan nod",
    "a Donkey&nbspKong barrel",
    "a Pac&shyMan nod",
    "Twelve&nbspMonkeys&nbsp;tee",
    "a Pac&nbsp;&nbspMan nod",
  ]) {
    assert.ok(otherBrandIn(text), `"${text}" is caught`);
  }
  assert.ok(otherBrandIn('drawn by "Chat\\u0047PT"', PUBLIC_ONLY_NAMES), "an escaped chatbot name is caught in public/");
  assert.ok(PARTISAN_SLOGANS.test(asShown("Make&nbspAmerica")), "a loose &nbsp in the slogan is caught");
  assert.ok(PARTISAN_SLOGANS.test(asShown('"\\u004Dake America"')), "an escaped slogan is caught");
  for (const text of [
    'label: "\\\\u0050ac-Man"', // an escaped backslash: the page shows the text "\u0050ac-Man"
    'pattern: /[\\u0000-\\u001f]/',
    'quote: "it\\u2019s a retro maze chase"',
    "twelve&nbspmonkeys at twelve&nbspkeyboards",
    "supreme&nbspcomfort",
    "a donkey&shyking",
    "Pac&nbspy;Man", // "&nbsp" then "y;": the name is not there
    "Pac&ndashMan", // no semicolon, and not one of the old codes a browser reads without one
  ]) {
    assert.equal(otherBrandIn(text, PUBLIC_ONLY_NAMES), undefined, `"${text}" is left alone`);
  }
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

test("the agent text pages and the news feed, as served, name no other company's brand", async () => {
  const pages = [
    ["llms.txt", llmsTxt],
    ["agents.md", agentsMd],
    ["index.md", indexMd],
    ["feed.xml", newsFeed],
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
  for (const text of ["Step aside, MAGA.", "Slogan: “Make America Go MAS-OK”", "maga hats", "Make&nbsp;America"]) {
    assert.ok(PARTISAN_SLOGANS.test(asShown(text)), `"${text}" is caught`);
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
    const text = asShown(readFileSync(path, "utf8"));
    assert.equal(text.match(PARTISAN_SLOGANS)?.[0], undefined, `${path} carries a partisan slogan`);
  }
});
