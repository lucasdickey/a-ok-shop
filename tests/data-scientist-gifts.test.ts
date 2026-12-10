import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type Stripe from "stripe";
import sitemap from "@/app/sitemap";
import { findCatalogVariant, getAllProducts } from "@/app/lib/catalog";
import { buildCheckoutLabels } from "@/app/lib/checkout-labels";
import { christmasOrderByLine, NO_DELIVERY_TIME } from "@/app/lib/christmas-delivery";
import {
  DATA_SCIENTISTS_DESCRIPTION,
  DATA_SCIENTISTS_GROUPS,
  DATA_SCIENTISTS_PATH,
  DATA_SCIENTISTS_SOURCE_TAG,
  DATA_SCIENTISTS_TITLE,
  dataScientistsSections,
} from "@/app/lib/data-scientist-gifts";
import { GIFT_GUIDE_GROUPS, giftGuideShippingNote } from "@/app/lib/gift-guide";
import { itemListJsonLd, jsonLdText } from "@/app/lib/item-list";
import { ownerAlertEmail, toOrder } from "@/app/lib/paid-orders";
import { MAKERS } from "@/app/lib/product-questions";
import { DATA_SCIENTISTS_SHARE_IMAGE, SHARE_CARD_SIZE, shareMetadata } from "@/app/lib/share";
import { SITE_URL } from "@/app/lib/site";
import { garmentOf } from "@/app/lib/size-charts";
import { sizesOnSale } from "@/app/lib/sizes";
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

// Gifts for data scientists (/gifts-for-data-scientists): products on sale with a delivery time on
// record, printed on a garment whose maker is on a labour group's list, each with one plain line of
// the page's own; the shop's own delivery and shipping wording; its own search text, card and list
// for search engines; and a visit tag on its links that reaches the owner's order email.

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

const picks = DATA_SCIENTISTS_GROUPS.flatMap((group) => group.picks);
const all = getAllProducts();
const onSale = new Map(all.map((product) => [product.handle, product]));

test("every pick is on sale today, with a delivery time on record, and none appears twice", () => {
  for (const { handle } of picks) {
    assert.ok(onSale.has(handle), `${handle} is not on sale: replace it in app/lib/data-scientist-gifts.ts`);
    assert.ok(!NO_DELIVERY_TIME.has(handle), `${handle} has no delivery time on record`);
  }
  const handles = picks.map((pick) => pick.handle);
  assert.equal(new Set(handles).size, handles.length, "a product appears twice");
  for (const group of DATA_SCIENTISTS_GROUPS) assert.ok(group.picks.length >= 2, `${group.id} has too few picks`);
  assert.equal(new Set(DATA_SCIENTISTS_GROUPS.map((group) => group.id)).size, DATA_SCIENTISTS_GROUPS.length);
  assert.ok(picks.length >= 6, "fewer than six honest picks: the page shouldn't exist");
});

test("every pick is printed on a garment whose maker is on a labour group's list", () => {
  // The owner's no-sweatshop rule: all-over prints and the Cotton Heritage sweatshirt have no maker
  // on record (MAKERS in app/lib/product-questions.ts), so none of them can be picked here.
  for (const { handle } of picks) {
    const product = onSale.get(handle)!;
    const garment = garmentOf(
      product,
      all,
      (p) => findCatalogVariant(p.variants.edges[0]?.node.id ?? "")?.product.printful?.placement
    );
    assert.ok(garment && MAKERS[garment], `${handle} is printed on ${garment ?? "an unknown garment"}, whose maker isn't on record`);
  }
});

test("every pick sells in sizes; the cards show only the sizes on sale", () => {
  for (const { handle } of picks) assert.ok(sizesOnSale(onSale.get(handle)!).length > 0, handle);
});

test("the page shows every pick from the catalog, at the catalog's price, with no price of its own", () => {
  const sections = dataScientistsSections();
  assert.equal(sections.length, DATA_SCIENTISTS_GROUPS.length);
  sections.forEach((section, i) => {
    assert.deepEqual(
      section.items.map((item) => item.product.handle),
      DATA_SCIENTISTS_GROUPS[i].picks.map((pick) => pick.handle)
    );
    for (const item of section.items) assert.deepEqual(item.product, onSale.get(item.product.handle));
  });
  assert.doesNotMatch(read("app/lib/data-scientist-gifts.ts"), /\$\d/);
  assert.doesNotMatch(read("app/gifts-for-data-scientists/page.tsx"), /\$\d/);
});

test("a product taken off sale drops out, and an empty group with it", () => {
  const [first] = DATA_SCIENTISTS_GROUPS;
  const without = all.filter((product) => !first.picks.some((pick) => pick.handle === product.handle));
  assert.ok(!dataScientistsSections(without).some((section) => section.id === first.id));
  const oneLess = all.filter((product) => product.handle !== first.picks[0].handle);
  assert.equal(dataScientistsSections(oneLess).find((section) => section.id === first.id)!.items.length, first.picks.length - 1);
});

test("the search description's claims hold: tees and a hoodie, about what it names", () => {
  const items = dataScientistsSections().flatMap((section) => section.items.map((item) => item.product));
  assert.ok(items.filter((p) => p.productType === "T-Shirts").length >= 6, "the description says tees");
  assert.equal(items.filter((p) => p.productType === "Hoodies").length, 1, "the description says a hoodie");
  assert.match(DATA_SCIENTISTS_DESCRIPTION, /tees and a hoodie/);
  assert.match(DATA_SCIENTISTS_TITLE, /Tees and a Hoodie/);
  // Each thing the description names is on the page: drift, missing values, loss curves, embeddings.
  const handles = items.map((p) => p.handle);
  for (const handle of ["a-ok-drift-tee", "a-ok-inpainting-tee", "a-ok-local-minimum-tee", "a-ok-similarity-search-tee"]) {
    assert.ok(handles.includes(handle), handle);
  }
});

test("its own picks and words, not a copy of the gift guide", () => {
  const guide = new Map(GIFT_GUIDE_GROUPS.flatMap((group) => group.picks).map((pick) => [pick.handle, pick.joke]));
  const shared = picks.filter((pick) => guide.has(pick.handle));
  assert.ok(shared.length * 2 < picks.length, `${shared.length} of ${picks.length} picks are the gift guide's too`);
  for (const pick of picks) {
    assert.notEqual(pick.joke, guide.get(pick.handle), `${pick.handle} uses the gift guide's line`);
    assert.ok(pick.joke.length > 20 && pick.joke.length < 200, pick.handle);
  }
  assert.notEqual(DATA_SCIENTISTS_DESCRIPTION, read("app/lib/gift-guide.ts").match(/GIFT_GUIDE_DESCRIPTION =\s+"([^"]+)"/)?.[1]);
});

test("each product's shipping note is the product page's own", () => {
  for (const section of dataScientistsSections()) {
    for (const { product, shippingNote } of section.items) assert.equal(shippingNote, giftGuideShippingNote(product));
  }
});

test("delivery wording is the shop's own: its delivery sentence and Christmas line, nothing by hand", () => {
  const page = read("app/gifts-for-data-scientists/page.tsx");
  assert.match(page, /<li>\{deliveryTime\(\)\}<\/li>/);
  assert.match(page, /<ChristmasOrderBy placement="data_scientists"/);
  assert.match(page, /<ChristmasLateNote lines=\{lines\} \/>/);
  assert.doesNotMatch(page, /business days|weeks|arrives? by|in time for|guarantee/i);
  assert.doesNotMatch(read("app/lib/data-scientist-gifts.ts"), /business days|weeks|arrives? by|in time for|guarantee/i);
  const lines = dataScientistsSections().flatMap((section) => section.items.map((item) => ({ handle: item.product.handle })));
  assert.equal(christmasOrderByLine(lines, new Date("2026-12-09T15:00:00Z")), "Ordered now, this may not arrive by Christmas.");
});

test("the copy stays dry: no exclamation marks, hype, urgency, or company and model names", () => {
  const copy = [
    DATA_SCIENTISTS_TITLE,
    DATA_SCIENTISTS_DESCRIPTION,
    DATA_SCIENTISTS_SHARE_IMAGE.alt,
    ...DATA_SCIENTISTS_GROUPS.flatMap((group) => [group.title, group.intro, ...group.picks.map((pick) => pick.joke)]),
  ];
  const pageText = read("app/gifts-for-data-scientists/page.tsx")
    .split(/<[^>]*>/)
    .filter((part) => /[A-Za-z]{3}/.test(part) && !/[{};=]/.test(part));
  for (const text of [...copy, ...pageText]) {
    assert.doesNotMatch(text, /!/, text);
    assert.doesNotMatch(text, /\b(best|ultimate|funny|hilarious|must-have|perfect|hurry|limited time|order now|selling fast|nerdy|geeky)\b/i, text);
    assert.doesNotMatch(text, /\b(OpenAI|ChatGPT|GPT|Claude|Anthropic|Gemini|Google|Llama|Meta|Mistral|Copilot)\b/, text);
  }
  // Search words appear where people read them, not stuffed: "Data Scientists" once in the title.
  assert.equal(DATA_SCIENTISTS_TITLE.match(/Data Scientists/g)?.length, 1);
  assert.ok(DATA_SCIENTISTS_TITLE.startsWith("Gifts for Data Scientists"));
});

test("its own search title, description, address and share card", () => {
  assert.ok(DATA_SCIENTISTS_TITLE.length <= 60, `title is ${DATA_SCIENTISTS_TITLE.length} characters`);
  assert.ok(DATA_SCIENTISTS_DESCRIPTION.length <= 160, `description is ${DATA_SCIENTISTS_DESCRIPTION.length} characters`);
  const metadata = shareMetadata({
    path: DATA_SCIENTISTS_PATH,
    title: DATA_SCIENTISTS_TITLE,
    description: DATA_SCIENTISTS_DESCRIPTION,
    image: DATA_SCIENTISTS_SHARE_IMAGE,
  });
  assert.equal((metadata.alternates as { canonical: string }).canonical, `${SITE_URL}/gifts-for-data-scientists`);
  const og = metadata.openGraph as { url: string; images: Array<{ url: string }> };
  assert.equal(og.url, `${SITE_URL}/gifts-for-data-scientists`);
  assert.equal(og.images[0].url, `${SITE_URL}${DATA_SCIENTISTS_SHARE_IMAGE.url}`);
  assert.match(
    read("app/gifts-for-data-scientists/page.tsx"),
    /path: DATA_SCIENTISTS_PATH,\s+title: DATA_SCIENTISTS_TITLE,\s+description: DATA_SCIENTISTS_DESCRIPTION,\s+image: DATA_SCIENTISTS_SHARE_IMAGE,/
  );

  const file = path.join(root, "public", DATA_SCIENTISTS_SHARE_IMAGE.url);
  assert.ok(existsSync(file), "run `npm run share-cards -- data-scientists`");
  const jpeg = readFileSync(file);
  assert.ok(jpeg.length < 1024 * 1024);
  let sized = false;
  for (let i = 2; i < jpeg.length; ) {
    const marker = jpeg[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      assert.deepEqual({ height: jpeg.readUInt16BE(i + 5), width: jpeg.readUInt16BE(i + 7) }, SHARE_CARD_SIZE);
      sized = true;
      break;
    }
    i += 2 + jpeg.readUInt16BE(i + 2);
  }
  assert.ok(sized, "the card's size wasn't found");
});

test("a list for search engines names every product on the page, in order", () => {
  const listed = dataScientistsSections().flatMap((section) => section.items.map((item) => item.product));
  const list = itemListJsonLd("Gifts for data scientists", DATA_SCIENTISTS_PATH, listed);
  assert.equal(list["@type"], "ItemList");
  assert.equal(list.url, `${SITE_URL}/gifts-for-data-scientists`);
  assert.equal(list.numberOfItems, picks.length);
  assert.deepEqual(
    list.itemListElement.map((item) => item.url),
    picks.map((pick) => `${SITE_URL}/products/${pick.handle}`)
  );
  assert.doesNotMatch(jsonLdText({ name: "</script>" }), /<\//);
  assert.match(
    read("app/gifts-for-data-scientists/page.tsx"),
    /itemListJsonLd\("Gifts for data scientists", DATA_SCIENTISTS_PATH, listed\)/
  );
});

test("the sitemap, the footer and the gift guide link it", () => {
  assert.equal(DATA_SCIENTISTS_PATH, "/gifts-for-data-scientists");
  assert.ok(sitemap().some((entry) => entry.url === `${SITE_URL}/gifts-for-data-scientists`));
  const footer = read("app/components/layout/Footer.tsx");
  assert.match(footer, /href="\/gifts-for-data-scientists"/);
  assert.ok(footer.indexOf('href="/gifts-for-data-scientists"') > footer.indexOf('href="/ai-agent-shirts"'));
  // The gift guide names data scientists among the people it suits; that name now leads here.
  assert.match(read("app/gift-guide/page.tsx"), /<Link href="\/gifts-for-data-scientists">data scientists<\/Link>/);
  assert.ok(existsSync(path.join(root, "app/gifts-for-data-scientists/page.tsx")), "the page lives at the address");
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
  assert.equal(DATA_SCIENTISTS_SOURCE_TAG, "data-scientists");
  assert.equal(parseSourceTag(DATA_SCIENTISTS_SOURCE_TAG), DATA_SCIENTISTS_SOURCE_TAG);
  assert.ok(IN_SHOP_SOURCE_TAGS.has(DATA_SCIENTISTS_SOURCE_TAG));
  assert.equal(isInShopSourceTag(DATA_SCIENTISTS_SOURCE_TAG), true);
  const link = withSourceTag("/products/a-ok-drift-tee?color=Red", DATA_SCIENTISTS_SOURCE_TAG);
  assert.equal(link, "/products/a-ok-drift-tee?color=Red&src=data-scientists");
  assert.equal(sourceTagFromSearch(link.slice(link.indexOf("?"))), "data-scientists");
  const page = read("app/gifts-for-data-scientists/page.tsx");
  assert.match(page, /<DataScientistsTracker sourceTag=\{DATA_SCIENTISTS_SOURCE_TAG\}>/);
  assert.match(page, /sourceTag=\{DATA_SCIENTISTS_SOURCE_TAG\}\s+\/>/);
  assert.match(read("app/gifts-for-data-scientists/DataScientistsTracker.tsx"), /trackOnceStarted\('data_scientists_viewed', \{\}\)/);
});

test("the page's tag never takes a post's or ad's credit, on a click or a reload", () => {
  const link = withSourceTag("/products/a-ok-drift-tee", DATA_SCIENTISTS_SOURCE_TAG);
  const search = link.slice(link.indexOf("?"));

  const fromPost = memoryStorage({ [SOURCE_TAG_STORAGE_KEY]: "x01" });
  rememberSourceTagIfNone(DATA_SCIENTISTS_SOURCE_TAG, fromPost); // the click
  rememberSourceTag(search, fromPost); // the reload
  assert.equal(getSourceTag(fromPost), "x01");

  const fresh = memoryStorage();
  rememberSourceTagIfNone(DATA_SCIENTISTS_SOURCE_TAG, fresh);
  rememberSourceTag(search, fresh);
  assert.equal(getSourceTag(fresh), "data-scientists");

  const landed = memoryStorage();
  rememberSourceTag(search, landed); // a new tab that starts empty
  assert.equal(getSourceTag(landed), "data-scientists");
  rememberSourceTag("?src=x02", landed); // a later post's link still wins
  assert.equal(getSourceTag(landed), "x02");
});

test("an order from the page says so in the owner's email", () => {
  const labels = buildCheckoutLabels({ channel: "site", country: "US", sourceTag: parseSourceTag(DATA_SCIENTISTS_SOURCE_TAG) });
  assert.equal(labels.source_tag, "data-scientists");
  const session = {
    id: "cs_test_data_scientists",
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
  assert.match(email.text, /^Came from: data-scientists$/m);
});
