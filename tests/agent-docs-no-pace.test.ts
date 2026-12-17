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

/*
 * What the shop tells AI agents promises no pace for new Chaos Monkeys apes. The series is dated ape by
 * ape, and new ones come when they come: an agent that reads "a daily series" may repeat it to a writer
 * or a shopper, when the newest ape can be weeks old. Say what the series is and let its dates speak.
 * The press page and the Chaos Monkeys page have the same rule (tests/press.test.ts).
 */

const PACE = /most days|every ?day|each day|daily|nightly|weekly|hourly/i;

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

/** Where a pace word sits, with a little text around it, so a failure shows the sentence. */
function paceIn(text: string): string | null {
  const match = PACE.exec(text);
  if (!match) return null;
  return JSON.stringify(text.slice(Math.max(0, match.index - 80), match.index + match[0].length + 40));
}

async function served(): Promise<Record<string, string>> {
  const pages: Record<string, string> = {
    "/llms.txt": await llmsRoute.GET().text(),
    "/index.md": await homeRoute.GET().text(),
    "/chaos-monkeys.md": await chaosRoute.GET().text(),
    "/agents.md": await agentsRoute.GET().text(),
    "/openapi.json": await (await openapiRoute.GET()).text(),
  };
  for (const product of getAllProducts()) {
    const response = productRoute.GET(new Request(`https://a-ok.ai/md/products/${product.handle}`), {
      params: { handle: product.handle },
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
    const found = paceIn(text);
    assert.equal(found, null, `${page} promises a pace: ${found}`);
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
    const found = paceIn(read(file));
    assert.equal(found, null, `${file} promises a pace: ${found}`);
  }
});

test("the check itself catches the old wording", () => {
  for (const old of [
    "a daily series of AI-made ape posters",
    "A new batch of AI-made apes every day.",
    "New apes most days.",
    "Chaos Monkeys: the daily drop of new A-OK apes.",
  ]) {
    assert.notEqual(paceIn(old), null, old);
  }
});
