import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type Stripe from "stripe";
import sitemap from "@/app/sitemap";
import { toCardProduct } from "@/app/lib/card-product";
import { cartLineFor, lineInputs, quickAddOptions } from "@/app/lib/cart-line";
import { getAllProducts } from "@/app/lib/catalog";
import { buildCheckoutLabels } from "@/app/lib/checkout-labels";
import { christmasOrderByLine, NO_DELIVERY_TIME } from "@/app/lib/christmas-delivery";
import { GIFT_GUIDE_GROUPS, giftGuideSections, giftGuideShippingNote } from "@/app/lib/gift-guide";
import { itemListJsonLd, jsonLdText } from "@/app/lib/item-list";
import {
  AGENT_SHIRTS_COLORS,
  AGENT_SHIRTS_DESCRIPTION,
  AGENT_SHIRTS_GROUPS,
  AGENT_SHIRTS_PATH,
  AGENT_SHIRTS_SOURCE_TAG,
  AGENT_SHIRTS_TITLE,
  agentShirtsSections,
} from "@/app/lib/agent-shirts";
import { ownerAlertEmail, toOrder } from "@/app/lib/paid-orders";
import { AGENT_SHIRTS_SHARE_IMAGE, SHARE_CARD_SIZE, shareMetadata } from "@/app/lib/share";
import { SITE_URL } from "@/app/lib/site";
import {
  IN_SHOP_SOURCE_TAGS,
  SOURCE_TAG_STORAGE_KEY,
  getSourceTag,
  isInShopSourceTag,
  parseSourceTag,
  rememberSourceTag,
  rememberSourceTagIfNone,
  sourceTagFromSearch,
  withSourceTag,
} from "@/app/lib/source-tag";

// AI agent shirts (/ai-agent-shirts): products on sale with a delivery time on record, read from the catalog,
// each with one plain line; the shop's own delivery and shipping wording; its own search text, card
// and list for search engines; and a visit tag on its links that reaches the owner's order email.

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

const picks = AGENT_SHIRTS_GROUPS.flatMap((group) => group.picks);
const onSale = new Map(getAllProducts().map((product) => [product.handle, product]));

test("every pick is on sale today, with a delivery time on record, and none appears twice", () => {
  for (const { handle } of picks) {
    assert.ok(onSale.has(handle), `${handle} is not on sale: replace it in app/lib/agent-shirts.ts`);
    assert.ok(!NO_DELIVERY_TIME.has(handle), `${handle} has no delivery time on record`);
  }
  const handles = picks.map((pick) => pick.handle);
  assert.equal(new Set(handles).size, handles.length, "a product appears twice");
  for (const group of AGENT_SHIRTS_GROUPS) assert.ok(group.picks.length >= 2, `${group.id} has too few picks`);
  assert.equal(new Set(AGENT_SHIRTS_GROUPS.map((group) => group.id)).size, AGENT_SHIRTS_GROUPS.length);
});

test("the page shows every pick from the catalog, at the catalog's price, with no price of its own", () => {
  const sections = agentShirtsSections();
  assert.equal(sections.length, AGENT_SHIRTS_GROUPS.length);
  sections.forEach((section, i) => {
    assert.deepEqual(
      section.items.map((item) => item.product.handle),
      AGENT_SHIRTS_GROUPS[i].picks.map((pick) => pick.handle)
    );
    // The catalog's own record, but for the order of its photos (AGENT_SHIRTS_COLORS).
    for (const { product } of section.items) {
      const own = onSale.get(product.handle)!;
      assert.deepEqual({ ...product, images: null }, { ...own, images: null });
      assert.deepEqual(new Set(product.images.edges), new Set(own.images.edges), product.handle);
      assert.equal(product.images.edges.length, own.images.edges.length, product.handle);
    }
  });
  assert.doesNotMatch(read("app/lib/agent-shirts.ts"), /\$\d/);
  assert.doesNotMatch(read("app/ai-agent-shirts/page.tsx"), /\$\d/);
});

test("a card's picture, links and Add agree on its color, and no three cards in a row share one", () => {
  const cards = agentShirtsSections().flatMap((section) => section.items.map((item) => toCardProduct(item.product)));
  const shown = cards.map((card) => {
    const { startColor, sizesIn } = quickAddOptions(card)!;
    // The first photo is the one the card draws, and its color is the one the links open (ProductCard).
    const photo = card.images.edges.find(({ node }) => node.color === startColor)!.node;
    assert.equal(photo, card.images.edges[0].node, card.handle);
    const picked = AGENT_SHIRTS_COLORS[card.handle];
    if (picked) assert.equal(startColor, picked, `${card.handle} is not on sale in ${picked}: see AGENT_SHIRTS_COLORS`);
    // Add puts that color in the cart, in every size it offers, on the line the product page makes.
    for (const size of sizesIn(startColor)) {
      const { line, variant } = cartLineFor({ product: card, ...lineInputs(card), color: startColor, size });
      assert.deepEqual(
        variant?.selectedOptions?.map((option) => option.value).sort(),
        [size, startColor].sort(),
        card.handle
      );
      assert.equal(line.image, photo.url);
      const own = onSale.get(card.handle)!;
      assert.deepEqual(line, cartLineFor({ product: own, ...lineInputs(own), color: startColor, size }).line);
    }
    return startColor;
  });
  shown.forEach((color, i) => assert.ok(!(color === shown[i + 1] && color === shown[i + 2]), `three ${color} from place ${i + 1}`));
  for (const handle of Object.keys(AGENT_SHIRTS_COLORS)) assert.ok(picks.some((pick) => pick.handle === handle), handle);
});

test("the tee whose line says its bar is full is not shown in red, where the red bar looks empty", () => {
  const tee = agentShirtsSections().flatMap((section) => section.items).find((item) => item.product.handle === "a-ok-long-running-tee")!;
  assert.match(tee.joke, /bar still full/);
  assert.notEqual(quickAddOptions(toCardProduct(tee.product))!.startColor, "Red");
  // The gift guide, the tee's own page and its share card start on the catalog's first photo.
  assert.notEqual(quickAddOptions(toCardProduct(onSale.get("a-ok-long-running-tee")!))!.startColor, "Red");
});

test("the page's colors stay on this page: the gift guide shows the same tee in the catalog's first color", () => {
  const guide = giftGuideSections().flatMap((section) => section.items.map((item) => item.product));
  const both = guide.filter((product) => AGENT_SHIRTS_COLORS[product.handle]);
  assert.ok(both.length > 0);
  agentShirtsSections();
  for (const product of both) assert.deepEqual(product, onSale.get(product.handle));
});

test("a product taken off sale drops out, and an empty group with it", () => {
  const [first] = AGENT_SHIRTS_GROUPS;
  const without = getAllProducts().filter((product) => !first.picks.some((pick) => pick.handle === product.handle));
  assert.ok(!agentShirtsSections(without).some((section) => section.id === first.id));
  const oneLess = getAllProducts().filter((product) => product.handle !== first.picks[0].handle);
  assert.equal(agentShirtsSections(oneLess).find((section) => section.id === first.id)!.items.length, first.picks.length - 1);
});

test("the search description's claims hold: tees and hoodies about agents, for people who build them", () => {
  const items = agentShirtsSections().flatMap((section) => section.items.map((item) => item.product));
  assert.ok(items.filter((p) => p.productType === "T-Shirts").length >= 6, "the description says tees");
  assert.ok(items.filter((p) => p.productType === "Hoodies").length >= 2, "the description says hoodies");
  assert.match(AGENT_SHIRTS_DESCRIPTION, /^T-shirts and hoodies about AI agents/);
  // Each thing the description names is on the page: long runs, auto-compact, sandboxes, orchestrators, the AGI group.
  const handles = items.map((p) => p.handle);
  for (const handle of ["a-ok-long-running-tee", "a-ok-auto-compact-tee", "a-ok-virtual-machine-tee", "a-ok-off-by-one-tee"]) {
    assert.ok(handles.includes(handle), handle);
  }
  assert.ok(agentShirtsSections().some((section) => section.id === "feel-the-agi"));
  // Every product in the gift guide's group for agent builders is here.
  const builders = GIFT_GUIDE_GROUPS.find((group) => group.id === "builds-agents")!;
  for (const pick of builders.picks) assert.ok(handles.includes(pick.handle), pick.handle);
});

test("no all-over print is featured: their maker is on no labour list, and they are off sale", () => {
  // The owner's no-sweatshop rule (app/lib/fair-made.ts). The Caps Lock tee, the Multithreaded tee and
  // hoodie and the Paperclip Maximizer hoodie were here until 10 December 2026, when every all-over print
  // was archived (taken off sale) too.
  const handles = agentShirtsSections().flatMap((section) => section.items.map((item) => item.product.handle));
  for (const handle of ["a-ok-caps-lock-tee", "a-ok-multithreaded-tee", "a-ok-multithreaded-hoodie", "a-ok-paperclip-maximizer-hoodie"]) {
    assert.ok(!onSale.has(handle), `${handle} is off sale`);
    assert.ok(!handles.includes(handle), handle);
  }
});

test("a product in the gift guide too is explained in the guide's words", () => {
  const guide = new Map(GIFT_GUIDE_GROUPS.flatMap((group) => group.picks).map((pick) => [pick.handle, pick.joke]));
  for (const pick of picks) {
    if (guide.has(pick.handle)) assert.equal(pick.joke, guide.get(pick.handle), pick.handle);
    assert.ok(pick.joke.length > 20 && pick.joke.length < 200, pick.handle);
  }
});

test("each product's shipping note is the product page's own", () => {
  for (const section of agentShirtsSections()) {
    for (const { product, shippingNote } of section.items) assert.equal(shippingNote, giftGuideShippingNote(product));
  }
  const notes = new Map(agentShirtsSections().flatMap((s) => s.items.map((item) => [item.product.handle, item.shippingNote])));
  // A tee and a hoodie that reach Canada in every color carry no note.
  assert.equal(notes.get("a-ok-long-running-tee"), null);
  assert.equal(notes.get("a-ok-escape-key-hoodie"), null);
});

test("delivery wording is the shop's own: its delivery sentence and Christmas line, nothing by hand", () => {
  const page = read("app/ai-agent-shirts/page.tsx");
  assert.match(page, /<li>\{deliveryTime\(\)\}<\/li>/);
  assert.match(page, /<ChristmasOrderBy placement="agent_shirts"/);
  assert.match(page, /<ChristmasLateNote lines=\{lines\} \/>/);
  assert.doesNotMatch(page, /business days|weeks|arrives? by|in time for|guarantee/i);
  assert.doesNotMatch(read("app/lib/agent-shirts.ts"), /business days|weeks|arrives? by|in time for|guarantee/i);
  const lines = agentShirtsSections().flatMap((section) => section.items.map((item) => ({ handle: item.product.handle })));
  assert.equal(christmasOrderByLine(lines, new Date("2026-12-09T15:00:00Z")), "Ordered now, this may not arrive by Christmas.");
});

test("the copy stays dry: no exclamation marks, hype, urgency, or company and model names", () => {
  const copy = [
    AGENT_SHIRTS_TITLE,
    AGENT_SHIRTS_DESCRIPTION,
    ...AGENT_SHIRTS_GROUPS.flatMap((group) => [group.title, group.intro, ...group.picks.map((pick) => pick.joke)]),
  ];
  const pageText = read("app/ai-agent-shirts/page.tsx")
    .split(/<[^>]*>/)
    .filter((part) => /[A-Za-z]{3}/.test(part) && !/[{};=]/.test(part));
  for (const text of [...copy, ...pageText]) {
    assert.doesNotMatch(text, /!/, text);
    assert.doesNotMatch(text, /\b(best|ultimate|funny|hilarious|must-have|perfect|hurry|limited time|order now|selling fast)\b/i, text);
    assert.doesNotMatch(text, /\b(OpenAI|ChatGPT|GPT|Claude|Anthropic|Gemini|Google|Llama|Meta|Mistral|Copilot)\b/, text);
  }
  // Search words appear where people read them, not stuffed: "AI Agent Shirts" once in the title.
  assert.equal(AGENT_SHIRTS_TITLE.match(/AI Agent T-Shirts/g)?.length, 1);
  assert.ok(AGENT_SHIRTS_TITLE.startsWith("AI Agent T-Shirts"));
});

test("its own search title, description, address and share card", () => {
  assert.ok(AGENT_SHIRTS_TITLE.length <= 60, `title is ${AGENT_SHIRTS_TITLE.length} characters`);
  assert.ok(AGENT_SHIRTS_DESCRIPTION.length <= 160, `description is ${AGENT_SHIRTS_DESCRIPTION.length} characters`);
  const metadata = shareMetadata({
    path: AGENT_SHIRTS_PATH,
    title: AGENT_SHIRTS_TITLE,
    description: AGENT_SHIRTS_DESCRIPTION,
    image: AGENT_SHIRTS_SHARE_IMAGE,
  });
  assert.equal((metadata.alternates as { canonical: string }).canonical, `${SITE_URL}/ai-agent-shirts`);
  const og = metadata.openGraph as { url: string; images: Array<{ url: string }> };
  assert.equal(og.url, `${SITE_URL}/ai-agent-shirts`);
  assert.equal(og.images[0].url, `${SITE_URL}${AGENT_SHIRTS_SHARE_IMAGE.url}`);
  assert.match(
    read("app/ai-agent-shirts/page.tsx"),
    /path: AGENT_SHIRTS_PATH,\s+title: AGENT_SHIRTS_TITLE,\s+description: AGENT_SHIRTS_DESCRIPTION,\s+image: AGENT_SHIRTS_SHARE_IMAGE,/
  );

  const file = path.join(root, "public", AGENT_SHIRTS_SHARE_IMAGE.url.split("?")[0]);
  assert.ok(existsSync(file), "run `npm run share-cards -- agent-shirts`");
  const jpeg = readFileSync(file);
  assert.ok(jpeg.length < 1024 * 1024);
  for (let i = 2; i < jpeg.length; ) {
    const marker = jpeg[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      assert.deepEqual({ height: jpeg.readUInt16BE(i + 5), width: jpeg.readUInt16BE(i + 7) }, SHARE_CARD_SIZE);
      break;
    }
    i += 2 + jpeg.readUInt16BE(i + 2);
  }
});

test("a list for search engines names every product on the page, in order", () => {
  const listed = agentShirtsSections().flatMap((section) => section.items.map((item) => item.product));
  const list = itemListJsonLd("AI agent t-shirts", AGENT_SHIRTS_PATH, listed);
  assert.equal(list["@type"], "ItemList");
  assert.equal(list.url, `${SITE_URL}/ai-agent-shirts`);
  assert.equal(list.numberOfItems, picks.length);
  assert.deepEqual(
    list.itemListElement.map((item) => item.url),
    picks.map((pick) => `${SITE_URL}/products/${pick.handle}`)
  );
  assert.deepEqual(list.itemListElement.map((item) => item.position), picks.map((_, i) => i + 1));
  assert.doesNotMatch(jsonLdText({ name: "</script>" }), /<\//);
  assert.match(read("app/ai-agent-shirts/page.tsx"), /itemListJsonLd\("AI agent t-shirts", AGENT_SHIRTS_PATH, listed\)/);
});

test("the sitemap and the footer link it, beside LLM shirts", () => {
  assert.equal(AGENT_SHIRTS_PATH, "/ai-agent-shirts");
  assert.ok(sitemap().some((entry) => entry.url === `${SITE_URL}/ai-agent-shirts`));
  const footer = read("app/components/layout/Footer.tsx");
  assert.match(footer, /href="\/ai-agent-shirts"/);
  assert.ok(footer.indexOf('href="/ai-agent-shirts"') > footer.indexOf('href="/llm-shirts"'));
  assert.ok(existsSync(path.join(root, "app/ai-agent-shirts/page.tsx")), "the page lives at the address");
});

/** Stands in for the tab's session storage. */
function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
}

test("product links from the page carry its visit tag, one of the shop's own", () => {
  assert.equal(AGENT_SHIRTS_SOURCE_TAG, "agent-shirts");
  assert.equal(parseSourceTag(AGENT_SHIRTS_SOURCE_TAG), AGENT_SHIRTS_SOURCE_TAG);
  assert.ok(IN_SHOP_SOURCE_TAGS.has(AGENT_SHIRTS_SOURCE_TAG));
  assert.equal(isInShopSourceTag(AGENT_SHIRTS_SOURCE_TAG), true);
  const link = withSourceTag("/products/a-ok-long-running-tee?color=Red", AGENT_SHIRTS_SOURCE_TAG);
  assert.equal(link, "/products/a-ok-long-running-tee?color=Red&src=agent-shirts");
  assert.equal(sourceTagFromSearch(link.slice(link.indexOf("?"))), "agent-shirts");
  const page = read("app/ai-agent-shirts/page.tsx");
  assert.match(page, /<AgentShirtsTracker sourceTag=\{AGENT_SHIRTS_SOURCE_TAG\}>/);
  assert.match(page, /<ProductGroups sections=\{sections\} sourceTag=\{AGENT_SHIRTS_SOURCE_TAG\} /);
});

test("the page's tag never takes a post's or ad's credit, on a click or a reload", () => {
  const link = withSourceTag("/products/a-ok-long-running-tee", AGENT_SHIRTS_SOURCE_TAG);
  const search = link.slice(link.indexOf("?"));

  const fromPost = memoryStorage({ [SOURCE_TAG_STORAGE_KEY]: "x01" });
  rememberSourceTagIfNone(AGENT_SHIRTS_SOURCE_TAG, fromPost); // the click
  rememberSourceTag(search, fromPost); // the reload
  assert.equal(getSourceTag(fromPost), "x01");

  const fresh = memoryStorage();
  rememberSourceTagIfNone(AGENT_SHIRTS_SOURCE_TAG, fresh);
  rememberSourceTag(search, fresh);
  assert.equal(getSourceTag(fresh), "agent-shirts");

  const landed = memoryStorage();
  rememberSourceTag(search, landed); // a new tab that starts empty
  assert.equal(getSourceTag(landed), "agent-shirts");
  rememberSourceTag("?src=x02", landed); // a later post's link still wins
  assert.equal(getSourceTag(landed), "x02");
});

test("an order from the page says so in the owner's email", () => {
  const labels = buildCheckoutLabels({ channel: "site", country: "US", sourceTag: parseSourceTag(AGENT_SHIRTS_SOURCE_TAG) });
  assert.equal(labels.source_tag, "agent-shirts");
  const session = {
    id: "cs_test_agent_shirts",
    created: 1765180800,
    livemode: false,
    payment_intent: "pi_test_1",
    metadata: { source: "a-ok-shop-catalog", ...labels },
    customer_details: { name: "Ada Buyer", email: "ada@example.com", phone: "" },
    collected_information: {
      shipping_details: { name: "Ada Buyer", address: { line1: "1 Main St", line2: null, city: "Portland", state: "OR", postal_code: "97201", country: "US" } },
    },
    amount_subtotal: 3000,
    amount_total: 3999,
    total_details: { amount_shipping: 999, amount_tax: 0 },
  } as unknown as Stripe.Checkout.Session;
  const email = ownerAlertEmail(toOrder(session, []), { status: "nothing-to-ship" }, new Date());
  assert.match(email.text, /^Came from: agent-shirts$/m);
});
