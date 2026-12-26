import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { agentShirtsSections } from "@/app/lib/agent-shirts";
import { getAllProducts, isShopOnlyDownload } from "@/app/lib/catalog";
import { dataScientistsSections } from "@/app/lib/data-scientist-gifts";
import { giftGuideSections } from "@/app/lib/gift-guide";
import { llmShirtsSections } from "@/app/lib/llm-shirts";
import { AGENTS_LINK_LABEL, topicLinksFor } from "@/app/lib/topic-links";
import { TOPIC_PAGES, topicPageSections } from "@/app/lib/topic-pages";

// Product pages link to the topic pages that list them (the gift guide, LLM shirts, AI agent shirts,
// gifts for data scientists, and the machine learning, AI researcher and software engineer shirts pages)
// and to the agent page, read from each page's own list, and never to a page that doesn't list them.

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

const pages = [
  { path: "/ai-agent-shirts", sections: agentShirtsSections() },
  { path: "/llm-shirts", sections: llmShirtsSections() },
  { path: "/gifts-for-data-scientists", sections: dataScientistsSections() },
  ...TOPIC_PAGES.map((page) => ({ path: page.path, sections: topicPageSections(page) })),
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
  // On the gift guide, and on the AI researcher shirts page since 13 December 2026, in place of the
  // Operator Turnaround hoodie while it is off sale.
  assert.deepEqual(hrefs("a-ok-deepfake-hoodie"), ["/ai-researcher-shirts#group-looking-inside", "/gift-guide#group-always-cold", "/agents"]);
  // On the AI agent shirts page too since 10 December 2026, in place of an all-over print, and on the
  // software engineer shirts page since its start.
  assert.deepEqual(hrefs("a-ok-escape-key-hoodie"), [
    "/ai-agent-shirts#group-while-it-works",
    "/software-engineer-shirts#group-at-the-desk",
    "/gift-guide#group-always-cold",
    "/agents",
  ]);
  // On the software engineer shirts page alone, and the agent page.
  assert.deepEqual(hrefs("a-ok-mechanical-tee"), ["/software-engineer-shirts#group-at-the-desk", "/agents"]);
  // On none of them: only the agent page.
  assert.deepEqual(hrefs("a-ok-baby-ape-little-operator"), ["/agents"]);
  // On the gifts for data scientists page, the machine learning shirts page and two others, in the pages' fixed order.
  assert.deepEqual(hrefs("a-ok-local-minimum-tee"), [
    "/llm-shirts#group-how-it-gets-made",
    "/gifts-for-data-scientists#group-while-it-trains",
    "/machine-learning-shirts#group-while-it-trains",
    "/gift-guide#group-trains-models",
    "/agents",
  ]);
  assert.deepEqual(hrefs("a-ok-key-rotation-tee"), ["/software-engineer-shirts#group-keeping-it-running", "/agents"]);
  // Each page is named in its own heading's words, for shoppers and search engines alike.
  assert.equal(topicLinksFor("a-ok-key-rotation-tee")[0]?.label, "Software engineer t-shirts: Keeping it running");
  assert.equal(topicLinksFor("a-ok-sharded-tee")[1]?.label, "LLM joke t-shirts: How it gets made");
  assert.deepEqual(hrefs("a-ok-knowledge-graph-tee"), [
    "/gifts-for-data-scientists#group-what-is-close",
    "/ai-researcher-shirts#group-looking-inside",
    "/agents",
  ]);
  const labels = topicLinksFor("a-ok-long-running-tee").map((link) => link.label);
  assert.deepEqual(labels, [
    "AI agent t-shirts: While the agent works",
    "Gift guide: For an AI engineer who builds agents",
    "Shop with your AI agent: it can open checkout, you pay",
  ]);
  // All-over prints have no maker on a labour list, so no topic page features them (app/lib/fair-made.ts);
  // since 10 December 2026 they are archived (off sale) too, so not even the agent page is linked.
  assert.deepEqual(hrefs("a-ok-multithreaded-tee"), []);
  assert.deepEqual(hrefs("a-ok-paperclip-maximizer-hoodie"), []);
  assert.deepEqual(hrefs("a-ok-sharded-tee"), [
    "/ai-agent-shirts#group-many-at-once",
    "/llm-shirts#group-how-it-gets-made",
    "/machine-learning-shirts#group-while-it-trains",
    "/agents",
  ]);
});

test("the agent page link says what an agent does there: the buyer still pays", () => {
  // On /agents the agent finds a product and opens checkout; the person pays on Stripe's page.
  assert.match(AGENTS_LINK_LABEL, /you pay/);
  assert.doesNotMatch(AGENTS_LINK_LABEL, /\b(buys?|bought|orders? it|pays? for)\b/i);
  assert.match(read("app/agents/page.tsx"), /You still pay, on the checkout page\./);
  assert.match(read("app/lib/topic-links.ts"), /label: AGENTS_LINK_LABEL/);
});

test("a product the pages drop loses its links, and an unknown product gets none", () => {
  const without = getAllProducts().filter((product) => product.handle !== "a-ok-long-running-tee");
  assert.deepEqual(topicLinksFor("a-ok-long-running-tee", without), []);
  assert.deepEqual(topicLinksFor("no-such-product"), []);
});

test("every product on sale links to the agent page, which sends an agent to the whole shop, bar a shop-only download", () => {
  for (const product of getAllProducts()) {
    // The Desk Kit is sold in the shop's own cart only: no agent route sells it, so its page doesn't send one there.
    const agentLink = topicLinksFor(product.handle).some((link) => link.href === "/agents");
    assert.equal(agentLink, !isShopOnlyDownload(product.handle), product.handle);
    if (agentLink) assert.equal(topicLinksFor(product.handle).at(-1)?.href, "/agents", product.handle);
  }
});

test("each link's anchor is a heading the page draws", () => {
  for (const file of [
    "app/ai-agent-shirts/page.tsx",
    "app/llm-shirts/page.tsx",
    "app/gifts-for-data-scientists/page.tsx",
    "app/gift-guide/page.tsx",
    "app/components/TopicPage.tsx",
  ]) {
    assert.match(read(file), /id=\{`group-\$\{section\.id\}`\}/, file);
    // A jump lands with the heading below the sticky top bar (about 86px tall), not under it.
    assert.match(read(file), /id=\{`group-\$\{section\.id\}`\}\s+className="[^"]*\bscroll-mt-24\b/, file);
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
