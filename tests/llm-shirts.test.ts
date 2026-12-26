import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type Stripe from "stripe";
import sitemap from "@/app/sitemap";
import { getAllProducts } from "@/app/lib/catalog";
import { buildCheckoutLabels } from "@/app/lib/checkout-labels";
import { christmasOrderByLine, NO_DELIVERY_TIME } from "@/app/lib/christmas-delivery";
import { GIFT_GUIDE_GROUPS, giftGuideShippingNote } from "@/app/lib/gift-guide";
import { itemListJsonLd, jsonLdText } from "@/app/lib/item-list";
import {
  LLM_SHIRTS_DESCRIPTION,
  LLM_SHIRTS_GROUPS,
  LLM_SHIRTS_PATH,
  LLM_SHIRTS_SOURCE_TAG,
  LLM_SHIRTS_TITLE,
  llmShirtsSections,
} from "@/app/lib/llm-shirts";
import { ownerAlertEmail, toOrder } from "@/app/lib/paid-orders";
import { LLM_SHIRTS_SHARE_IMAGE, SHARE_CARD_SIZE, shareMetadata } from "@/app/lib/share";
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

// LLM shirts (/llm-shirts): products on sale with a delivery time on record, read from the catalog,
// each with one plain line; the shop's own delivery and shipping wording; its own search text, card
// and list for search engines; and a visit tag on its links that reaches the owner's order email.

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

const picks = LLM_SHIRTS_GROUPS.flatMap((group) => group.picks);
const onSale = new Map(getAllProducts().map((product) => [product.handle, product]));

test("every pick is on sale today, with a delivery time on record, and none appears twice", () => {
  for (const { handle } of picks) {
    assert.ok(onSale.has(handle), `${handle} is not on sale: replace it in app/lib/llm-shirts.ts`);
    assert.ok(!NO_DELIVERY_TIME.has(handle), `${handle} has no delivery time on record`);
  }
  const handles = picks.map((pick) => pick.handle);
  assert.equal(new Set(handles).size, handles.length, "a product appears twice");
  for (const group of LLM_SHIRTS_GROUPS) assert.ok(group.picks.length >= 2, `${group.id} has too few picks`);
  assert.equal(new Set(LLM_SHIRTS_GROUPS.map((group) => group.id)).size, LLM_SHIRTS_GROUPS.length);
});

test("the page shows every pick from the catalog, at the catalog's price, with no price of its own", () => {
  const sections = llmShirtsSections();
  assert.equal(sections.length, LLM_SHIRTS_GROUPS.length);
  sections.forEach((section, i) => {
    assert.deepEqual(
      section.items.map((item) => item.product.handle),
      LLM_SHIRTS_GROUPS[i].picks.map((pick) => pick.handle)
    );
    for (const item of section.items) assert.deepEqual(item.product, onSale.get(item.product.handle));
  });
  assert.doesNotMatch(read("app/lib/llm-shirts.ts"), /\$\d/);
  assert.doesNotMatch(read("app/llm-shirts/page.tsx"), /\$\d/);
});

test("a product taken off sale drops out, and an empty group with it", () => {
  const [first] = LLM_SHIRTS_GROUPS;
  const without = getAllProducts().filter((product) => !first.picks.some((pick) => pick.handle === product.handle));
  assert.ok(!llmShirtsSections(without).some((section) => section.id === first.id));
  const oneLess = getAllProducts().filter((product) => product.handle !== first.picks[0].handle);
  assert.equal(llmShirtsSections(oneLess).find((section) => section.id === first.id)!.items.length, first.picks.length - 1);
});

test("the search description's claims hold: tees and a hoodie, all about language models", () => {
  const types = llmShirtsSections().flatMap((section) => section.items.map((item) => item.product.productType));
  assert.ok(types.filter((type) => type === "T-Shirts").length >= 10);
  assert.ok(types.includes("Hoodies"), "the description says a hoodie");
  assert.match(LLM_SHIRTS_DESCRIPTION, /a hoodie/);
});

test("a product in the gift guide too is explained in the guide's words", () => {
  const guide = new Map(GIFT_GUIDE_GROUPS.flatMap((group) => group.picks).map((pick) => [pick.handle, pick.joke]));
  for (const pick of picks) {
    if (guide.has(pick.handle)) assert.equal(pick.joke, guide.get(pick.handle), pick.handle);
    assert.ok(pick.joke.length > 20 && pick.joke.length < 200, pick.handle);
  }
});

test("each product's shipping note is the product page's own", () => {
  for (const section of llmShirtsSections()) {
    for (const { product, shippingNote } of section.items) assert.equal(shippingNote, giftGuideShippingNote(product));
  }
  const notes = new Map(llmShirtsSections().flatMap((s) => s.items.map((item) => [item.product.handle, item.shippingNote])));
  assert.equal(notes.get("a-ok-drift-hoodie"), "Yellow ships to the US only.");
  assert.equal(notes.get("a-ok-long-context-tee"), null);
});

test("delivery wording is the shop's own: its delivery sentence and Christmas line, nothing by hand", () => {
  const page = read("app/llm-shirts/page.tsx");
  assert.match(page, /<li>\{deliveryTime\(\)\}<\/li>/);
  assert.match(page, /<ChristmasOrderBy placement="llm_shirts"/);
  assert.match(page, /<ChristmasLateNote lines=\{lines\} \/>/);
  assert.doesNotMatch(page, /business days|weeks|arrives? by|in time for|guarantee/i);
  assert.doesNotMatch(read("app/lib/llm-shirts.ts"), /business days|weeks|arrives? by|in time for|guarantee/i);
  const lines = llmShirtsSections().flatMap((section) => section.items.map((item) => ({ handle: item.product.handle })));
  assert.equal(christmasOrderByLine(lines, new Date("2026-12-09T15:00:00Z")), "Ordered now, this may not arrive by Christmas.");
});

test("the copy stays dry: no exclamation marks, hype, urgency, or company and model names", () => {
  const copy = [
    LLM_SHIRTS_TITLE,
    LLM_SHIRTS_DESCRIPTION,
    ...LLM_SHIRTS_GROUPS.flatMap((group) => [group.title, group.intro, ...group.picks.map((pick) => pick.joke)]),
  ];
  const pageText = read("app/llm-shirts/page.tsx")
    .split(/<[^>]*>/)
    .filter((part) => /[A-Za-z]{3}/.test(part) && !/[{};=]/.test(part));
  for (const text of [...copy, ...pageText]) {
    assert.doesNotMatch(text, /!/, text);
    assert.doesNotMatch(text, /\b(best|ultimate|funny|hilarious|must-have|perfect|hurry|limited time|order now|selling fast)\b/i, text);
    assert.doesNotMatch(text, /\b(OpenAI|ChatGPT|GPT|Claude|Anthropic|Gemini|Google|Llama|Meta|Mistral|Copilot)\b/, text);
  }
  // Search words appear where people read them, not stuffed: "LLM" once in the title.
  assert.equal(LLM_SHIRTS_TITLE.match(/LLM/g)?.length, 1);
});

test("its own search title, description, address and share card", () => {
  assert.ok(LLM_SHIRTS_TITLE.length <= 60, `title is ${LLM_SHIRTS_TITLE.length} characters`);
  assert.ok(LLM_SHIRTS_DESCRIPTION.length <= 160, `description is ${LLM_SHIRTS_DESCRIPTION.length} characters`);
  // Search results say up front that nothing waits in a warehouse.
  assert.match(LLM_SHIRTS_DESCRIPTION, /Printed when you order\.$/);
  const metadata = shareMetadata({
    path: LLM_SHIRTS_PATH,
    title: LLM_SHIRTS_TITLE,
    description: LLM_SHIRTS_DESCRIPTION,
    image: LLM_SHIRTS_SHARE_IMAGE,
  });
  assert.equal((metadata.alternates as { canonical: string }).canonical, `${SITE_URL}/llm-shirts`);
  const og = metadata.openGraph as { url: string; images: Array<{ url: string }> };
  assert.equal(og.url, `${SITE_URL}/llm-shirts`);
  assert.equal(og.images[0].url, `${SITE_URL}${LLM_SHIRTS_SHARE_IMAGE.url}`);
  assert.match(
    read("app/llm-shirts/page.tsx"),
    /path: LLM_SHIRTS_PATH,\s+title: LLM_SHIRTS_TITLE,\s+description: LLM_SHIRTS_DESCRIPTION,\s+image: LLM_SHIRTS_SHARE_IMAGE,/
  );

  const file = path.join(root, "public", LLM_SHIRTS_SHARE_IMAGE.url);
  assert.ok(existsSync(file), "run `npm run share-cards -- llm-shirts`");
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
  const listed = llmShirtsSections().flatMap((section) => section.items.map((item) => item.product));
  const list = itemListJsonLd("LLM joke t-shirts", LLM_SHIRTS_PATH, listed);
  assert.equal(list["@type"], "ItemList");
  assert.equal(list.url, `${SITE_URL}/llm-shirts`);
  assert.equal(list.numberOfItems, picks.length);
  assert.deepEqual(
    list.itemListElement.map((item) => item.url),
    picks.map((pick) => `${SITE_URL}/products/${pick.handle}`)
  );
  assert.deepEqual(list.itemListElement.map((item) => item.position), picks.map((_, i) => i + 1));
  assert.doesNotMatch(jsonLdText({ name: "</script>" }), /<\//);
  assert.match(read("app/llm-shirts/page.tsx"), /itemListJsonLd\("LLM joke t-shirts", LLM_SHIRTS_PATH, listed\)/);
});

test("the sitemap, the footer and the shop page link it", () => {
  assert.ok(sitemap().some((entry) => entry.url === `${SITE_URL}/llm-shirts`));
  assert.match(read("app/components/layout/Footer.tsx"), /href="\/llm-shirts"/);
  assert.match(read("app/products/ProductBrowser.tsx"), /href="\/llm-shirts"/);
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
  assert.equal(LLM_SHIRTS_SOURCE_TAG, "llm-shirts");
  assert.equal(parseSourceTag(LLM_SHIRTS_SOURCE_TAG), LLM_SHIRTS_SOURCE_TAG);
  assert.ok(IN_SHOP_SOURCE_TAGS.has(LLM_SHIRTS_SOURCE_TAG));
  assert.equal(isInShopSourceTag(LLM_SHIRTS_SOURCE_TAG), true);
  const link = withSourceTag("/products/a-ok-drift-tee?color=Red", LLM_SHIRTS_SOURCE_TAG);
  assert.equal(link, "/products/a-ok-drift-tee?color=Red&src=llm-shirts");
  assert.equal(sourceTagFromSearch(link.slice(link.indexOf("?"))), "llm-shirts");
  const page = read("app/llm-shirts/page.tsx");
  assert.match(page, /<LlmShirtsTracker sourceTag=\{LLM_SHIRTS_SOURCE_TAG\}>/);
  assert.match(page, /<ProductGroups sections=\{sections\} sourceTag=\{LLM_SHIRTS_SOURCE_TAG\} /);
});

test("the page's tag never takes a post's or ad's credit, on a click or a reload", () => {
  const link = withSourceTag("/products/a-ok-drift-tee", LLM_SHIRTS_SOURCE_TAG);
  const search = link.slice(link.indexOf("?"));

  const fromPost = memoryStorage({ [SOURCE_TAG_STORAGE_KEY]: "x01" });
  rememberSourceTagIfNone(LLM_SHIRTS_SOURCE_TAG, fromPost); // the click
  rememberSourceTag(search, fromPost); // the reload
  assert.equal(getSourceTag(fromPost), "x01");

  const fresh = memoryStorage();
  rememberSourceTagIfNone(LLM_SHIRTS_SOURCE_TAG, fresh);
  rememberSourceTag(search, fresh);
  assert.equal(getSourceTag(fresh), "llm-shirts");

  const landed = memoryStorage();
  rememberSourceTag(search, landed); // a new tab that starts empty
  assert.equal(getSourceTag(landed), "llm-shirts");
  rememberSourceTag("?src=x02", landed); // a later post's link still wins
  assert.equal(getSourceTag(landed), "x02");
});

test("an order from the page says so in the owner's email", () => {
  const labels = buildCheckoutLabels({ channel: "site", country: "US", sourceTag: parseSourceTag(LLM_SHIRTS_SOURCE_TAG) });
  assert.equal(labels.source_tag, "llm-shirts");
  const session = {
    id: "cs_test_llm_shirts",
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
  assert.match(email.text, /^Came from: llm-shirts$/m);
});
