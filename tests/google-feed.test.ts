import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import productCatalog from "../product-catalog.json";
import { AGENT_ONLY_TAG, getAllProducts, getAgentProducts, type SimpleProduct } from "@/app/lib/catalog";
import { chatGptFeedRows } from "@/app/lib/chatgpt-feed";
import { fabricOf, FABRICS } from "@/app/lib/fabrics";
import { garmentFor as garmentKeyOf, listedForAgents } from "@/app/lib/fair-made";
import {
  AI_TITLE_LABEL,
  buildGoogleFeedXml,
  DETAIL_NAME_MAX,
  DETAIL_VALUE_MAX,
  GRAPHIC_PRINT,
  googleDetails,
  googleHighlights,
  googleFeedItems,
  googleTitle,
  HIGHLIGHT_MAX,
  HIGHLIGHTS_MIN,
  isAiTitled,
  isDrawnMockup,
  MIN_PHOTO_PX,
  ONE_SIZE,
  TITLE_TEST,
  type GoogleFeedItem,
} from "@/app/lib/google-feed";
import { MAKERS } from "@/app/lib/product-questions";
import { FLAT_SHIPPING_CENTS, FREE_SHIPPING_THRESHOLD_CENTS } from "@/app/lib/shipping";
import { GARMENTS } from "@/app/lib/size-charts";
import { CLOTHING_SIZES, isClothing } from "@/app/lib/sizes";
import { quoteStoreCheckout } from "@/app/lib/store-checkout";
import { GET as googleFeed } from "@/app/api/feed/google.xml/route";

/*
 * The Google Shopping feed must be exactly what a US shopper can buy: every colour and size checkout
 * accepts, at checkout's price and shipping, and nothing it refuses. Checkout itself (a dry-run
 * quote) is the judge here, not the feed's own helpers.
 */

const items = googleFeedItems();
/** The same items with drawn mockups kept, as the ChatGPT feed takes them. */
const withMockups = googleFeedItems(getAllProducts(), { drawnMockups: true });
const cents = (price: string) => Math.round(parseFloat(price) * 100);
const key = (handle: string, color: string | undefined, size: string | undefined) => `${handle}|${color ?? ""}|${size ?? ""}`;

type Option = { name: string; value: string };
const optionOf = (node: { selectedOptions?: Option[] | null }, name: string) =>
  node.selectedOptions?.find((option) => option.name.toLowerCase() === name)?.value;

/** The product each item was cut from, by its checkout variant. */
const productOf = (item: GoogleFeedItem) =>
  getAgentProducts().find((product) => product.variants.edges.some(({ node }) => node.id === item.checkout.variantId));

type CatalogPhoto = {
  url: string;
  width?: number;
  height?: number;
  color?: string;
  presentation?: string;
  altText?: string | null;
};
const photosOf = (product: { images: { edges: Array<{ node: CatalogPhoto }> } }) => product.images.edges.map(({ node }) => node);
const large = (photo: CatalogPhoto) => (photo.width ?? 0) >= MIN_PHOTO_PX && (photo.height ?? 0) >= MIN_PHOTO_PX;

/** A colour whose own photos are all under Google's 500 px: it waits for a larger one. */
function photoTooSmall(product: { images: { edges: Array<{ node: CatalogPhoto }> } }, color: string | undefined): boolean {
  const own = photosOf(product).filter((photo) => color && photo.color === color && !photo.presentation);
  return own.length > 0 && !own.some(large);
}

/** A colour whose own photos are all drawn mockups: Google's feed leaves it out until a photo is in. */
function drawnOnly(product: { images: { edges: Array<{ node: CatalogPhoto }> } }, color: string | undefined): boolean {
  const own = photosOf(product).filter((photo) => color && photo.color === color && !photo.presentation);
  return own.length > 0 && own.every(isDrawnMockup);
}

function quoteOne(variantId: string, color?: string, size?: string) {
  return quoteStoreCheckout([{ variantId, quantity: 1, color, size }], { country: "US" });
}

test("every item is bought through checkout at the feed's price and US shipping", () => {
  assert.ok(items.length > 0);
  for (const item of items) {
    const quote = quoteOne(item.checkout.variantId, item.checkout.color, item.checkout.size);
    assert.ok(!("error" in quote), `${item.id} ${item.title}: checkout refuses it (${"error" in quote ? quote.error : ""})`);
    const [line] = quote.line_items;
    assert.equal(line.unit_amount_cents, cents(item.price), `${item.title}: price`);
    assert.equal(quote.shipping_cents, cents(item.shippingPrice), `${item.title}: US shipping for one`);
    assert.ok(quote.shipping_countries.includes("US"), `${item.title} ships to the US`);
    assert.equal(line.color, item.color, `${item.title}: colour`);
    assert.equal(line.size, item.checkout.size, `${item.title}: size`);
    assert.equal(item.availability, "in_stock");
    assert.ok(item.price.endsWith(" USD") && item.shippingPrice.endsWith(" USD"));
  }
});

test("the feed lists every colour and size checkout sells, of each fair-made product, and nothing more", () => {
  const listed = new Set(items.map((item) => key(productOf(item)?.handle ?? "?", item.checkout.color, item.checkout.size)));
  assert.equal(listed.size, items.length, "no colour and size is listed twice");

  const buyable = new Set<string>();
  const waiting: string[] = [];
  const drawn: string[] = [];
  for (const product of listedForAgents(getAllProducts())) {
    const nodes = product.variants.edges.map(({ node }) => node);
    const colors = Array.from(new Set(nodes.map((node) => optionOf(node, "color"))));
    for (const color of colors) {
      if (photoTooSmall(product, color)) {
        waiting.push(`${product.handle}|${color}`);
        continue;
      }
      if (drawnOnly(product, color)) {
        drawn.push(`${product.handle}|${color}`);
        continue;
      }
      // Any variant of the colour, on sale or not: checkout decides whether it sells.
      const variant = nodes.find((node) => optionOf(node, "color") === color)!;
      const sizes = isClothing(product.productType, product.tags) ? CLOTHING_SIZES : [undefined];
      for (const size of sizes) {
        const exact = size ? nodes.find((node) => optionOf(node, "color") === color && optionOf(node, "size") === size) : undefined;
        if (!("error" in quoteOne((exact ?? variant).id, color, size))) buyable.add(key(product.handle, color, size));
      }
    }
  }
  assert.deepEqual(Array.from(listed).sort(), Array.from(buyable).sort());
  // No colour waits for a photo of 500 px a side; both colours of the Day 2 Monkey hoodie are listed.
  assert.deepEqual(waiting, []);
  // Colours shown only in drawn mockups wait for a photo; checkout sells them, so the mockups-kept list has them.
  for (const entry of drawn) {
    const [handle, color] = entry.split("|");
    assert.ok(withMockups.some((item) => productOf(item)?.handle === handle && item.color === color), `${entry} is on sale`);
  }
  for (const color of ["Beige", "Black"]) {
    assert.ok(items.some((item) => productOf(item)?.handle === "same-vibes-but-more" && item.color === color), color);
  }
});

test("every photo is at least 500 px a side, in the item's colour, and listed once", () => {
  for (const item of items) {
    const photos = photosOf(productOf(item)!);
    const links = [item.imageLink, ...item.additionalImageLinks];
    assert.equal(new Set(links).size, links.length, `${item.title}: a photo listed twice`);
    for (const link of links) {
      const matching = photos.filter((photo) => link.endsWith(photo.url));
      assert.ok(matching.length > 0, `${item.title}: ${link} is a catalog photo`);
      for (const photo of matching) assert.ok(large(photo), `${item.title}: ${photo.url} is ${photo.width}x${photo.height}`);
    }
  }
  const yellow = items.find((item) => productOf(item)?.handle === "a-ok-all-angles-tee" && item.color === "Yellow");
  assert.ok(yellow, "the yellow All Angles tee is listed");
  assert.ok(!yellow.additionalImageLinks.includes(yellow.imageLink), "its main photo is not repeated");
});

test("a colour left out for a small photo comes back once the catalog holds a large one", () => {
  const hoodie = getAllProducts().find((product) => product.handle === "same-vibes-but-more")!;
  const blackOf = (product: typeof hoodie) => googleFeedItems([product]).filter((item) => item.color === "Black");
  const withBlackPhoto = (width: number, height: number) => ({
    ...hoodie,
    images: {
      edges: hoodie.images.edges.map(({ node }) =>
        node.color === "Black" ? { node: { ...node, width, height } } : { node }
      ),
    },
  });
  assert.equal(blackOf(withBlackPhoto(500, 478)).length, 0);
  const black = blackOf(withBlackPhoto(1000, 1000));
  assert.ok(black.length > 0);
  for (const item of black) assert.ok(item.imageLink.endsWith("/images/products/same-vibes-but-more-black-alone.webp"));
});

test("descriptions leave shipping out; the product page keeps it", () => {
  for (const item of withMockups) assert.doesNotMatch(item.description, /\b(ship|deliver)\w*/i, item.title);
  const cap = withMockups.find((item) => productOf(item)?.handle === "a-ok-cap")!;
  assert.ok(cap.description.endsWith("in Ivory, Black or Granite."), cap.description);
  const capPage = getAllProducts().find((product) => product.handle === "a-ok-cap")!;
  assert.match(capPage.description, /Ships to the US only\./);
});

test("off-sale sizes stay out: White XS on the 3001 tee, XS on the Chaser hoodie, the Purple tee", () => {
  const has = (handle: string, color: string, size: string) =>
    items.some((item) => productOf(item)?.handle === handle && item.color === color && item.checkout.size === size);
  assert.equal(has("a-ok-local-minimum-tee", "White", "XS"), false);
  assert.equal(has("a-ok-local-minimum-tee", "White", "S"), true);
  assert.equal(has("a-ok-local-minimum-tee", "Red", "XS"), true);
  assert.equal(has("a-ok-operator-turnaround-hoodie", "Khaki Green", "XS"), false);
  assert.equal(items.some((item) => productOf(item)?.handle === "hallucination-club-inference-error-edition" && item.color === "Purple"), false);
});

test("no archived, agent-only or digital product appears, nor one off the fair-made list", () => {
  const all = (productCatalog as { products: { edges: Array<{ node: { handle: string; archived?: boolean; tags: string[]; variants: { edges: Array<{ node: { id: string } }> } } }> } }).products.edges.map(({ node }) => node);
  const fair = new Set(listedForAgents(getAllProducts()).map((product) => product.handle));
  const listedHandles = new Set<string>();
  for (const item of items) {
    const product = all.find((p) => p.variants.edges.some(({ node }) => node.id === item.checkout.variantId));
    assert.ok(product, `${item.title} comes from the catalog`);
    listedHandles.add(product.handle);
    assert.ok(!product.archived, `${product.handle} is archived`);
    const tags = product.tags.map((tag) => tag.toLowerCase());
    assert.ok(!tags.includes(AGENT_ONLY_TAG) && !tags.includes("digital"), `${product.handle} is agent-only or digital`);
    assert.ok(fair.has(product.handle), `${product.handle} is not fair-made`);
  }
  assert.ok(!listedHandles.has("a-ok-machine-payable-sticker"));
  // Every fair-made product on sale has items once drawn mockups are kept; Google's feed lists the rest
  // (the others wait for a photo, as the drawn-mockup test below checks).
  const withMockupHandles = new Set(withMockups.map((item) => productOf(item)?.handle));
  assert.equal(withMockupHandles.size, fair.size, "every fair-made product on sale has items");
});

test("each item carries Google's apparel attributes within Google's limits", () => {
  const ids = new Set<string>();
  for (const item of items) {
    assert.ok(!ids.has(item.id), `id ${item.id} is unique`);
    ids.add(item.id);
    assert.ok(item.id.length <= 50, `id ${item.id} fits 50 characters`);
    assert.ok(item.title.length <= 150 && item.description.length > 0 && item.description.length <= 5000);
    assert.ok(!/<[^>]+>/.test(item.description), `${item.title}: description is plain text`);
    assert.match(item.link, /^https?:\/\/[^/]+\/products\/[a-z0-9-]+(\?color=[^&]+(&size=[^&]+)?)?$/);
    assert.match(item.imageLink, /^https?:\/\//);
    assert.ok(item.additionalImageLinks.length <= 10);
    for (const url of item.additionalImageLinks) assert.match(url, /^https?:\/\//);
    assert.ok(item.color, `${item.title} names its colour`);
    assert.equal(item.brand, "A-OK");
    assert.equal(item.condition, "new");
    assert.equal(item.identifierExists, "no");
    assert.equal(item.gender, "unisex");
    assert.equal(item.ageGroup, "adult");
    assert.equal(item.sizeSystem, "US");
    assert.ok([...CLOTHING_SIZES, ONE_SIZE].includes(item.size), `${item.title}: size ${item.size}`);
    const product = productOf(item)!;
    // The colour's own photo, when the catalog has one.
    const photo = product.images.edges.find(
      ({ node }) => node.color === item.color && !node.presentation && !isDrawnMockup(node)
    );
    if (photo) assert.ok(item.imageLink.endsWith(photo.node.url), `${item.title}: photo in its colour`);
    assert.ok(item.link.includes(`/products/${product.handle}?color=${encodeURIComponent(item.color!)}`));
    // The link opens the item's own size too, so Google lands on the very variant it lists.
    const sizePart = item.size === ONE_SIZE ? "" : `&size=${encodeURIComponent(item.size)}`;
    assert.ok(item.link.endsWith(`?color=${encodeURIComponent(item.color!)}${sizePart}`), `${item.title}: link ${item.link}`);
    assert.equal(item.itemGroupId, product.id.split("/").pop());
  }
});

test("the cap is listed in one size, as a hat, once it has a photo (drawn mockups kept here)", () => {
  const caps = withMockups.filter((item) => productOf(item)?.handle === "a-ok-cap");
  assert.equal(caps.length, 3);
  for (const cap of caps) {
    assert.equal(cap.size, ONE_SIZE);
    assert.equal(cap.googleProductCategory, "Apparel & Accessories > Clothing Accessories > Hats");
    assert.equal(cap.checkout.size, undefined);
  }
});

test("shipping follows checkout's rule: flat below the threshold, free from it", () => {
  for (const item of items) {
    const expected = cents(item.price) >= FREE_SHIPPING_THRESHOLD_CENTS ? 0 : FLAT_SHIPPING_CENTS;
    assert.equal(cents(item.shippingPrice), expected, item.title);
  }
});

test("the route serves RSS 2.0 in Google's namespace, one escaped item per feed item", async () => {
  const response = await googleFeed();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^application\/xml/);
  const xml = await response.text();
  assert.equal(xml, buildGoogleFeedXml());
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">'));
  assert.equal(xml.match(/<item>/g)?.length, items.length);
  assert.equal(xml.match(/<\/item>/g)?.length, items.length);
  // No bare ampersand or stray angle bracket inside a value.
  assert.equal(/&(?!amp;|lt;|gt;|quot;|apos;)/.test(xml), false);
  assert.match(xml, /<g:shipping><g:country>US<\/g:country><g:service>Standard<\/g:service><g:price>\d+\.\d{2} USD<\/g:price><\/g:shipping>/);
  assert.match(xml, /<g:free_shipping_threshold><g:country>US<\/g:country><g:price_threshold>50\.00 USD<\/g:price_threshold><\/g:free_shipping_threshold>/);
});

test("titles and descriptions with XML's special characters come out escaped", () => {
  const [first] = items;
  const xml = buildGoogleFeedXml([{ ...first, googleTitle: `Tee <"Q&A"> 'x'`, googleDescription: "A & B" }]);
  assert.ok(xml.includes("<g:title>Tee &lt;&quot;Q&amp;A&quot;&gt; &apos;x&apos;</g:title>"));
  assert.ok(xml.includes("<g:description>A &amp; B</g:description>"));
});

test("no photo in Google's feed is a drawn mockup: a colour shown only in them waits for a photo", () => {
  const drawnUrls = new Set(
    getAllProducts().flatMap((product) => photosOf(product).filter(isDrawnMockup).map((photo) => photo.url))
  );
  assert.ok(drawnUrls.size > 0, "the catalog has drawn mockups to leave out");
  for (const item of items) {
    for (const link of [item.imageLink, ...item.additionalImageLinks]) {
      assert.ok(![...drawnUrls].some((url) => link.endsWith(url)), `${item.title}: ${link} is a drawn mockup`);
    }
  }
  const xml = buildGoogleFeedXml();
  for (const url of drawnUrls) assert.ok(!xml.includes(url), `${url} is not in the XML`);
  // The labelled drop colours and the drawn cap are on sale, and leave Google's feed only.
  const left = withMockups.filter((item) => !items.some((listed) => listed.id === item.id));
  assert.ok(left.length > 0);
  for (const item of left) {
    const photo = photosOf(productOf(item)!).find((node) => item.imageLink.endsWith(node.url));
    assert.ok(photo && isDrawnMockup(photo), `${item.title} leaves only for its drawn photo`);
  }
  assert.equal(items.some((item) => productOf(item)?.handle === "a-ok-cap"), false, "a-ok-cap waits for a photo");
  assert.equal(items.some((item) => productOf(item)?.handle === "a-ok-emergent-tee"), false, "a-ok-emergent-tee waits for a photo");
  // Every Refusal colour has a realistic picture.
  const refusalColors = new Set(items.filter((item) => productOf(item)?.handle === "a-ok-refusal-tee").map((item) => item.color));
  assert.deepEqual(Array.from(refusalColors), ["Green", "Red", "Black", "Navy"]);
  assert.ok(isDrawnMockup({ altText: "Drawn mockup of the Green A-OK Refusal Tee, not a photo" }));
  assert.ok(!isDrawnMockup({ altText: "Green A-OK Refusal Tee on a model" }));
  assert.ok(!isDrawnMockup({ altText: null }));
});

test("a colour shown only in drawn mockups comes back once the catalog holds a photo", () => {
  const tee = getAllProducts().find((product) => product.handle === "a-ok-emergent-tee")!;
  const blackOf = (product: typeof tee) => googleFeedItems([product]).filter((item) => item.color === "Black");
  assert.equal(blackOf(tee).length, 0);
  const photographed = {
    ...tee,
    images: {
      edges: tee.images.edges.map(({ node }) =>
        node.color === "Black" ? { node: { ...node, altText: "Black A-OK Emergent Tee, worn by a model" } } : { node }
      ),
    },
  };
  const black = blackOf(photographed);
  assert.ok(black.length > 0);
  // Never another colour's photo in the meantime.
  for (const item of black) assert.ok(item.imageLink.endsWith("/images/products/a-ok-emergent-tee-black.webp"));
});

/** The garment word each catalog product type must show in its Google title ("Long Sleeve T-Shirts" too). */
const GARMENT_BY_TYPE: Array<[RegExp, string]> = [
  [/\bt-shirts?\b/i, "T-Shirt"],
  [/\bhoodies?\b/i, "Hoodie"],
  [/\bsweatshirts?\b/i, "Sweatshirt"],
  [/\bhats?\b/i, "Cap"],
];
const garmentFor = (productType: string) => GARMENT_BY_TYPE.find(([type]) => type.test(productType))?.[1];

test("every Google title says what the item is, within Google's title rules", () => {
  for (const item of items) {
    const title = item.googleTitle;
    const product = productOf(item)!;
    assert.ok(title.length > 0 && title.length <= 150, `${title}: fits 150 characters`);
    assert.ok(title.length <= 70, `${title}: the part Google shows carries the whole title`);
    if (Object.hasOwn(TITLE_TEST, product.handle)) {
      // The title test's 15 products open with buyers' words, and the brand attribute carries the brand.
      assert.ok(title.startsWith(`${TITLE_TEST[product.handle]}, `), `${title}: its test title`);
      assert.doesNotMatch(title, /\bA-OK\b/, `${title}: no brand in a test title`);
    } else {
      assert.ok(title.startsWith("A-OK "), `${title}: brand first`);
    }
    const garment = garmentFor(product.productType);
    assert.ok(garment, `${product.productType} has a garment word`);
    assert.match(title, new RegExp(`\\b${garment}\\b`), `${title}: says it is a ${garment}`);
    for (const other of GARMENT_BY_TYPE.map(([, word]) => word).filter((word) => word !== garment)) {
      assert.doesNotMatch(title, new RegExp(`\\b${other}\\b`), `${title}: names no other garment`);
    }
    assert.ok(title.endsWith(`, ${item.color}`), `${title}: ends with its colour`);
    assert.notEqual(title, title.toUpperCase(), `${title}: not all caps`);
    assert.doesNotMatch(title, /[|!]/, `${title}: no pipes or exclamation marks`);
    assert.doesNotMatch(title, /\b(sale|free|shipping|discount|off|deal|cheap|best|buy)\b|%/i, `${title}: nothing promotional`);
    assert.doesNotMatch(title, /all-over/i, `${title}: no all-over print claim`);
    // Never a size: the size attribute carries it.
    for (const size of CLOTHING_SIZES) assert.doesNotMatch(title, new RegExp(`(^|[\\s,(])${size}([\\s,)]|$)`), `${title}: names no size`);
    const words = title.toLowerCase().match(/[a-z0-9.-]+/g) ?? [];
    for (const word of words) {
      if (word.length > 3 && !["a-ok"].includes(word)) {
        assert.ok(words.filter((other) => other === word).length <= 2, `${title}: "${word}" is not stuffed`);
      }
    }
  }
  // Every colour and size of a product shares its colour's title; the size attribute tells them apart.
  const byColor = new Map<string, Set<string>>();
  for (const item of items) {
    const groupKey = `${item.itemGroupId}|${item.color}`;
    byColor.set(groupKey, (byColor.get(groupKey) ?? new Set()).add(item.googleTitle));
  }
  for (const [groupKey, titles] of Array.from(byColor)) assert.equal(titles.size, 1, `${groupKey}: one title per colour`);
});

test("Google titles come from the catalog's SEO titles", () => {
  const product = (handle: string) => {
    const found = getAllProducts().find((candidate) => candidate.handle === handle);
    assert.ok(found, handle);
    return found;
  };
  const examples: Array<[string, string, string]> = [
    // A product title with a dash and no brand: the SEO title's head and phrase replace it.
    ["hallucination-club-inference-error-edition", "Green", "A-OK Hallucination Club v0.0 T-Shirt, Inference Error, Green"],
    // An adult tee with a baby-ape graphic says "Adult", so it doesn't read as a baby's shirt.
    ["a-ok-baby-ape-little-operator", "White", "A-OK Little Operator Adult T-Shirt, Baby Ape Graphic, White"],
    ["a-ok-the-typewriter", "Black", "A-OK Hallucinated Keystrokes T-Shirt, Typewriter AI Satire, Black"],
    // The brand last in the SEO title: its other part is the head.
    ["a-ok-long-context-tee", "Navy", "A-OK Long Context T-Shirt for People Who Work With LLMs, Navy"],
    ["a-ok-blueprint-sweatshirt", "Team Royal", "A-OK Blueprint Sweatshirt, Ape Engineering Drawing, Team Royal"],
    ["a-ok-escape-key-hoodie", "Black", "A-OK Escape Key Hoodie, AI Satire, Black"],
    ["a-ok-cap", "Khaki", "A-OK Cap, Embroidered Washed Cotton, Khaki"],
  ];
  // The title the SEO title builds, as the title test's 36 controls get it; a tested product's own is in TITLE_TEST.
  const built = (handle: string, color?: string) => googleTitle({ ...product(handle), handle: `${handle}-control` }, color);
  for (const [handle, color, expected] of examples) assert.equal(built(handle, color), expected, handle);
  assert.match(googleTitle(product("a-ok-baby-ape-little-operator"), "White"), /\bAdult T-Shirt\b/, "the tested baby-ape tee says Adult too");
  // A product sold in one colour only has no colour to add.
  assert.equal(googleTitle(product("a-ok-the-typewriter")), "A-OK Hallucinated Keystrokes T-Shirt, Typewriter AI Satire");
});

test("the title test changes the Google titles of 15 of the feed's products and no other", () => {
  const handles = new Set(items.map((item) => productOf(item)!.handle));
  const tested = Object.keys(TITLE_TEST);
  assert.equal(tested.length, 15);
  for (const handle of tested) assert.ok(handles.has(handle), `${handle}: a product in the feed`);
  // A tested product keeps its control title everywhere but its Google title: the plain title is the catalog's.
  const product = getAllProducts().find((candidate) => candidate.handle === "mixture-of-apes-finetuned-personalities-tee")!;
  assert.equal(googleTitle(product, "Yellow"), "LLM Joke T-Shirt, Mixture of Experts Ape Lineup, Yellow");
  assert.equal(
    googleTitle({ ...product, handle: "not-in-the-test" }, "Yellow"),
    "A-OK Mixture of Apes T-Shirt, Mixture of Experts Satire, Yellow"
  );
  for (const item of items) {
    if (!(Object.hasOwn(TITLE_TEST, productOf(item)!.handle))) assert.ok(item.googleTitle.startsWith("A-OK "), item.googleTitle);
  }
});

test("a product with no usable SEO title gets brand, name, garment and colour", () => {
  const tee = getAllProducts().find((product) => product.productType === "T-Shirts" && /[A-Z]{4}/.test(product.title))!;
  assert.ok(tee, "an all-caps tee title to try");
  const bare = { ...tee, title: "A-OK GLITCHED VECTORS TEE", seo: undefined };
  assert.equal(googleTitle(bare, "Black"), "A-OK Glitched Vectors T-Shirt, Black");
  // An SEO title naming another garment is not trusted.
  const wrong = { ...bare, seo: { title: "A-OK Glitched Vectors Hoodie | Glitch Art" } };
  assert.equal(googleTitle(wrong, "Black"), "A-OK Glitched Vectors T-Shirt, Black");
  // A phrase that is only the brand's name is left out.
  const brandOnly = { ...bare, seo: { title: "A-OK Glitched Vectors Tee | Apes on Keys" } };
  assert.equal(googleTitle(brandOnly, "Black"), "A-OK Glitched Vectors T-Shirt, Black");
  // A subtitle after a dash stays out of the name.
  const dashed = { ...bare, title: "Baby Ape — Little Operator", seo: { title: "" } };
  assert.equal(googleTitle(dashed, "White"), "A-OK Baby Ape T-Shirt, White");
  // A long-sleeve tee keeps "Long Sleeve", which shoppers search for.
  const longSleeve = {
    ...bare,
    productType: "Long Sleeve T-Shirts",
    title: "A-OK Deepfake Long Sleeve Tee",
    seo: { title: "A-OK Deepfake Long Sleeve Tee | AI Satire Ape Graphic" },
  };
  assert.equal(googleTitle(longSleeve, "Black"), "A-OK Deepfake Long Sleeve T-Shirt, AI Satire Ape Graphic, Black");
  assert.equal(googleTitle({ ...longSleeve, seo: undefined }, "Black"), "A-OK Deepfake Long Sleeve T-Shirt, Black");
  const sweatshirt = { ...bare, productType: "Sweatshirts", title: "A-OK Blueprint Sweatshirt", seo: undefined };
  assert.equal(googleTitle(sweatshirt, "Team Royal"), "A-OK Blueprint Sweatshirt, Team Royal");
});

test("the XML gives Google the descriptive title, and the plain title stays for the ChatGPT feed", () => {
  const xml = buildGoogleFeedXml(items);
  for (const item of items.slice(0, 50)) {
    assert.ok(xml.includes(`<g:title>${item.googleTitle.replace(/&/g, "&amp;")}</g:title>`), item.googleTitle);
    const product = productOf(item)!;
    const named = [item.color, item.checkout.size].filter(Boolean).join(", ");
    assert.equal(item.title, `${product.title} (${named})`.slice(0, 150), "the plain title is unchanged");
  }
  assert.equal((xml.match(/<g:title>/g) ?? []).length, items.length);
});

test("a product page opens on the size its address names, as each item's link gives it", () => {
  // Tests can't load the page's .tsx, so read its source: the address's size reaches the size picker as its start.
  const page = readFileSync("app/products/[handle]/page.tsx", "utf8");
  const client = readFileSync("app/products/[handle]/ProductPageClient.tsx", "utf8");
  assert.match(page, /requestedSize=\{typeof searchParams\.size === "string" \? searchParams\.size : undefined\}/);
  assert.match(client, /initialSize=\{requestedSize\}/);
  assert.match(client, /useState<string \| null>\(initialSize \?\? null\)/);
  // A size the colour doesn't sell counts as no choice, so the picker falls back to its default.
  assert.match(client, /const chosenSize = selectedSize && colorSizes\.includes\(selectedSize\) \? selectedSize : null;/);
});

/*
 * The Shopping fence: January's Google Shopping test may run only on the AI-titled shirts, picked in the
 * campaign by custom_label_0 "ai-title". These lists pin which products in today's feed carry it.
 */
const AI_TITLED_HANDLES = [
  "1984-ape",
  "a-ok-auto-compact-tee",
  "a-ok-black-box-tee",
  "a-ok-bubble-hoodie",
  "a-ok-deep-learning-tee",
  "a-ok-deepfake-hoodie",
  "a-ok-deepfake-tee",
  "a-ok-distilled-tee",
  "a-ok-drag-and-drop-tee",
  "a-ok-drift-hoodie",
  "a-ok-drift-tee",
  "a-ok-embodied-tee",
  "a-ok-escape-key-hoodie",
  "a-ok-fine-tuning-tee",
  "a-ok-for-america",
  "a-ok-full-pads-tee",
  "a-ok-inpainting-tee",
  "a-ok-insert-token-tee",
  "a-ok-knowledge-graph-tee",
  "a-ok-local-minimum-tee",
  "a-ok-long-context-tee",
  "a-ok-long-running-tee",
  "a-ok-out-of-distribution-tee",
  "a-ok-recursive-monk-tee",
  "a-ok-refusal-tee",
  "a-ok-resharded-tee",
  "a-ok-runtime-tee",
  "a-ok-shape-mismatch-tee",
  "a-ok-sharded-tee",
  "a-ok-similarity-search-tee",
  "a-ok-singularity-tee",
  "a-ok-sovereign-tee",
  "a-ok-temperature-zero-tee",
  "a-ok-the-typewriter",
  "a-ok-virtual-machine-tee",
  "a-ok-world-model-tee",
  "hallucination-club-2026-edition",
  "hallucination-club-inference-error-edition",
];

/** In the feed without the label: no AI word beyond the design's own name, or none at all. */
const NOT_AI_TITLED_HANDLES = [
  "a-ok-ai-powered-tee",
  "a-ok-all-angles-tee",
  "a-ok-baby-ape-little-operator",
  "a-ok-backprop-tee",
  "a-ok-blueprint-sweatshirt",
  "a-ok-flops-tee",
  "a-ok-key-rotation-tee",
  "a-ok-march-of-the-agents-tee",
  "a-ok-mechanical-tee",
  "a-ok-neural-net-tee",
  "a-ok-pinned-tee",
  "a-ok-scaled-up-tee",
  "a-ok-self-replicating-tee",
  "a-ok-serverless-tee",
  "a-ok-transformer-unit-exploded-view-tee",
  "a-ok-voice-mode-tee",
  "ape-ocalypse-drip-dress-for-the-unknown",
  "mixture-of-apes-finetuned-personalities-tee",
  "same-vibes-but-more",
];

const handleOfGroup = new Map(getAllProducts().map((product) => [product.id.split("/").pop(), product.handle]));
const handlesWhere = (keep: (item: GoogleFeedItem) => boolean) =>
  Array.from(new Set(items.filter(keep).map((item) => handleOfGroup.get(item.itemGroupId)))).sort();

test("custom_label_0 \"ai-title\" goes to exactly the AI-titled products in the feed", () => {
  assert.deepEqual(handlesWhere((item) => item.customLabel0 === AI_TITLE_LABEL), AI_TITLED_HANDLES);
  assert.deepEqual(handlesWhere((item) => item.customLabel0 === undefined), NOT_AI_TITLED_HANDLES);
  assert.ok(items.every((item) => item.customLabel0 === undefined || item.customLabel0 === AI_TITLE_LABEL));
});

test("a labelled product carries the label on every colour and size, and the label follows isAiTitled", () => {
  for (const product of listedForAgents(getAllProducts())) {
    const own = items.filter((item) => item.itemGroupId === product.id.split("/").pop());
    const expected = isAiTitled(product) ? AI_TITLE_LABEL : undefined;
    for (const item of own) assert.equal(item.customLabel0, expected, `${product.handle} ${item.id}`);
  }
  // Colours and products shown only in drawn mockups, listed for ChatGPT, follow the same rule.
  const productOfGroup = new Map(getAllProducts().map((product) => [product.id.split("/").pop(), product]));
  for (const item of withMockups) {
    const product = productOfGroup.get(item.itemGroupId);
    assert.ok(product, item.id);
    assert.equal(item.customLabel0 === AI_TITLE_LABEL, isAiTitled(product), `${product.handle} ${item.id}`);
  }
});

test("the products January's budget names as having no AI word in their search titles stay unlabelled", () => {
  // Some are off the shop now (archived); the rule is checked on the catalog's own titles all the same.
  const raw = (productCatalog as { products: { edges: Array<{ node: SimpleProduct }> } }).products.edges.map(({ node }) => node);
  const named = [
    "a-ok-cap",
    "a-ok-this-ape-is-not-okay",
    "12MM MONKEYS TEE",
    "A-OK MULTI-MODAL OCTO MAYHEM TEE",
    "same-vibes-but-more",
    "a-ok-march-of-the-agents-tee",
    "a-ok-all-angles-tee",
    "a-ok-transformer-unit-exploded-view-tee",
    "a-ok-baby-ape-little-operator",
    "a-ok-blueprint-sweatshirt",
    "a-ok-scaled-up-tee",
    "a-ok-voice-mode-tee",
    "a-ok-flops-tee",
    "a-ok-pinned-tee",
    "a-ok-mechanical-tee",
    "a-ok-serverless-tee",
  ];
  for (const key of named) {
    const product = raw.find((node) => node.handle === key || node.title === key);
    assert.ok(product, key);
    assert.equal(isAiTitled(product), false, key);
  }
});

test("the AI word must be in the search title beyond the design's name", () => {
  const product = (title: string, seo?: string) => ({ title, seo: seo === undefined ? undefined : { title: seo } }) as SimpleProduct;
  assert.equal(isAiTitled(product("A-OK Drift Hoodie", "A-OK Drift Hoodie | Model Drift Ape Hoodie")), true);
  assert.equal(isAiTitled(product("A-OK Long Context Tee", "Long Context T-Shirt for People Who Work With LLMs | A-OK")), true);
  assert.equal(isAiTitled(product("A-OK Recursive Monk Hoodie", "A-OK Recursive Monk Hoodie | Meditating Agent Apes")), true);
  assert.equal(isAiTitled(product("A-OK Escape Key Hoodie", "A-OK Escape Key Hoodie | Apes on Keys AI Satire")), true);
  assert.equal(isAiTitled(product("A-OK March of the Agents Tee", "A-OK March of the Agents Tee | Ape Drum Line Graphic")), false);
  assert.equal(isAiTitled(product("A-OK AI-Powered Tee", "A-OK AI-Powered Tee | Ape Behind the Robot Mask")), false);
  assert.equal(isAiTitled(product("A-OK Apes on Keys Tee", "A-OK Apes on Keys Tee | Ape Graphic")), false);
  assert.equal(isAiTitled(product("A-OK AI Tee")), false);
  // Whole words only: "aim" and "maintain" don't count.
  assert.equal(isAiTitled(product("A-OK Tee", "A-OK Tee | Aim to Maintain Graphic")), false);
});

test("the XML gives custom_label_0 to the labelled items alone, and the ChatGPT feed carries no label", () => {
  const xml = buildGoogleFeedXml(items);
  const blocks = xml.split("<item>").slice(1);
  assert.equal(blocks.length, items.length);
  blocks.forEach((block, index) => {
    const label = items[index].customLabel0;
    assert.equal(block.includes(`<g:custom_label_0>${AI_TITLE_LABEL}</g:custom_label_0>`), label === AI_TITLE_LABEL, items[index].id);
  });
  assert.equal(xml.match(/<g:custom_label_0>/g)?.length, items.filter((item) => item.customLabel0).length);
  assert.doesNotMatch(xml, /custom_label_[1-4]/);
  for (const row of chatGptFeedRows()) assert.ok(!Object.keys(row).some((key) => /label/i.test(key)), row.item_id);
});

/*
 * Descriptions, material and pattern: Merchant Center asks Shirts & Tops to name colour, pattern and material
 * in the description, and found none in colour lists or blank model numbers (16 December 2026).
 */

const variantOf = (item: GoogleFeedItem) =>
  productOf(item)!.variants.edges.find(({ node }) => node.id === item.checkout.variantId)!.node;
const printedGarment = (item: GoogleFeedItem) => /t-?shirt|hoodie|sweatshirt/i.test(productOf(item)!.productType);

test("every tee, hoodie and sweatshirt's Google description opens with its own colour, fabric and pattern", () => {
  for (const item of withMockups) {
    const fabric = fabricOf(variantOf(item).sku);
    assert.ok(item.googleDescription.length <= 5000 && !/<[^>]+>/.test(item.googleDescription), item.id);
    assert.doesNotMatch(item.googleDescription, /\b(ship|deliver)\w*/i, item.title);
    if (!printedGarment(item)) {
      assert.equal(item.googleDescription, item.description, `${item.title}: the cap keeps the catalog's words`);
      continue;
    }
    // The item's own colour, first, and the catalog's words on the design after the sentence.
    assert.ok(item.googleDescription.startsWith(`${item.color} unisex `), `${item.title}: ${item.googleDescription}`);
    assert.ok(item.googleDescription.endsWith(` ${item.description}`), item.title);
    const lead = item.googleDescription.slice(0, item.googleDescription.length - item.description.length - 1);
    assert.match(lead, new RegExp(`\\b(T-shirt|hoodie|sweatshirt)\\b.*\\bwith a ${GRAPHIC_PRINT}\\.$`), item.title);
    if (fabric?.colorType === "solid") {
      assert.ok(lead.includes(` in ${fabric.words} (${fabric.weight}), a solid color with a `), `${item.title}: ${lead}`);
      assert.doesNotMatch(lead, /heather/i, item.title);
    } else if (fabric) {
      // A heather: its fabric, called a heather, and never "solid".
      assert.ok(lead.includes(` in ${fabric.words} (${fabric.weight}), a heather color with a `), `${item.title}: ${lead}`);
      assert.doesNotMatch(lead, /solid/i, item.title);
    } else {
      // No fabric on record: no fabric words, and never "solid".
      assert.doesNotMatch(lead, /cotton|polyester|solid|oz/i, item.title);
    }
  }
});

test("material comes from the fabric record of the item's own Printful variant; pattern is on every printed garment", () => {
  for (const item of withMockups) {
    const fabric = fabricOf(variantOf(item).sku);
    assert.equal(item.material, printedGarment(item) ? fabric?.material : undefined, item.title);
    assert.equal(item.pattern, printedGarment(item) ? GRAPHIC_PRINT : undefined, item.title);
  }
  // Every item in Google's feed is a printed garment today, and every colour has its maker's fabric.
  assert.ok(items.every(printedGarment));
  for (const item of items) assert.ok(item.material, `${productOf(item)!.handle} ${item.color} has no fabric on record`);
  const tee = items.find((item) => variantOf(item).sku === "printful-4016")!;
  assert.equal(tee.material, "cotton");
  assert.match(tee.googleDescription, /^Black unisex T-shirt in 100% Airlume combed and ring-spun cotton \(4\.2 oz\), a solid color with a graphic print\. /);
  const hoodie = items.find((item) => variantOf(item).sku === "printful-5530")!;
  assert.equal(hoodie.material, "cotton/polyester");
  assert.match(hoodie.googleDescription, /^Black unisex hoodie in 50% cotton, 50% polyester \(8 oz\), a solid color with a graphic print\. /);
  // Heather Dust (the shop's Oat) on the 3001 and Sport Grey (the shop's Gray) on the 18500: heathers, never "solid".
  const oat = items.find((item) => variantOf(item).sku === "printful-10360")!;
  assert.equal(oat.color, "Oat");
  assert.equal(oat.material, "cotton/polyester");
  assert.match(oat.googleDescription, /^Oat unisex T-shirt in 52% Airlume combed and ring-spun cotton, 48% polyester \(4\.2 oz\), a heather color with a graphic print\. /);
  const gray = items.find((item) => variantOf(item).sku === "printful-5610")!;
  assert.equal(gray.color, "Gray");
  assert.equal(gray.material, "cotton/polyester");
  assert.match(gray.googleDescription, /^Gray unisex hoodie in 50% cotton, 50% polyester \(8 oz\), a heather color with a graphic print\. /);
  // Every printed item with a fabric on record names its kind of colour.
  for (const item of items) assert.match(item.googleDescription, /, a (solid|heather) color with a graphic print\. /, item.title);
});

test("fabricOf reads Printful variants, and covers only the colours on record", () => {
  assert.equal(fabricOf("printful-4016")?.material, "cotton");
  assert.equal(fabricOf("printful-4016")?.colorType, "solid");
  assert.equal(fabricOf("printful-5530")?.colorType, "solid");
  assert.equal(fabricOf("printful-16870")?.material, "cotton/polyester");
  assert.equal(fabricOf("printful-10360")?.material, "cotton/polyester");
  assert.equal(fabricOf("printful-10360")?.colorType, "heather");
  assert.equal(fabricOf("printful-5610")?.weight, "8 oz");
  assert.equal(fabricOf("printful-5610")?.colorType, "heather");
  for (const sku of ["printful-24365", "printful-9561", "4016", "", null, undefined]) {
    assert.equal(fabricOf(sku), undefined, String(sku));
  }
  const ids = Object.values(FABRICS).flatMap(({ colors }) => Object.values(colors).flat());
  assert.equal(new Set(ids).size, ids.length, "each Printful variant is listed once");
});

test("the XML gives Google the new description, material and pattern; the ChatGPT feed keeps the catalog's description", () => {
  const xml = buildGoogleFeedXml(items);
  const blocks = xml.split("<item>").slice(1);
  assert.equal(blocks.length, items.length);
  const escaped = (value: string) =>
    value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
  blocks.forEach((block, index) => {
    const item = items[index];
    assert.ok(block.includes(`<g:description>${escaped(item.googleDescription)}</g:description>`), item.id);
    assert.equal(block.includes("<g:material>"), !!item.material, item.id);
    if (item.material) assert.ok(block.includes(`<g:material>${item.material}</g:material>`), item.id);
    assert.ok(block.includes(`<g:pattern>${GRAPHIC_PRINT}</g:pattern>`), item.id);
  });
  const rows = chatGptFeedRows();
  const byId = new Map(withMockups.map((item) => [item.id, item]));
  for (const row of rows) {
    const item = byId.get(row.item_id);
    if (item) assert.equal(row.description, item.description, row.item_id);
    assert.ok(!Object.keys(row).some((key) => /material|pattern/i.test(key)), row.item_id);
  }
});

const printFilesDir = process.env.PRINT_FILES_DIR?.trim();

test(
  "each variant in the fabric record is that Printful colour on that blank, by the print-files archive",
  { skip: printFilesDir ? false : "set PRINT_FILES_DIR to a checkout of the print-files archive on main" },
  () => {
    const blankOf = { bc3001: 71, bc3001Heather: 71, gildan18500: 146, gildan18500SportGrey: 146, gildan18000: 145 } as const;
    const seen = new Map<number, string>();
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (entry.name.endsWith("-product.json")) {
          const record = JSON.parse(readFileSync(path, "utf8")) as {
            blank?: { printful?: number };
            colors?: Array<{ color: string; printfulColor?: string }>;
            variants?: Record<string, string | null>;
          };
          for (const [key, id] of Object.entries(record.variants ?? {})) {
            if (!id) continue;
            // Keys are "Color / Size" or "Size / Color".
            const color = record.colors?.find((c) => key.split(" / ").includes(c.color))?.printfulColor;
            if (color) seen.set(Number(id), `${record.blank?.printful}:${color}`);
          }
        }
      }
    };
    walk(join(printFilesDir!, "merch"));
    let checked = 0;
    for (const [garment, { colors }] of Object.entries(FABRICS)) {
      for (const [color, ids] of Object.entries(colors)) {
        for (const id of ids) {
          const found = seen.get(id);
          if (found === undefined) continue; // A size no product sells (White XS) has no record.
          assert.equal(found, `${blankOf[garment as keyof typeof blankOf]}:${color}`, `Printful variant ${id}`);
          checked++;
        }
      }
    }
    // Every variant behind a feed item is in the archive, with its fabric's colour.
    for (const item of items) {
      const id = Number(variantOf(item).sku?.replace("printful-", ""));
      assert.ok(seen.has(id), `${item.title}: Printful variant ${id} is in the archive`);
    }
    assert.ok(checked > 100, `${checked} variants checked`);
  }
);

test("every item carries none or 2 to 3 product highlights and at most one product detail, within Google's limits", () => {
  assert.ok(items.length > 0);
  for (const item of items) {
    const highlights = item.productHighlights;
    // Google turns away an item with one highlight.
    assert.ok(highlights.length === 0 || (highlights.length >= HIGHLIGHTS_MIN && highlights.length <= 3), `${item.title}: ${highlights.length} highlights`);
    assert.equal(new Set(highlights).size, highlights.length, `${item.title}: no highlight repeats`);
    for (const highlight of highlights) {
      assert.ok(highlight.trim().length > 0, `${item.title}: an empty highlight`);
      assert.ok(highlight.length <= HIGHLIGHT_MAX, `${item.title}: "${highlight}" is over ${HIGHLIGHT_MAX} characters`);
    }
    assert.ok(item.productDetails.length <= 1, `${item.title}: ${item.productDetails.length} details`);
    for (const { section, name, value } of item.productDetails) {
      for (const part of [section, name]) {
        assert.ok(part.trim().length > 0 && part.length <= DETAIL_NAME_MAX, `${item.title}: detail part "${part}"`);
      }
      assert.ok(value.trim().length > 0 && value.length <= DETAIL_VALUE_MAX, `${item.title}: ${name} has value "${value}"`);
    }
  }
  // Every item in today's feed has a maker on a labour list and is made to order, so every one has highlights.
  assert.ok(items.every((item) => item.productHighlights.length >= HIGHLIGHTS_MIN));
});

test("highlights and details state only the item's own recorded fit, garment and maker, and no price or delivery", () => {
  const promise = /\$|\d+(\.\d+)?\s*USD|\b(ship|ships|shipping|deliver|delivery|free|sale|price|days?|weeks?|fast|best|cheap)\b/i;
  for (const item of items) {
    const product = productOf(item)!;
    const garment = garmentKeyOf(product);
    assert.ok(garment, `${item.title}: its garment is on record`);
    assert.deepEqual(item.productHighlights, googleHighlights(garment, item.googleDescription), `${item.title}: highlights`);
    assert.deepEqual(item.productDetails, googleDetails(garment, item.googleDescription), `${item.title}: details`);
    const said = [...item.productHighlights, ...item.productDetails.map((detail) => detail.value)].join(" | ");
    assert.doesNotMatch(said, promise, `${item.title}: ${said}`);
    // The fabric is in the description and the material attribute only.
    const fabric = fabricOf(variantOf(item).sku);
    if (fabric) assert.ok(!said.includes(fabric.words) && !said.includes(fabric.weight), `${item.title}: fabric repeated: ${said}`);
    // The labour group is the one the product page's "Who makes it?" answer names for this garment's maker.
    const maker = MAKERS[garment!];
    assert.ok(maker, `${item.title}: a listed maker`);
    assert.ok(item.productHighlights.includes(`Made by a maker on the ${maker!.group}'s list`), `${item.title}: maker highlight`);
    // The garment detail, where there is one, is the garment record's own name.
    for (const detail of item.productDetails) assert.deepEqual(detail, { section: "General", name: "Garment", value: GARMENTS[garment!].name });
  }
});

test("nothing is said twice: no highlight or detail repeats what the item's description says", () => {
  const norm = (text: string) => text.toLowerCase().replace(/-/g, " ");
  for (const item of items) {
    const description = norm(item.googleDescription);
    for (const highlight of item.productHighlights) assert.ok(!description.includes(norm(highlight)), `${item.title}: "${highlight}" is in its description`);
    for (const { value } of item.productDetails) {
      assert.ok(!description.includes(norm(value.replace(/ (tee|hoodie|crewneck sweatshirt)$/, ""))), `${item.title}: "${value}" is in its description`);
    }
    // "Unisex" opens every description and is the gender attribute, so no highlight says it.
    assert.ok(!item.productHighlights.some((highlight) => /unisex/i.test(highlight)), item.title);
  }
  // A description that names the fit or the garment drops that highlight or detail; one that doesn't keeps it.
  const plain = "Black unisex T-shirt in 100% Airlume combed and ring-spun cotton (4.2 oz), a solid color with a graphic print. A drawing.";
  assert.deepEqual(googleHighlights("bc3001", plain), ["Regular fit", "Printed to order", "Made by a maker on the Fair Labor Association's list"]);
  assert.deepEqual(googleDetails("bc3001", plain), [{ section: "General", name: "Garment", value: "Bella + Canvas 3001 tee" }]);
  const named = `${plain} It comes on a regular-fit Bella + Canvas 3001 Unisex Staple T-Shirt.`;
  assert.deepEqual(googleHighlights("bc3001", named), ["Printed to order", "Made by a maker on the Fair Labor Association's list"]);
  assert.deepEqual(googleDetails("bc3001", named), []);
  assert.deepEqual(googleDetails("gildan18500", "Printed on the front of a Gildan 18500 Heavy Blend hoodie."), []);
});

test("a fact the records don't give is left out, not guessed, and one highlight alone is never sent", () => {
  // The Chaser hoodie (not in today's feed): its fit, how it is made, and its maker's labour group.
  assert.deepEqual(googleHighlights("chaser", ""), ["Relaxed fit", "Printed to order", "Made by a maker on Fair Wear's list"]);
  assert.deepEqual(googleDetails("chaser", ""), [{ section: "General", name: "Garment", value: "Stanley/Stella Chaser hoodie" }]);
  // The cap is one size with no fit on record: how it is made, and its maker's labour group.
  assert.deepEqual(googleHighlights("ccCap", ""), ["Embroidered to order", "Made by a maker on the Fair Labor Association's list"]);
  // A garment with no maker on a labour list (never in the feed) gets no maker fact; none at all with no garment.
  assert.ok(!googleHighlights("m2480", "").some((highlight) => highlight.startsWith("Made by")));
  assert.deepEqual(googleHighlights(null, ""), []);
  assert.deepEqual(googleDetails(null, ""), []);
  // Where the description leaves only one highlight, none is sent, as Google turns away an item with one.
  assert.deepEqual(googleHighlights("ccCap", "Embroidered to order."), []);
});

test("the XML gives Google every highlight and detail, escaped; the ChatGPT feed takes neither", () => {
  const xml = buildGoogleFeedXml(items);
  const highlightTags = xml.match(/<g:product_highlight>[^<]+<\/g:product_highlight>/g) ?? [];
  assert.equal(highlightTags.length, items.reduce((sum, item) => sum + item.productHighlights.length, 0));
  const detailTags =
    xml.match(
      /<g:product_detail><g:section_name>[^<]+<\/g:section_name><g:attribute_name>[^<]+<\/g:attribute_name><g:attribute_value>[^<]+<\/g:attribute_value><\/g:product_detail>/g
    ) ?? [];
  assert.equal(detailTags.length, items.reduce((sum, item) => sum + item.productDetails.length, 0));
  // A US feed: "labor", never the British "labour".
  assert.doesNotMatch(xml, /labour/i);
  for (const row of chatGptFeedRows(withMockups)) {
    assert.ok(!JSON.stringify(row).includes("Fair Labor Association's list"), "no highlight in the ChatGPT feed");
  }
});
