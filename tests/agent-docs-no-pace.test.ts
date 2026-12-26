import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getAllProducts } from "@/app/lib/catalog";
import { getChaosMonkeys } from "@/app/lib/chaos-monkeys";
import * as llmsRoute from "@/app/llms.txt/route";
import * as homeRoute from "@/app/index.md/route";
import * as chaosRoute from "@/app/chaos-monkeys.md/route";
import * as agentsRoute from "@/app/agents.md/route";
import * as productRoute from "@/app/md/products/[handle]/route";
import * as openapiRoute from "@/app/openapi.json/route";
import { paceClaim, paceClaimInSource } from "./support/pace-claims";

/*
 * What the shop tells AI agents promises no pace for new Chaos Monkeys apes. The series is dated ape by
 * ape, and new ones come when they come: an agent that reads "a daily series" or "new apes every week"
 * may repeat it to a writer or a shopper, when the newest ape can be weeks old. Say what the series is
 * and let its dates speak. The press page and the Chaos Monkeys page have the same rule
 * (tests/press.test.ts), and both read it from tests/support/pace-claims.ts.
 *
 * Two checks, both on every page and source file here. The plain word list is the floor this test had
 * from the start: it fails a bare "Updated daily." beside the series line, which has no word about apes
 * in its own sentence. The paired rule on top catches the wider phrasing ("new apes every week", "twice
 * a week", "regularly"). Catalog copy, where shirts say "Worn daily", gets the paired rule alone.
 */

const PLAIN_PACE = /most days|every ?day|each day|daily|nightly|weekly|hourly/i;

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

/** Where a plain pace word sits, with a little text around it, so a failure shows the sentence. */
function plainPaceIn(text: string): string | null {
  const match = PLAIN_PACE.exec(text);
  if (!match) return null;
  return text.slice(Math.max(0, match.index - 80), match.index + match[0].length + 40);
}

/** A pace promised in served text, by the plain word list or by the paired rule. */
const promisesPace = (text: string) => plainPaceIn(text) ?? paceClaim(text);

/** The same for page source. */
const promisesPaceInSource = (source: string) => plainPaceIn(source) ?? paceClaimInSource(source);

async function served(): Promise<Record<string, string>> {
  const pages: Record<string, string> = {
    "/llms.txt": await llmsRoute.GET().text(),
    "/index.md": await homeRoute.GET().text(),
    "/chaos-monkeys.md": await chaosRoute.GET().text(),
    "/agents.md": await agentsRoute.GET().text(),
    "/openapi.json": await (await openapiRoute.GET()).text(),
  };
  for (const product of getAllProducts()) {
    const response = await productRoute.GET(new Request(`https://a-ok.ai/md/products/${product.handle}`), {
      params: Promise.resolve({ handle: product.handle }),
    });
    pages[`/products/${product.handle}.md`] = await response.text();
  }
  return pages;
}

test("no agent page promises a pace for new apes", async () => {
  const pages = await served();
  assert.ok(Object.keys(pages).length > 5, "the agent pages and every product page were read");
  for (const [page, text] of Object.entries(pages)) {
    assert.ok(text.length > 0, `${page} is empty`);
    const found = promisesPace(text);
    assert.equal(found, null, `${page} promises a pace: ${JSON.stringify(found)}`);
  }
});

test("the agent pages still name the series and show its dates", async () => {
  const pages = await served();
  const newest = getChaosMonkeys()[0];
  assert.ok(newest, "the series has apes");
  assert.match(pages["/llms.txt"], /Chaos Monkeys, a series of AI-made ape posters/);
  assert.match(pages["/index.md"], /## Latest Chaos Monkeys \(/, "the home page dates the newest apes");
  assert.match(pages["/chaos-monkeys.md"], new RegExp(`${getChaosMonkeys().length} so far, newest first`));
});

test("the WebMCP tools, the /agents page and the series' own module promise no pace either", () => {
  // .tsx can't be loaded here, so these are read as text: their words to agents are plain strings in them.
  for (const file of ["app/components/WebMcpTools.tsx", "app/agents/page.tsx", "app/lib/agents-page.ts", "app/lib/chaos-monkeys.ts"]) {
    const found = promisesPaceInSource(read(file));
    assert.equal(found, null, `${file} promises a pace: ${JSON.stringify(found)}`);
  }
});

/** Pace claims for new apes: the wording #335 took out, then the ways a later change could put one back. */
const CLAIMS = [
  "a daily series of AI-made ape posters",
  "A new batch of AI-made apes every day.",
  "New apes most days.",
  "Chaos Monkeys: the daily drop of new A-OK apes.",
  "New apes every week.",
  "A fresh Chaos Monkey each week.",
  "A weekly series of AI-made ape posters.",
  "New designs twice a week.",
  "Three new apes a week.",
  "An ape a day.",
  "A new ape every morning.",
  "New apes every Friday.",
  "New apes drop on Fridays.",
  "The series grows every few days.",
  "Fresh posters every other week.",
  "Monthly drops of new apes.",
  "We add new apes regularly.",
  "New monkeys land several times a week.",
  "The series keeps growing.",
  "A steady stream of new apes.",
  "New apes all the time.",
  "Chaos Monkeys are published on a weekly schedule.",
  "New apes every seven days.",
  "The collection grows weekly.",
];

test("the check catches the old wording and the new ways to promise a pace", () => {
  for (const claim of CLAIMS) {
    assert.notEqual(paceClaim(claim), null, claim);
  }
});

test("the check catches a pace claim put back into a copy of a page agents read", async () => {
  const pages = await served();
  const product = Object.keys(pages).find((page) => page.startsWith("/products/"))!;
  for (const page of ["/llms.txt", "/index.md", "/chaos-monkeys.md", "/agents.md", product]) {
    for (const claim of CLAIMS) {
      const broken = pages[page].replace("\n", `\n${claim}\n`);
      assert.equal(paceClaim(broken), claim, `${page} with "${claim}"`);
    }
  }
  // The series' own opening line, made weekly in place.
  const series = "A series of AI-made ape posters from A-OK, each with the date it was published.";
  assert.ok(pages["/chaos-monkeys.md"].includes(series), "the Chaos Monkeys page still opens with its line");
  assert.notEqual(paceClaim(pages["/chaos-monkeys.md"].replace(series, series.replace("A series", "A weekly series"))), null);
  // An OpenAPI description that promises one.
  const openapi = pages["/openapi.json"].replace(/("description":\s*")/, "$1New apes every week. ");
  assert.notEqual(openapi, pages["/openapi.json"], "the OpenAPI document has a description to break");
  assert.notEqual(paceClaim(openapi), null);
});

test("the plain word list still fails a bare pace sentence beside the series, which the paired rule alone lets by", async () => {
  const pages = await served();
  const dated = "each with the date it was published.";
  assert.ok(pages["/chaos-monkeys.md"].includes(dated), "the Chaos Monkeys page still dates its apes");
  for (const added of ["Updated daily.", "Refreshed every day.", "New apes every week."]) {
    const broken = pages["/chaos-monkeys.md"].replace(dated, `${dated} ${added}`);
    assert.notEqual(promisesPace(broken), null, `/chaos-monkeys.md with "${added}"`);
  }
  const llms = pages["/llms.txt"];
  const series = "a series of AI-made ape posters, each dated";
  assert.ok(llms.includes(series), "llms.txt still names the series");
  for (const added of ["Updated daily.", "Refreshed every day."]) {
    assert.notEqual(promisesPace(llms.replace(series, `${series}. ${added} They`)), null, `/llms.txt with "${added}"`);
    // Why the floor stays: "Updated daily." names no ape, series or drop in its own sentence.
    assert.equal(paceClaim(`${added}`), null);
  }
  const source = read("app/lib/agent-docs.ts");
  assert.ok(source.includes(dated), "the agent docs source has the series line");
  assert.notEqual(promisesPaceInSource(source.replace(dated, `${dated} Updated daily.`)), null);
});

test("the check catches a pace claim in page source, wrapped over lines and around a link", () => {
  const source = read("app/agents/page.tsx");
  const anchor = '<p className="mt-3">';
  assert.ok(source.includes(anchor), "the /agents page has a paragraph to break");
  const claims = [
    'New Chaos Monkeys apes{" "}\n            <a href="/chaos-monkeys" className={LINK}>\n              land here\n            </a>{" "}\n            every week.',
    "Fresh\n            apes,\n            twice a\n            month.",
    'description: "The newest Chaos Monkeys apes, added daily.",',
  ];
  for (const claim of claims) {
    assert.notEqual(paceClaimInSource(source.replace(anchor, `${anchor}\n            ${claim}`)), null, claim);
  }
});

test("the paired rule lets through time words that promise nothing about new apes", () => {
  for (const fine of [
    "One version. Pinned. Worn daily. The Apes on Keys ape hangs from an oversized safety pin.",
    "Carry the gradient. Water weekly. Our Apes on Keys ape walks off with a potted cutting.",
    "Features a high-intensity ape hybrid with a typewriter For burnout poets and agents with a daily word quota",
    'Oct 1, 2026. "SAVE OFTEN. LEARN EVENTUALLY."',
    "The shirt is a unisex Bella + Canvas 3001 in a regular fit.",
    "The hoodie deal uses its own checkout button on this page.",
    "Each piece is made for your order, and most arrive within a week.",
    "A series of AI-made ape posters from A-OK, each with the date it was published. 14 so far, newest first.",
    "An everyday tee with the A-OK ape on the chest.",
  ]) {
    assert.equal(paceClaim(fine), null, fine);
  }
});

test("no product's own copy in the catalog reads as a pace claim, archived ones included", () => {
  // Product pages print a product's description, so its garment copy must not trip the paired rule if it
  // is shown. This copy gets the paired rule alone: "Worn daily" and "Water weekly" are garment words here.
  type Node = { handle: string; title: string; description: string; descriptionHtml?: string; seo?: { title?: string; description?: string } };
  const catalog = JSON.parse(read("product-catalog.json")) as { products: { edges: Array<{ node: Node }> } };
  assert.ok(catalog.products.edges.length > 50, "the catalog was read");
  for (const { node } of catalog.products.edges) {
    const html = (node.descriptionHtml ?? "").replace(/<[^>]+>/g, " ");
    for (const text of [node.title, node.description, node.seo?.title, node.seo?.description, html]) {
      const found = text ? paceClaim(text) : null;
      assert.equal(found, null, `${node.handle}: ${JSON.stringify(found)}`);
    }
  }
});
