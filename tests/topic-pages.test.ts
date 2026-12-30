import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type Stripe from "stripe";
import sitemap, { TOPIC_PAGES_REWORDED } from "@/app/sitemap";
import { AGENT_SHIRTS_GROUPS } from "@/app/lib/agent-shirts";
import { getAllProducts } from "@/app/lib/catalog";
import { buildCheckoutLabels } from "@/app/lib/checkout-labels";
import { NO_DELIVERY_TIME } from "@/app/lib/christmas-delivery";
import { DATA_SCIENTISTS_GROUPS } from "@/app/lib/data-scientist-gifts";
import { garmentFor, isFairMade } from "@/app/lib/fair-made";
import { GIFT_GUIDE_GROUPS, GIFT_GUIDE_TITLE, giftGuideShippingNote } from "@/app/lib/gift-guide";
import { GIFT_MESSAGE_LABEL, GIFT_MESSAGE_MAX_LENGTH } from "@/app/lib/gift-message";
import { itemListJsonLd } from "@/app/lib/item-list";
import { LLM_SHIRTS_GROUPS, LLM_SHIRTS_TITLE } from "@/app/lib/llm-shirts";
import { ownerAlertEmail, toOrder } from "@/app/lib/paid-orders";
import { MAKERS, faqJsonLd } from "@/app/lib/product-questions";
import { SHARE_CARD_SIZE } from "@/app/lib/share";
import { SITE_URL } from "@/app/lib/site";
import { GARMENTS } from "@/app/lib/size-charts";
import { sizesOnSale } from "@/app/lib/sizes";
import { IN_SHOP_SOURCE_TAGS, parseSourceTag, sourceTagFromSearch, withSourceTag } from "@/app/lib/source-tag";
import { TOPIC_PAGES, topicPageMetadata, topicPageQuestions, topicPageSections, type TopicPageId } from "@/app/lib/topic-pages";
import { AGENT_SHIRTS_TITLE } from "@/app/lib/agent-shirts";
import { DATA_SCIENTISTS_TITLE } from "@/app/lib/data-scientist-gifts";

// The machine learning, AI researcher and software engineer shirts pages (app/lib/topic-pages.ts, drawn
// by app/components/TopicPage.tsx): products on sale with a delivery time on record, printed on a garment
// whose maker is on a labour group's list, each with one plain line of the page's own; answers to a
// shopper's questions built from the shop's records; the shop's own delivery and shipping wording; its
// own search text, card and lists for search engines; and a visit tag that reaches the owner's email.

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const COMPONENT = "app/components/TopicPage.tsx";

const all = getAllProducts();
const onSale = new Map(all.map((product) => [product.handle, product]));

/** What each page's search description names, and a product on the page that shows it. */
const NAMED: Record<TopicPageId, Record<string, string>> = {
  "machine-learning-shirts": {
    "neural nets": "a-ok-neural-net-tee",
    "loss curves": "a-ok-local-minimum-tee",
    "fine-tuning": "a-ok-fine-tuning-tee",
    FLOPS: "a-ok-flops-tee",
    drift: "a-ok-drift-tee",
  },
  "ai-researcher-shirts": {
    "a transformer taken apart": "a-ok-transformer-unit-exploded-view-tee",
    "long context": "a-ok-long-context-tee",
    "world models": "a-ok-world-model-tee",
    scaling: "a-ok-scaled-up-tee",
    "inside a model": "a-ok-knowledge-graph-tee",
  },
  "software-engineer-shirts": {
    serverless: "a-ok-serverless-tee",
    "virtual machines": "a-ok-virtual-machine-tee",
    "key rotation": "a-ok-key-rotation-tee",
    runtimes: "a-ok-runtime-tee",
  },
};

/** The search words each page is for, as its title starts. */
const SEARCH_WORDS: Record<TopicPageId, string> = {
  "machine-learning-shirts": "Machine Learning",
  "ai-researcher-shirts": "AI Researcher",
  "software-engineer-shirts": "Software Engineer",
};

/** Every line another topic page already gives a product. */
const OTHER_LINES = new Set(
  [...GIFT_GUIDE_GROUPS, ...LLM_SHIRTS_GROUPS, ...AGENT_SHIRTS_GROUPS, ...DATA_SCIENTISTS_GROUPS].flatMap((group) =>
    group.picks.map((pick) => pick.joke)
  )
);

for (const page of TOPIC_PAGES) {
  const picks = page.groups.flatMap((group) => group.picks);
  const sections = () => topicPageSections(page);
  const products = () => sections().flatMap((section) => section.items.map((item) => item.product));

  test(`${page.name}: every pick is on sale today, with a delivery time on record, and none appears twice`, () => {
    for (const { handle } of picks) {
      assert.ok(onSale.has(handle), `${handle} is not on sale: replace it in app/lib/topic-pages.ts`);
      assert.ok(!NO_DELIVERY_TIME.has(handle), `${handle} has no delivery time on record`);
    }
    const handles = picks.map((pick) => pick.handle);
    assert.equal(new Set(handles).size, handles.length, "a product appears twice");
    for (const group of page.groups) assert.ok(group.picks.length >= 2, `${group.id} has too few picks`);
    assert.equal(new Set(page.groups.map((group) => group.id)).size, page.groups.length);
    assert.ok(picks.length >= 6, "fewer than six honest picks: the page shouldn't exist");
  });

  test(`${page.name}: every pick is printed on a garment whose maker is on a labour group's list`, () => {
    for (const { handle } of picks) {
      const product = onSale.get(handle)!;
      assert.ok(isFairMade(product), `${handle} is printed on ${garmentFor(product) ?? "an unknown garment"}, whose maker isn't on a list`);
    }
  });

  test(`${page.name}: every pick sells in sizes`, () => {
    for (const { handle } of picks) assert.ok(sizesOnSale(onSale.get(handle)!).length > 0, handle);
  });

  test(`${page.name}: the page shows every pick from the catalog, at the catalog's price, with no price of its own`, () => {
    const shown = sections();
    assert.equal(shown.length, page.groups.length);
    shown.forEach((section, i) => {
      assert.deepEqual(
        section.items.map((item) => item.product.handle),
        page.groups[i].picks.map((pick) => pick.handle)
      );
      for (const item of section.items) assert.deepEqual(item.product, onSale.get(item.product.handle));
    });
  });

  test(`${page.name}: a product taken off sale drops out, and an empty group with it`, () => {
    const [first] = page.groups;
    const without = all.filter((product) => !first.picks.some((pick) => pick.handle === product.handle));
    assert.ok(!topicPageSections(page, without).some((section) => section.id === first.id));
    const oneLess = all.filter((product) => product.handle !== first.picks[0].handle);
    assert.equal(topicPageSections(page, oneLess).find((section) => section.id === first.id)!.items.length, first.picks.length - 1);
  });

  test(`${page.name}: the search title and description's claims hold`, () => {
    const items = products();
    // "T-Shirts and a Hoodie" in the title: several tees, exactly one hoodie, nothing else.
    assert.match(page.title, /T-Shirts and a Hoodie/);
    assert.ok(items.filter((p) => p.productType === "T-Shirts").length >= 6, "the title says tees");
    assert.equal(items.filter((p) => p.productType === "Hoodies").length, 1, "the title says a hoodie");
    assert.equal(items.length, items.filter((p) => p.productType === "T-Shirts" || p.productType === "Hoodies").length);
    const handles = items.map((p) => p.handle);
    for (const [words, handle] of Object.entries(NAMED[page.id])) {
      assert.ok(page.description.includes(words), `the description doesn't say "${words}"`);
      assert.ok(handles.includes(handle), `the description names ${words}, but ${handle} isn't on the page`);
    }
  });

  test(`${page.name}: its own words, not a copy of another topic page`, () => {
    for (const pick of picks) {
      assert.ok(!OTHER_LINES.has(pick.joke), `${pick.handle} reuses another page's line`);
      assert.ok(pick.joke.length > 20 && pick.joke.length < 200, pick.handle);
    }
    const guide = new Set(GIFT_GUIDE_GROUPS.flatMap((group) => group.picks).map((pick) => pick.handle));
    const shared = picks.filter((pick) => guide.has(pick.handle));
    assert.ok(shared.length * 2 < picks.length, `${shared.length} of ${picks.length} picks are the gift guide's too`);
    for (const other of [GIFT_GUIDE_TITLE, LLM_SHIRTS_TITLE, AGENT_SHIRTS_TITLE, DATA_SCIENTISTS_TITLE]) {
      assert.notEqual(page.title, other);
    }
  });

  test(`${page.name}: each product's shipping note is the product page's own`, () => {
    for (const section of sections()) {
      for (const { product, shippingNote } of section.items) assert.equal(shippingNote, giftGuideShippingNote(product));
    }
  });

  test(`${page.name}: the copy stays dry: no exclamation marks, hype, urgency, or company and model names`, () => {
    const copy = [
      page.title,
      page.description,
      page.name,
      page.intro,
      page.jokeQuestion,
      page.shareImage.alt,
      ...page.groups.flatMap((group) => [group.title, group.intro, ...group.picks.map((pick) => pick.joke)]),
      ...topicPageQuestions(page).flatMap((q) => [q.question, q.answer]),
    ];
    for (const text of copy) {
      assert.doesNotMatch(text, /!/, text);
      assert.doesNotMatch(text, /\b(best|ultimate|funny|hilarious|must-have|perfect|hurry|limited time|order now|selling fast|nerdy|geeky)\b/i, text);
      assert.doesNotMatch(text, /\b(OpenAI|ChatGPT|GPT|Claude|Anthropic|Gemini|Google|Llama|Meta|Mistral|Copilot)\b/, text);
      assert.doesNotMatch(text, /\$\d/, text);
    }
    // Search words appear where people read them, not stuffed: once in the title, at its start.
    const words = SEARCH_WORDS[page.id];
    assert.ok(page.title.startsWith(words), page.title);
    assert.equal(page.title.split(words).length - 1, 1);
  });

  test(`${page.name}: its own search title, description, address and share card`, () => {
    assert.ok(page.title.length <= 60, `title is ${page.title.length} characters`);
    assert.ok(page.description.length <= 160, `description is ${page.description.length} characters`);
    assert.equal(page.path, `/${page.id}`);
    // Linked in a sentence by its own words, acronyms kept: "AI researcher shirts", not "aI researcher shirts".
    // The "More by topic" row says "shirts", as it does for the older LLM and AI agent pages; the page's
    // own name says "t-shirts", as its heading does. Otherwise the words are the same.
    assert.equal(page.linkLabel.toLowerCase(), page.name.toLowerCase().replace(/ t-shirts$/, " shirts"));
    assert.match(page.linkLabel, /^(AI |[a-z])/);
    assert.equal(page.sourceTag, page.id);
    const metadata = topicPageMetadata(page);
    assert.equal(metadata.title, page.title);
    assert.equal(metadata.description, page.description);
    assert.equal((metadata.alternates as { canonical: string }).canonical, `${SITE_URL}${page.path}`);
    const og = metadata.openGraph as { url: string; images: Array<{ url: string }> };
    assert.equal(og.url, `${SITE_URL}${page.path}`);
    assert.equal(og.images[0].url, `${SITE_URL}${page.shareImage.url}`);

    const file = path.join(root, "public", page.shareImage.url);
    assert.ok(existsSync(file), "run `npm run share-cards -- topic-pages`");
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

  test(`${page.name}: the list for search engines names every product on the page, in order`, () => {
    const list = itemListJsonLd(page.name, page.path, products());
    assert.equal(list["@type"], "ItemList");
    assert.equal(list.url, `${SITE_URL}${page.path}`);
    assert.equal(list.numberOfItems, picks.length);
    assert.deepEqual(
      list.itemListElement.map((item) => item.url),
      picks.map((pick) => `${SITE_URL}/products/${pick.handle}`)
    );
  });

  test(`${page.name}: the questions answer from the shop's records, and search engines read them word for word`, () => {
    const questions = topicPageQuestions(page);
    assert.deepEqual(
      questions.map((q) => q.id),
      ["joke", "maker", "sizes", "gift"]
    );
    const byId = new Map(questions.map((q) => [q.id, q.answer]));
    // Who makes them: every garment on the page, by the shop's maker record, and each maker's labour group.
    const maker = byId.get("maker")!;
    for (const product of products()) {
      const garment = garmentFor(product)!;
      assert.ok(maker.includes(`a ${GARMENTS[garment].name}`), `${product.handle}: a ${GARMENTS[garment].name}`);
      assert.ok(maker.includes(MAKERS[garment]!.maker), MAKERS[garment]!.maker);
      assert.ok(maker.includes(MAKERS[garment]!.listedBy), MAKERS[garment]!.listedBy);
    }
    // Sizes: the smallest and largest on sale on the page, and the size chart on each product page.
    const sizes = products().flatMap((product) => sizesOnSale(product));
    assert.match(byId.get("sizes")!, new RegExp(`from ${sizes.includes("XS") ? "XS" : "S"} to 2XL`));
    assert.match(byId.get("sizes")!, /size chart in inches and centimetres/);
    // The gift note checkout offers, in its own words and length.
    assert.ok(byId.get("gift")!.includes(`"${GIFT_MESSAGE_LABEL}"`));
    assert.ok(byId.get("gift")!.includes(`up to ${GIFT_MESSAGE_MAX_LENGTH} characters`));
    // Printful's backup sites can't print it, so the answer asks rather than promises, and names the note the
    // buyer can print after paying, as the thank-you page does.
    assert.doesNotMatch(byId.get("gift")!, /in the box/);
    assert.match(byId.get("gift")!, /We ask our print partner to print it on the packing slip, which shows no prices on US orders\./);
    assert.match(byId.get("gift")!, /They can't always do that, so once you've paid there's also a gift note you can print yourself\.$/);
    const thankYou = readFileSync(path.join(root, "app/checkout/success/page.tsx"), "utf8");
    assert.match(thankYou, /we ask our print partner to print it on the packing slip/);
    assert.match(thankYou, /<Link href=\{giftCardPath\(sessionId\)\}[^>]*>\s*Print a gift note/);
    // No answer makes a delivery promise of its own: that is the shop's delivery sentence's job.
    for (const answer of Array.from(byId.values())) {
      assert.doesNotMatch(answer, /business days|weeks|arrives? by|in time for|guarantee/i, answer);
    }
    const faq = faqJsonLd(questions);
    assert.equal(faq["@type"], "FAQPage");
    assert.deepEqual(
      faq.mainEntity.map((entity) => [entity.name, entity.acceptedAnswer.text]),
      questions.map((q) => [q.question, q.answer])
    );
  });

  test(`${page.name}: the sitemap and the footer link it, and the page lives at its address`, () => {
    assert.ok(sitemap().some((entry) => entry.url === `${SITE_URL}${page.path}`));
    const footer = read("app/components/layout/Footer.tsx");
    assert.match(footer, new RegExp(`href="${page.path}"`));
    assert.ok(footer.indexOf(`href="${page.path}"`) > footer.indexOf('href="/gifts-for-data-scientists"'));
    const file = `app/${page.id}/page.tsx`;
    assert.ok(existsSync(path.join(root, file)), "the page lives at the address");
    const constant = page.id.toUpperCase().replace(/-/g, "_");
    assert.match(read(file), new RegExp(`export const metadata = topicPageMetadata\\(${constant}\\);`));
    assert.match(read(file), new RegExp(`<TopicPage page=\\{${constant}\\} />`));
  });

  test(`${page.name}: product links carry its visit tag, one of the shop's own, and an order says so in the owner's email`, () => {
    assert.equal(parseSourceTag(page.sourceTag), page.sourceTag);
    assert.ok(IN_SHOP_SOURCE_TAGS.has(page.sourceTag));
    const link = withSourceTag("/products/a-ok-drift-tee?color=Red", page.sourceTag);
    assert.equal(link, `/products/a-ok-drift-tee?color=Red&src=${page.sourceTag}`);
    assert.equal(sourceTagFromSearch(link.slice(link.indexOf("?"))), page.sourceTag);

    const labels = buildCheckoutLabels({ channel: "site", country: "US", sourceTag: parseSourceTag(page.sourceTag) });
    assert.equal(labels.source_tag, page.sourceTag);
    const session = {
      id: "cs_test_topic_page",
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
    assert.match(email.text, new RegExp(`^Came from: ${page.sourceTag}$`, "m"));
  });

  test(`${page.name}: its view and Christmas line are counted under its own names`, () => {
    assert.match(read("app/lib/analytics.ts"), new RegExp(`^\\s+${page.viewedEvent}: Record<string, never>;$`, "m"));
    assert.match(read("app/lib/analytics.ts"), new RegExp(`'${page.placement}'`));
    assert.match(read("app/components/ChristmasOrderBy.tsx"), new RegExp(`'${page.placement}'`));
  });
}

test("the pages don't repeat each other or an existing page's address", () => {
  const paths = TOPIC_PAGES.map((page) => page.path);
  assert.equal(new Set(paths).size, paths.length);
  for (const existing of ["/gift-guide", "/llm-shirts", "/ai-agent-shirts", "/gifts-for-data-scientists"]) {
    assert.ok(!paths.includes(existing as never), existing);
  }
  // A product is on at most one of these pages, so each page has picks of its own.
  const handles = TOPIC_PAGES.flatMap((page) => page.groups.flatMap((group) => group.picks.map((pick) => pick.handle)));
  assert.equal(new Set(handles).size, handles.length);
});

// The small top line ("A–OK / …", where a breadcrumb sits) and the product list's name for search
// engines say what the page itself says: the heading's words on the shirt pages ("Machine learning
// t-shirts", not "shirts"), the search title's on the two gift pages, whose headings speak to the giver.
test("each topic page's top line and list name for search engines say the page's own words", () => {
  const plain = (jsx: string) => jsx.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim().replace(/\.$/, "");
  const names: string[] = [];

  for (const page of TOPIC_PAGES) {
    assert.equal(page.name, `${page.heading.lead} ${page.heading.accent.replace(/\.$/, "")}`);
    names.push(page.name);
  }
  assert.match(read(COMPONENT), /<p className="micro">A–OK \/ \{page\.name\}<\/p>/);
  assert.deepEqual(names, ["Machine learning t-shirts", "AI researcher t-shirts", "Software engineer t-shirts"]);

  const ownPages = [
    { file: "app/llm-shirts/page.tsx", name: "LLM joke t-shirts", title: null },
    { file: "app/ai-agent-shirts/page.tsx", name: "AI agent t-shirts", title: null },
    { file: "app/gift-guide/page.tsx", name: "Gifts for AI and ML engineers", title: GIFT_GUIDE_TITLE },
    { file: "app/gifts-for-data-scientists/page.tsx", name: "Gifts for data scientists", title: DATA_SCIENTISTS_TITLE },
  ];
  for (const { file, name, title } of ownPages) {
    const source = read(file);
    assert.equal(source.split(`<p className="micro">A–OK / ${name}</p>`).length - 1, 1, `${file}: top line`);
    assert.equal(source.split(`itemListJsonLd("${name}", `).length - 1, 1, `${file}: list name`);
    if (title === null) {
      const heading = source.match(/<h1[^>]*>([\s\S]*?)<\/h1>/);
      assert.ok(heading, `${file}: heading`);
      assert.equal(plain(heading[1]), name, `${file}: heading`);
    } else {
      assert.ok(title.toLowerCase().startsWith(`${name.toLowerCase()}:`), `${file}: ${title}`);
    }
    names.push(name);
  }

  for (const name of names) assert.doesNotMatch(name, /(^|[^-])shirts/i, `${name}: say t-shirts, as the heading does`);
});

test("the shared page draws the shop's own delivery wording, its cards, and both lists for search engines", () => {
  const component = read(COMPONENT);
  assert.match(component, /<li>\{deliveryTime\(\)\}<\/li>/);
  assert.match(component, /<ChristmasOrderBy placement=\{page\.placement\}/);
  assert.match(component, /<ChristmasLateNote lines=\{lines\} \/>/);
  assert.match(component, /itemListJsonLd\(page\.name, page\.path, listed\)/);
  assert.match(component, /faqJsonLd\(questions\)/);
  assert.match(component, /<TopicPageTracker sourceTag=\{page\.sourceTag\} event=\{page\.viewedEvent\}>/);
  assert.match(component, /<ProductGroups sections=\{sections\} sourceTag=\{page\.sourceTag\} /);
  assert.doesNotMatch(component, /business days|weeks|arrives? by|in time for|guarantee|\$\d/i);
  assert.doesNotMatch(read("app/lib/topic-pages.ts"), /business days|weeks|arrives? by|in time for|guarantee|\$\d/i);
  assert.match(read("app/components/TopicPageTracker.tsx"), /trackOnceStarted\(event, \{\}\)/);
  // Its own text reads as dry as the pages' copy.
  const text = component.split(/<[^>]*>/).filter((part) => /[A-Za-z]{3}/.test(part) && !/[{};=]/.test(part));
  for (const part of text) {
    assert.doesNotMatch(part, /!/, part);
    assert.doesNotMatch(part, /\b(best|ultimate|funny|hilarious|must-have|perfect|hurry|limited time|order now|selling fast)\b/i, part);
  }
});

test("the sitemap dates the gift guide and the six topic pages no earlier than their last rewording, not the build", () => {
  const addresses = ["/gift-guide", "/llm-shirts", "/ai-agent-shirts", "/gifts-for-data-scientists", ...TOPIC_PAGES.map((page) => page.path)];
  assert.equal(addresses.length, 7);
  assert.match(TOPIC_PAGES_REWORDED, /^\d{4}-\d{2}-\d{2}$/);
  // Not before the 12 December 2026 rewording (pull request #233).
  assert.ok(TOPIC_PAGES_REWORDED >= "2026-12-12", TOPIC_PAGES_REWORDED);
  const entries = sitemap();
  for (const address of addresses) {
    const entry = entries.find((e) => e.url === `${SITE_URL}${address}`);
    // A newer list or product can move it later (tests/sitemap-page-dates.test.ts), never earlier.
    assert.match(String(entry?.lastModified), /^\d{4}-\d{2}-\d{2}$/, address);
    assert.ok(String(entry?.lastModified) >= TOPIC_PAGES_REWORDED, address);
  }
});
