// Every guide that tells a buyer to email a photo of a damaged item says where to send it, with the Return
// Policy page's own address (RETURNS_EMAIL in app/lib/returns.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { buildLlmsTxt, buildTerminalCatalog } from "@/app/lib/agent-docs";
import { buildAgentsGuide } from "@/app/lib/agents-page";
import { RETURNS_ANSWER } from "@/app/lib/product-questions";
import { RETURNS_EMAIL } from "@/app/lib/returns";

const oneLine = (text: string) => text.replace(/\s+/g, " ");

const GUIDES: Array<[string, () => string]> = [
  ["/agents.md", () => buildAgentsGuide(new Date("2026-12-27T12:00:00Z"))],
  ["/llms.txt", buildLlmsTxt],
  ["/catalog.txt, the home page for terminals", buildTerminalCatalog],
  ["the product pages' returns answer", () => RETURNS_ANSWER],
];

for (const [name, build] of GUIDES) {
  test(`${name} says where the photo of a damaged item goes`, () => {
    const text = oneLine(build());
    const asks = text.match(/emails? a photo(?: of it)?/g) ?? [];
    assert.ok(asks.length > 0, "it tells the buyer to email a photo");
    const answered = text.split(/emails? a photo(?: of it)?/).slice(1);
    for (const rest of answered) assert.ok(rest.startsWith(` to ${RETURNS_EMAIL}`), rest.slice(0, 80));
  });
}

test("the address is the Return Policy page's, and is typed in one place only", () => {
  assert.equal(RETURNS_EMAIL, "returns@a-ok.ai");
  const page = readFileSync("app/returns/page.tsx", "utf8");
  assert.match(page, /Email a photo of the item to \{RETURNS_EMAIL\}/);
  assert.match(page, /href=\{`mailto:\$\{RETURNS_EMAIL\}`\}/);
  const typed = readdirSync("app", { recursive: true, encoding: "utf8" })
    .filter((file) => /\.(ts|tsx)$/.test(file))
    .filter((file) => readFileSync(path.join("app", file), "utf8").includes(RETURNS_EMAIL));
  assert.deepEqual(typed, [path.join("lib", "returns.ts")]);
});
