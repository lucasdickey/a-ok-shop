import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { agentShirtsSections } from "@/app/lib/agent-shirts";
import { getAllProducts } from "@/app/lib/catalog";
import { giftGuideSections } from "@/app/lib/gift-guide";
import { llmShirtsSections } from "@/app/lib/llm-shirts";
import { topicLinksFor } from "@/app/lib/topic-links";

// Product pages link to the topic pages that list them (the gift guide, LLM shirts, AI agent shirts)
// and to the agent page, read from each page's own list, and never to a page that doesn't list them.

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

const pages = [
  { path: "/ai-agent-shirts", sections: agentShirtsSections() },
  { path: "/llm-shirts", sections: llmShirtsSections() },
  { path: "/gift-guide", sections: giftGuideSections() },
];

test("each product links to exactly the topic pages that list it, at its group", () => {
  for (const product of getAllProducts()) {
    const links = topicLinksFor(product.handle);
    const expected = pages.flatMap(({ path: page, sections }) => {
      const group = sections.find((section) => section.items.some((item) => item.product.handle === product.handle));
      return group ? [`${page}#group-${group.id}`] : [];
    });
    assert.deepEqual(
      links.map((link) => link.href).filter((href) => href !== "/agents"),
      expected,
      product.handle
    );
  }
});

test("the examples read right", () => {
  const hrefs = (handle: string) => topicLinksFor(handle).map((link) => link.href);
  // On all three pages.
  assert.deepEqual(hrefs("a-ok-auto-compact-tee"), [
    "/ai-agent-shirts#group-while-it-works",
    "/llm-shirts#group-what-goes-in",
    "/gift-guide#group-builds-agents",
    "/agents",
  ]);
  // On the gift guide only.
  assert.deepEqual(hrefs("a-ok-escape-key-hoodie"), ["/gift-guide#group-always-cold", "/agents"]);
  // On none of them: only the agent page.
  assert.deepEqual(hrefs("a-ok-mechanical-tee"), ["/agents"]);
  const labels = topicLinksFor("a-ok-long-running-tee").map((link) => link.label);
  assert.deepEqual(labels, [
    "AI agent shirts: While the agent works",
    "Gift guide: For an AI engineer who builds agents",
    "Have your AI agent buy it for you",
  ]);
});

test("a product the pages drop loses its links, and an unknown product gets none", () => {
  const without = getAllProducts().filter((product) => product.handle !== "a-ok-long-running-tee");
  assert.deepEqual(topicLinksFor("a-ok-long-running-tee", without), []);
  assert.deepEqual(topicLinksFor("no-such-product"), []);
});

test("every product on sale links to the agent page, which sends an agent to the whole shop", () => {
  for (const product of getAllProducts()) {
    assert.equal(topicLinksFor(product.handle).at(-1)?.href, "/agents", product.handle);
  }
});

test("each link's anchor is a heading the page draws", () => {
  for (const file of ["app/ai-agent-shirts/page.tsx", "app/llm-shirts/page.tsx", "app/gift-guide/page.tsx"]) {
    assert.match(read(file), /id=\{`group-\$\{section\.id\}`\}/, file);
  }
});

test("the product page draws the links on the server, and leaves the photo code alone", () => {
  const page = read("app/products/[handle]/page.tsx");
  assert.match(page, /<TopicLinks links=\{topicLinksFor\(product\.handle\)\} \/>/);
  const block = read("app/components/product/TopicLinks.tsx");
  assert.doesNotMatch(block, /^['"]use client['"]/m);
  assert.match(block, /if \(links\.length === 0\) return null;/);
  // Plain links with no visit tag: they lead to a list, not to checkout.
  assert.doesNotMatch(read("app/lib/topic-links.ts"), /withSourceTag|src=/);
});
