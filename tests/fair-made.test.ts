import { test } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { GET as acpCatalog } from "@/app/api/acp/catalog/route";
import { POST as acpCheckout } from "@/app/api/acp/checkout/route";
import { GET as oldCatalog } from "@/app/api/catalog/route";
import { GET as mppCatalog } from "@/app/api/mpp/catalog/route";
import { GET as mppProducts } from "@/app/api/mpp/products/route";
import { GET as storefront } from "@/app/api/storefront/route";
import { buildLlmsTxt, productMarkdownUrl, productUrl } from "@/app/lib/agent-docs";
import { AGENT_SHIRTS_GROUPS } from "@/app/lib/agent-shirts";
import { agentsDeliveryLines, buildAgentsGuide } from "@/app/lib/agents-page";
import { AGENT_ONLY_TAG, getAgentProducts, getAllProducts, getProductByHandle, isShopOnlyDownload } from "@/app/lib/catalog";
import { DATA_SCIENTISTS_GROUPS } from "@/app/lib/data-scientist-gifts";
import { garmentFor, isFairMade, listedForAgents } from "@/app/lib/fair-made";
import { generateProductFeed } from "@/app/lib/product-feed";
import { SITE_URL } from "@/app/lib/site";
import { GIFT_GUIDE_GROUPS, sectionsFromGroups, type GiftGuideGroup } from "@/app/lib/gift-guide";
import { LLM_SHIRTS_GROUPS } from "@/app/lib/llm-shirts";
import { MAKERS } from "@/app/lib/product-questions";
import { TOPIC_PAGES } from "@/app/lib/topic-pages";

// The owner's rule: "sourcing merchandise from sweat shops are a no-no". The shop's topic pages are
// where search and posts lead, so they feature only products printed on a garment whose maker an
// independent labour group lists (app/lib/fair-made.ts). Products off those lists stay on sale.
// The agent-readable guide (/llms.txt and /agents.md) offers the same fair-made products only.

const all = getAllProducts();
const byHandle = new Map(all.map((product) => [product.handle, product]));
// Downloads sold in the shop's own cart only (the Desk Kit): nothing is made, so no maker is checked, and no agent
// route sells them, so every agent list leaves them out. They are not "off the lists" for their maker.
const SHOP_ONLY = all.filter((product) => isShopOnlyDownload(product.handle)).map((product) => product.handle);

const PAGES: ReadonlyArray<{ name: string; file: string; groups: readonly GiftGuideGroup[] }> = [
  { name: "gift guide", file: "app/lib/gift-guide.ts", groups: GIFT_GUIDE_GROUPS },
  { name: "AI agent shirts", file: "app/lib/agent-shirts.ts", groups: AGENT_SHIRTS_GROUPS },
  { name: "gifts for data scientists", file: "app/lib/data-scientist-gifts.ts", groups: DATA_SCIENTISTS_GROUPS },
  { name: "LLM shirts", file: "app/lib/llm-shirts.ts", groups: LLM_SHIRTS_GROUPS },
  ...TOPIC_PAGES.map((page) => ({ name: page.name, file: "app/lib/topic-pages.ts", groups: page.groups })),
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
  // Listed: Bella + Canvas 3001 tee, Gildan 18500 hoodie, Gildan 18000 crewneck, Stanley/Stella Chaser hoodie, Comfort Colors cap.
  assert.deepEqual(Object.keys(MAKERS).sort(), ["bc3001", "ccCap", "chaser", "gildan18000", "gildan18500"]);
  for (const handle of [
    "a-ok-long-running-tee",
    "a-ok-escape-key-hoodie",
    "a-ok-baby-ape-little-operator",
    "a-ok-cap",
  ]) {
    assert.equal(isFairMade(byHandle.get(handle)!), true, handle);
  }
  // The Stanley/Stella Chaser hoodie, Operator Turnaround, is off sale until its art is redrawn: read from its kept record.
  const chaser = getProductByHandle("a-ok-operator-turnaround-hoodie", { includeArchived: true });
  assert.ok(chaser?.archived, "the Operator Turnaround hoodie is archived");
  assert.equal(isFairMade(chaser), true, "the Chaser's maker is listed");
  // On no list: all-over prints (archived since 10 December 2026, so read from their kept records; still out
  // if they come back), the Cotton Heritage sweatshirt, and an older product whose garment no record names.
  for (const handle of ["a-ok-paperclip-maximizer-hoodie", "a-ok-caps-lock-tee", "a-ok-multithreaded-tee", "a-ok-multithreaded-hoodie"]) {
    const product = getProductByHandle(handle, { includeArchived: true });
    assert.ok(product?.archived, `${handle} is archived`);
    assert.equal(isFairMade(product), false, handle);
  }
  // The Cotton Heritage sweatshirt, Fuzzy Spectrum, is off sale since 14 December 2026 until its original art and a
  // fair-made blank are in: read from its kept record, and still out if it comes back on the same blank.
  const fuzzy = getProductByHandle("a-ok-fuzzy-spectrum-sweatshirt", { includeArchived: true });
  assert.ok(fuzzy?.archived, "the Fuzzy Spectrum sweatshirt is archived");
  assert.equal(isFairMade(fuzzy), false, "the M2480's maker is on no list");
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
        { handle: "a-ok-fuzzy-spectrum-sweatshirt", joke: "Maker on no list." },
      ],
    },
    { id: "unlisted", title: "Unlisted", intro: "None listed.", picks: [{ handle: "a-ok-paperclip-maximizer-hoodie", joke: "All-over print." }] },
  ];
  // Fuzzy Spectrum is off sale (archived) since 14 December 2026: hand its kept record to the builder, so the maker
  // check, not its absence from the shop, is what drops it.
  const fuzzy = getProductByHandle("a-ok-fuzzy-spectrum-sweatshirt", { includeArchived: true })!;
  const sections = sectionsFromGroups(groups, [...all, { ...fuzzy, archived: false }]);
  assert.deepEqual(
    sections.map((section) => [section.id, section.items.map((item) => item.product.handle)]),
    [["mixed", ["a-ok-long-running-tee"]]]
  );
});

test("the agent-readable guide offers every fair-made product and no other", () => {
  const llms = buildLlmsTxt();
  const guide = buildAgentsGuide(new Date("2026-12-10T17:00:00Z"));
  const notFair = all.filter((product) => !isFairMade(product) && !SHOP_ONLY.includes(product.handle));
  // None today (OFF_THE_LISTS): every product on sale must be listed, and any that leaves the lists must not be.
  assert.deepEqual(notFair.map((product) => product.handle).sort(), [...OFF_THE_LISTS].sort());
  for (const product of all) {
    const listed = llms.includes(`(${productMarkdownUrl(product.handle)})`);
    assert.equal(listed, isFairMade(product), `${product.handle} ${listed ? "is" : "isn't"} listed in llms.txt`);
  }
  for (const product of [...notFair, ...SHOP_ONLY.map((handle) => byHandle.get(handle)!)]) {
    for (const address of [productMarkdownUrl(product.handle), productUrl(product.handle)]) {
      assert.ok(!guide.includes(address), `/agents.md names ${product.handle}, whose maker is on no labour list`);
    }
  }
  // The guide's Christmas line reads only the products it offers.
  for (const { handle } of agentsDeliveryLines()) {
    assert.ok(isFairMade(byHandle.get(handle)!), `/agents.md's Christmas line reads ${handle}`);
  }
});

// The products on sale today whose garment maker we can't show is on a labour list, named so a slip in the
// rule shows too. None today: the Ape-ocalypse hoodie, the last, left once its Printful link named the Gildan
// 18500 (12 December 2026). The Fuzzy Spectrum sweatshirt, on the unlisted Cotton Heritage M2480, was here
// until 14 December 2026, when it was archived (taken off sale).
const OFF_THE_LISTS: string[] = [
];

// Moved onto blanks from listed makers on 14 December 2026, at the same prices: each is now fair-made, on
// the garment named here, and back on the product feed and every agent list.
const MOVED_TO_FAIR_BLANKS: ReadonlyArray<{ handle: string; garment: string }> = [
  { handle: "a-ok-blueprint-sweatshirt", garment: "gildan18000" },
  { handle: "1984-ape", garment: "gildan18500" }, // A-OK 2034 Prophecy Hoodie
  { handle: "a-ok-the-typewriter", garment: "bc3001" }, // Hallucinated Keystrokes Tee
];

test("the products moved onto fair-made blanks count as fair-made, on their new garment, and are listed for agents", async () => {
  for (const { handle, garment } of MOVED_TO_FAIR_BLANKS) {
    const product = byHandle.get(handle);
    assert.ok(product, `${handle} is on sale`);
    assert.equal(garmentFor(product), garment, handle);
    assert.equal(isFairMade(product), true, handle);
    // Every variant on sale names a Printful variant, so the owner's order email and Printful get the right blank.
    for (const { node } of product.variants.edges.filter((edge) => edge.node.availableForSale)) {
      assert.match(node.sku ?? "", /^printful-\d+$/, `${handle} ${node.title}`);
    }
  }
  const handleOf = new Map(getAgentProducts().map((product) => [product.id, product.handle]));
  const request = (path: string) => new NextRequest(`${SITE_URL}${path}`);
  const lists: Record<string, string[]> = {
    "product feed": (await generateProductFeed()).map((item) => item.id),
    "ACP catalog": ((await (await acpCatalog(request("/api/acp/catalog"))).json()) as { catalog: { products: Array<{ handle: string }> } }).catalog.products.map((p) => p.handle),
    "MPP catalog": ((await (await mppCatalog(request("/api/mpp/catalog"))).json()) as { products: Array<{ handle: string }> }).products.map((p) => p.handle),
    "MPP products": ((await (await mppProducts(request("/api/mpp/products"))).json()) as { products: Array<{ id: string }> }).products.map((p) => handleOf.get(p.id) ?? p.id),
    "in-browser search": ((await (await storefront()).json()) as { products: Array<{ handle: string }> }).products.map((p) => p.handle),
    "/api/catalog": ((await (await oldCatalog(request("/api/catalog"))).json()) as { products: Array<{ handle: string }> }).products.map((p) => p.handle),
  };
  const llms = buildLlmsTxt();
  for (const { handle } of MOVED_TO_FAIR_BLANKS) {
    for (const [name, handles] of Object.entries(lists)) assert.ok(handles.includes(handle), `the ${name} leaves out ${handle}`);
    assert.ok(llms.includes(`(${productMarkdownUrl(handle)})`), `llms.txt leaves out ${handle}`);
  }
});

test("the product feed, the ACP and MPP catalogs and the in-browser agent's search list fair-made products only", async () => {
  const fairHandles = all.filter((product) => isFairMade(product)).map((product) => product.handle).sort();
  const notFairHandles = all.filter((product) => !isFairMade(product) && !SHOP_ONLY.includes(product.handle)).map((product) => product.handle).sort();
  assert.deepEqual(notFairHandles, [...OFF_THE_LISTS].sort(), "the products off the lists are those this test names");

  const handleOf = new Map(getAgentProducts().map((product) => [product.id, product.handle]));
  const request = (path: string) => new NextRequest(`${SITE_URL}${path}`);
  const lists: Record<string, string[]> = {
    "product feed": (await generateProductFeed()).map((item) => item.id),
    "ACP catalog": ((await (await acpCatalog(request("/api/acp/catalog"))).json()) as { catalog: { products: Array<{ handle: string }> } }).catalog.products.map((p) => p.handle),
    "MPP catalog": ((await (await mppCatalog(request("/api/mpp/catalog"))).json()) as { products: Array<{ handle: string }> }).products.map((p) => p.handle),
    "MPP products": ((await (await mppProducts(request("/api/mpp/products"))).json()) as { products: Array<{ id: string }> }).products.map((p) => handleOf.get(p.id) ?? p.id),
    "in-browser search": ((await (await storefront()).json()) as { products: Array<{ handle: string }> }).products.map((p) => p.handle),
  };
  for (const [name, handles] of Object.entries(lists)) {
    for (const handle of OFF_THE_LISTS) assert.ok(!handles.includes(handle), `the ${name} lists ${handle}, whose maker we can't show is on a labour list`);
    for (const handle of SHOP_ONLY) assert.ok(!handles.includes(handle), `the ${name} lists ${handle}, which is sold in the shop's own cart only`);
    // Every fair-made product stays listed; the MPP lists also keep their agent-only items, which are no garment.
    for (const handle of fairHandles) assert.ok(handles.includes(handle), `the ${name} dropped ${handle}, which is fair-made`);
  }
  const shopIds = new Set(all.map((product) => product.id));
  const agentOnly = getAgentProducts().filter((product) => !shopIds.has(product.id));
  assert.ok(agentOnly.length > 0, "the MPP lists carry an agent-only item, so this checks something");
  assert.deepEqual(listedForAgents(agentOnly), agentOnly);
  for (const { handle } of agentOnly) {
    for (const name of ["MPP catalog", "MPP products"]) assert.ok(lists[name].includes(handle), `the ${name} dropped agent-only ${handle}`);
  }
});

test("an agent that already names one of those off the lists gets it, marked as such, and can still buy it", async () => {
  const { unlisted } = (await (await storefront()).json()) as { unlisted: Array<{ handle: string; listed: boolean; url: string }> };
  // The in-browser agent shops in the shopper's own cart, so it can still find a shop-only download by its handle.
  assert.deepEqual(unlisted.map((p) => p.handle).sort(), [...OFF_THE_LISTS, ...SHOP_ONLY].sort());
  for (const product of unlisted) {
    assert.equal(product.listed, false, product.handle);
    assert.equal(product.url, `/products/${product.handle}`);
  }

  // They stay on sale: a checkout quote for one, from an agent holding its variant, prices it.
  for (const handle of OFF_THE_LISTS) {
    const product = byHandle.get(handle)!;
    const variant = product.variants.edges.map((edge) => edge.node).find((node) => node.availableForSale)!;
    const option = (name: string) => variant.selectedOptions?.find((o) => o.name.toLowerCase() === name)?.value;
    const body = { cart: { items: [{ variantId: variant.id, quantity: 1, size: option("size") ?? "M", color: option("color") }] }, dry_run: true };
    const response = await acpCheckout(
      new NextRequest(`${SITE_URL}/api/acp/checkout`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
    );
    const answer = (await response.json()) as { error?: string };
    assert.equal(response.status, 200, `${handle}: ${answer.error ?? ""}`);
  }
});

test("the old product list (/api/catalog) lists fair-made products only, by category too", async () => {
  const fairHandles = all.filter((product) => isFairMade(product)).map((product) => product.handle).sort();
  const read = async (query: string) =>
    ((await (await oldCatalog(new NextRequest(`${SITE_URL}/api/catalog${query}`))).json()) as { products: Array<{ handle: string }>; count: number });

  const everything = await read("");
  assert.deepEqual(everything.products.map((p) => p.handle).sort(), fairHandles);
  assert.equal(everything.count, fairHandles.length);
  for (const query of ["?category=t-shirts", "?category=hoodies", "?category=hats"]) {
    const { products, count } = await read(query);
    assert.ok(products.length > 0, `${query} lists something, so this checks something`);
    assert.equal(count, products.length, query);
    for (const { handle } of products) assert.ok(fairHandles.includes(handle), `/api/catalog${query} lists ${handle}, whose maker we can't show is on a labour list`);
  }
});

test("an agent-only garment must pass the maker check; only an agent-only item that is no garment skips it", () => {
  const agentOnly = <P extends { tags: string[] }>(product: P): P => ({ ...product, tags: [...product.tags, AGENT_ONLY_TAG] });

  // Each of them, marked agent-only, still stays off the agent lists.
  for (const handle of OFF_THE_LISTS) {
    const product = agentOnly(byHandle.get(handle)!);
    assert.deepEqual(listedForAgents([product]), [], `agent-only ${handle} slipped past the maker check`);
  }
  // An agent-only tee on a listed blank is listed, as it would be without the tag.
  const listedTee = agentOnly(byHandle.get("a-ok-long-running-tee")!);
  assert.deepEqual(listedForAgents([listedTee]), [listedTee]);

  // The machine-payable sticker, the agent-only item on sale today, is no garment and keeps its place.
  const sticker = getAgentProducts().find((product) => product.handle === "a-ok-machine-payable-sticker");
  assert.ok(sticker, "the sticker is on sale to agents");
  assert.deepEqual(listedForAgents([sticker]), [sticker]);
});

test("an agent-only item skips the maker check only as a download that no garment record names", () => {
  const sticker = getAgentProducts().find((product) => product.handle === "a-ok-machine-payable-sticker");
  assert.ok(sticker, "the sticker is on sale to agents");
  assert.ok(sticker.tags.includes("digital"), "the sticker is a download");
  assert.deepEqual(listedForAgents([sticker]), [sticker], "the fifty-cent download keeps its place on the agent lists");

  // A physical agent-only item that no garment record names (say a future beanie): no maker on record, so off the lists.
  const physical = { ...sticker, tags: sticker.tags.filter((tag) => tag.toLowerCase() !== "digital") };
  const beanie = { ...physical, handle: "a-ok-agent-beanie", productType: "Beanies", description: "A knit beanie." };
  for (const product of [physical, beanie]) {
    assert.equal(garmentFor(product), null, `${product.handle}: no garment record names it, so this checks the no-record case`);
    assert.deepEqual(listedForAgents([product]), [], `agent-only ${product.handle} has no maker on record yet reached the agent lists`);
  }

  // Marked digital, but a garment record names a maker on no labour list: the record wins.
  const named = { ...sticker, handle: "a-ok-agent-sweatshirt-art", description: "Printed on a Cotton Heritage M2480 sweatshirt." };
  assert.equal(garmentFor(named), "m2480");
  assert.deepEqual(listedForAgents([named]), [], "an agent-only item a garment record names skipped the maker check");
});
