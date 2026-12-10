import { test } from "node:test";
import assert from "node:assert/strict";
import { buildLlmsTxt, productMarkdownUrl, productUrl } from "@/app/lib/agent-docs";
import { AGENT_SHIRTS_GROUPS } from "@/app/lib/agent-shirts";
import { agentsDeliveryLines, buildAgentsGuide } from "@/app/lib/agents-page";
import { getAllProducts, getProductByHandle } from "@/app/lib/catalog";
import { DATA_SCIENTISTS_GROUPS } from "@/app/lib/data-scientist-gifts";
import { garmentFor, isFairMade } from "@/app/lib/fair-made";
import { GIFT_GUIDE_GROUPS, sectionsFromGroups, type GiftGuideGroup } from "@/app/lib/gift-guide";
import { LLM_SHIRTS_GROUPS } from "@/app/lib/llm-shirts";
import { MAKERS } from "@/app/lib/product-questions";

// The owner's rule: "sourcing merchandise from sweat shops are a no-no". The shop's topic pages are
// where search and posts lead, so they feature only products printed on a garment whose maker an
// independent labour group lists (app/lib/fair-made.ts). Products off those lists stay on sale.
// The agent-readable guide (/llms.txt and /agents.md) offers the same fair-made products only.

const all = getAllProducts();
const byHandle = new Map(all.map((product) => [product.handle, product]));

const PAGES: ReadonlyArray<{ name: string; file: string; groups: readonly GiftGuideGroup[] }> = [
  { name: "gift guide", file: "app/lib/gift-guide.ts", groups: GIFT_GUIDE_GROUPS },
  { name: "AI agent shirts", file: "app/lib/agent-shirts.ts", groups: AGENT_SHIRTS_GROUPS },
  { name: "gifts for data scientists", file: "app/lib/data-scientist-gifts.ts", groups: DATA_SCIENTISTS_GROUPS },
  { name: "LLM shirts", file: "app/lib/llm-shirts.ts", groups: LLM_SHIRTS_GROUPS },
];

test("every topic page picks only products whose garment maker is on a labour group's list", () => {
  for (const page of PAGES) {
    for (const { handle } of page.groups.flatMap((group) => group.picks)) {
      const product = byHandle.get(handle);
      assert.ok(product, `${handle} (${page.name}) is not in the catalog`);
      assert.ok(
        isFairMade(product),
        `${handle} on the ${page.name} page is printed on ${garmentFor(product) ?? "an unknown garment"}, whose maker is on no labour list: replace it in ${page.file}`
      );
    }
  }
});

test("the rule follows the shop's maker record: listed makers in, the rest out", () => {
  // Listed: Bella + Canvas 3001 tee, Gildan 18500 hoodie, Stanley/Stella Chaser hoodie, Comfort Colors cap.
  assert.deepEqual(Object.keys(MAKERS).sort(), ["bc3001", "ccCap", "chaser", "gildan18500"]);
  for (const handle of [
    "a-ok-long-running-tee",
    "a-ok-escape-key-hoodie",
    "a-ok-operator-turnaround-hoodie",
    "a-ok-baby-ape-little-operator",
    "a-ok-cap",
  ]) {
    assert.equal(isFairMade(byHandle.get(handle)!), true, handle);
  }
  // On no list: all-over prints (archived since 10 December 2026, so read from their kept records; still out
  // if they come back), the Cotton Heritage sweatshirts, and older products whose garment no record names.
  for (const handle of ["a-ok-paperclip-maximizer-hoodie", "a-ok-caps-lock-tee", "a-ok-multithreaded-tee", "a-ok-multithreaded-hoodie"]) {
    const product = getProductByHandle(handle, { includeArchived: true });
    assert.ok(product?.archived, `${handle} is archived`);
    assert.equal(isFairMade(product), false, handle);
  }
  for (const handle of [
    "a-ok-blueprint-sweatshirt",
    "a-ok-fuzzy-spectrum-sweatshirt",
    "1984-ape",
  ]) {
    const product = byHandle.get(handle);
    assert.ok(product, `${handle} stays on sale`);
    assert.equal(isFairMade(product), false, handle);
  }
});

test("the A-OK cap is fair-made, so a gift or topic page may feature it, with its US-only note", () => {
  const cap = byHandle.get("a-ok-cap");
  assert.ok(cap, "the cap is on sale");
  assert.equal(garmentFor(cap), "ccCap");
  assert.equal(isFairMade(cap), true);
  const groups: GiftGuideGroup[] = [
    { id: "add-ons", title: "Add-ons", intro: "Small things.", picks: [{ handle: "a-ok-cap", joke: "The ape's own hat." }] },
  ];
  const sections = sectionsFromGroups(groups, all);
  assert.deepEqual(
    sections.map((section) => [section.id, section.items.map((item) => item.product.handle)]),
    [["add-ons", ["a-ok-cap"]]]
  );
  assert.equal(sections[0].items[0].shippingNote, "Ships to US addresses only.");
});

test("a page's shared builder drops a pick whose maker is on no list, even if one is added by mistake", () => {
  const groups: GiftGuideGroup[] = [
    {
      id: "mixed",
      title: "Mixed",
      intro: "One listed, one not.",
      picks: [
        { handle: "a-ok-long-running-tee", joke: "Listed maker." },
        { handle: "a-ok-blueprint-sweatshirt", joke: "Maker on no list." },
      ],
    },
    { id: "unlisted", title: "Unlisted", intro: "None listed.", picks: [{ handle: "a-ok-paperclip-maximizer-hoodie", joke: "All-over print." }] },
  ];
  const sections = sectionsFromGroups(groups, all);
  assert.deepEqual(
    sections.map((section) => [section.id, section.items.map((item) => item.product.handle)]),
    [["mixed", ["a-ok-long-running-tee"]]]
  );
});

test("the agent-readable guide offers every fair-made product and no other", () => {
  const llms = buildLlmsTxt();
  const guide = buildAgentsGuide(new Date("2026-12-10T17:00:00Z"));
  const notFair = all.filter((product) => !isFairMade(product));
  // Today: the two Cotton Heritage sweatshirts, and three older products whose garment no record names.
  assert.ok(notFair.length > 0, "some product on sale is off the lists, so this test checks something");
  for (const product of all) {
    const listed = llms.includes(`(${productMarkdownUrl(product.handle)})`);
    assert.equal(listed, isFairMade(product), `${product.handle} ${listed ? "is" : "isn't"} listed in llms.txt`);
  }
  for (const product of notFair) {
    for (const address of [productMarkdownUrl(product.handle), productUrl(product.handle)]) {
      assert.ok(!guide.includes(address), `/agents.md names ${product.handle}, whose maker is on no labour list`);
    }
  }
  // The guide's Christmas line reads only the products it offers.
  for (const { handle } of agentsDeliveryLines()) {
    assert.ok(isFairMade(byHandle.get(handle)!), `/agents.md's Christmas line reads ${handle}`);
  }
});
