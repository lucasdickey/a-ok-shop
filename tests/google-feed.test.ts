import { test } from "node:test";
import assert from "node:assert/strict";
import productCatalog from "../product-catalog.json";
import { AGENT_ONLY_TAG, getAllProducts, getAgentProducts } from "@/app/lib/catalog";
import { listedForAgents } from "@/app/lib/fair-made";
import { buildGoogleFeedXml, googleFeedItems, ONE_SIZE, type GoogleFeedItem } from "@/app/lib/google-feed";
import { FLAT_SHIPPING_CENTS, FREE_SHIPPING_THRESHOLD_CENTS } from "@/app/lib/shipping";
import { CLOTHING_SIZES, isClothing } from "@/app/lib/sizes";
import { quoteStoreCheckout } from "@/app/lib/store-checkout";
import { GET as googleFeed } from "@/app/api/feed/google.xml/route";

/*
 * The Google Shopping feed must be exactly what a US shopper can buy: every colour and size checkout
 * accepts, at checkout's price and shipping, and nothing it refuses. Checkout itself (a dry-run
 * quote) is the judge here, not the feed's own helpers.
 */

const items = googleFeedItems();
const cents = (price: string) => Math.round(parseFloat(price) * 100);
const key = (handle: string, color: string | undefined, size: string | undefined) => `${handle}|${color ?? ""}|${size ?? ""}`;

type Option = { name: string; value: string };
const optionOf = (node: { selectedOptions?: Option[] | null }, name: string) =>
  node.selectedOptions?.find((option) => option.name.toLowerCase() === name)?.value;

/** The product each item was cut from, by its checkout variant. */
const productOf = (item: GoogleFeedItem) =>
  getAgentProducts().find((product) => product.variants.edges.some(({ node }) => node.id === item.checkout.variantId));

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
  for (const product of listedForAgents(getAllProducts())) {
    const nodes = product.variants.edges.map(({ node }) => node);
    const colors = Array.from(new Set(nodes.map((node) => optionOf(node, "color"))));
    for (const color of colors) {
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
  assert.equal(listedHandles.size, fair.size, "every fair-made product on sale has items");
});

test("each item carries Google's apparel attributes within Google's limits", () => {
  const ids = new Set<string>();
  for (const item of items) {
    assert.ok(!ids.has(item.id), `id ${item.id} is unique`);
    ids.add(item.id);
    assert.ok(item.id.length <= 50, `id ${item.id} fits 50 characters`);
    assert.ok(item.title.length <= 150 && item.description.length > 0 && item.description.length <= 5000);
    assert.ok(!/<[^>]+>/.test(item.description), `${item.title}: description is plain text`);
    assert.match(item.link, /^https?:\/\/[^/]+\/products\/[a-z0-9-]+(\?color=[^&]+)?$/);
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
    const photo = product.images.edges.find(({ node }) => node.color === item.color && !node.presentation);
    if (photo) assert.ok(item.imageLink.endsWith(photo.node.url), `${item.title}: photo in its colour`);
    assert.ok(item.link.includes(`/products/${product.handle}?color=${encodeURIComponent(item.color!)}`));
    assert.equal(item.itemGroupId, product.id.split("/").pop());
  }
});

test("the cap is listed in one size, as a hat", () => {
  const caps = items.filter((item) => productOf(item)?.handle === "a-ok-cap");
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
  const xml = buildGoogleFeedXml([{ ...first, title: `Tee <"Q&A"> 'x'`, description: "A & B" }]);
  assert.ok(xml.includes("<g:title>Tee &lt;&quot;Q&amp;A&quot;&gt; &apos;x&apos;</g:title>"));
  assert.ok(xml.includes("<g:description>A &amp; B</g:description>"));
});
