import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { getAgentProducts, getAllProducts, getFeaturedProducts, getProductByHandle, findCatalogVariant } from "@/app/lib/catalog";
import { buildAgentsGuide } from "@/app/lib/agents-page";
import { expressCostLine } from "@/app/lib/delivery-time";
import { buildLlmsTxt, buildProductMarkdown } from "@/app/lib/agent-docs";
import { AGENT_SHIRTS_GROUPS } from "@/app/lib/agent-shirts";
import { DATA_SCIENTISTS_GROUPS } from "@/app/lib/data-scientist-gifts";
import { GIFT_GUIDE_GROUPS } from "@/app/lib/gift-guide";
import { buildGoogleFeedXml } from "@/app/lib/google-feed";
import { pickGoesWith, pickGoesWithCart } from "@/app/lib/goes-with";
import { imageSitemapXml, productImageEntries } from "@/app/lib/image-sitemap";
import { LLM_SHIRTS_GROUPS } from "@/app/lib/llm-shirts";
import { generateProductFeed } from "@/app/lib/product-feed";
import { priceStoreCart } from "@/app/lib/store-checkout";
import { TOPIC_PAGES, topicPageSections } from "@/app/lib/topic-pages";
import { topicLinksFor } from "@/app/lib/topic-links";
import { offSaleProductPath } from "@/app/products/categories";
import sitemap from "@/app/sitemap";
import { GET as storefront } from "@/app/api/storefront/route";
import { POST as catalogCheckout } from "@/app/api/catalog/checkout/route";
import { POST as agentCheckout } from "@/app/api/acp/checkout/route";
import { POST as mppPurchase } from "@/app/api/mpp/purchase/route";

/*
 * The Fuzzy Spectrum sweatshirt has no usable print file (only 800 px product photos; the owner's original
 * art is asked for), and its blank, the Cotton Heritage M2480, is from no maker on a labour list. A paid order
 * could be neither printed in time nor made fair, so it is off sale until its original art and a fair-made
 * blank are in: archived in product-catalog.json, its record, photos, Stripe prices and rules (sizes, no
 * express, US only) kept.
 *
 * To bring it back, delete its `"archived": true` (or revert the pull request that added it, which also
 * puts back its express sentence and its saved shop outputs), and delete this test.
 */

const HANDLE = "a-ok-fuzzy-spectrum-sweatshirt";

const post = (url: string, body: unknown) =>
  new NextRequest(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

const quietly = async <T>(run: () => Promise<T>) => {
  const { log, warn, error } = console;
  console.log = console.warn = console.error = () => {};
  try {
    return await run();
  } finally {
    Object.assign(console, { log, warn, error });
  }
};

test("the Fuzzy Spectrum sweatshirt is archived, its record kept", () => {
  const kept = getProductByHandle(HANDLE, { includeArchived: true });
  assert.ok(kept, "its record still resolves when asked for archived ones");
  assert.equal(kept.archived, true);
  assert.equal(getProductByHandle(HANDLE), null, "no product page");
  // Its old address goes, for good, to the hoodies and sweatshirts on sale, not a not-found page.
  assert.equal(offSaleProductPath(kept.productType, kept.tags), "/products?category=hoodies");
});

test("it is in no list a shopper, a search engine or an agent reads", async () => {
  const shop = getAllProducts();
  const has = (handles: readonly string[]) => handles.includes(HANDLE);
  assert.ok(!has(shop.map((p) => p.handle)), "the shop");
  assert.ok(!has(getAgentProducts().map((p) => p.handle)), "the agents' feeds");
  assert.ok(!has(getFeaturedProducts().map((p) => p.handle)), "the home page");
  const storefrontHandles = ((await (await storefront()).json()) as { products: Array<{ handle: string }> }).products.map((p) => p.handle);
  assert.ok(!has(storefrontHandles), "the storefront the in-page agent reads");

  // The topic pages, gift guide and the other pages built from picks.
  for (const page of TOPIC_PAGES) {
    assert.ok(!has(topicPageSections(page).flatMap((section) => section.items.map((item) => item.product.handle))), page.name);
    assert.ok(!has(page.groups.flatMap((group) => group.picks.map((pick) => pick.handle))), `${page.name}'s picks`);
  }
  for (const groups of [GIFT_GUIDE_GROUPS, AGENT_SHIRTS_GROUPS, DATA_SCIENTISTS_GROUPS, LLM_SHIRTS_GROUPS]) {
    assert.ok(!has(groups.flatMap((group) => group.picks.map((pick) => pick.handle))));
  }
  assert.deepEqual(topicLinksFor(HANDLE), []);

  // No "Goes with" pick on a product page or in the cart.
  for (const product of shop) {
    assert.ok(!has(pickGoesWith(product, shop).map((pick) => pick.product.handle)), `${product.handle}'s page`);
    assert.ok(!has(pickGoesWithCart([product], shop).map((pick) => pick.product.handle)), `${product.handle} in a cart`);
  }

  // Search engines: the sitemap, the image sitemap, the Google feed and the product feed.
  assert.ok(!sitemap().some((entry) => entry.url.includes(HANDLE)), "sitemap");
  assert.ok(!imageSitemapXml(productImageEntries()).includes(HANDLE), "image sitemap");
  assert.ok(!buildGoogleFeedXml().includes(HANDLE), "Google feed");
  assert.ok(!(await generateProductFeed()).some((item) => JSON.stringify(item).includes(HANDLE)), "product feed");

  // Agents: llms.txt, the agents guide, and the product's own Markdown page (and with it its structured data).
  assert.ok(!buildLlmsTxt().includes(HANDLE), "llms.txt");
  assert.ok(!buildAgentsGuide(new Date("2026-12-14T12:00:00Z")).includes(HANDLE), "agents guide");
  assert.equal(buildProductMarkdown(HANDLE), null, "its Markdown page");

  // The README's shop window.
  assert.ok(!readFileSync("README.md", "utf8").includes(HANDLE), "README");

  // The express sentence on the shipping page, the Terms and llms.txt names only what is on sale.
  assert.doesNotMatch(expressCostLine(), /Fuzzy Spectrum/);
});

test("a cart saved before it came off sale is refused at every checkout, by name", async () => {
  const kept = getProductByHandle(HANDLE, { includeArchived: true })!;
  const variant = kept.variants.edges.find(({ node }) => node.availableForSale)!.node;
  assert.equal(findCatalogVariant(variant.id)?.product.handle, HANDLE, "past orders still find it");
  const line = { handle: HANDLE, variantId: variant.id, quantity: 1, size: "M", color: "Khaki" };

  const priced = priceStoreCart([line]);
  assert.ok("error" in priced);
  assert.equal(priced.error, `${kept.title} is no longer available. Remove it from your cart.`);

  const saved = { key: process.env.STRIPE_SECRET_KEY, net: process.env.STRIPE_NETWORK_ID };
  try {
    delete process.env.STRIPE_SECRET_KEY;
    const store = await quietly(() => catalogCheckout(post("https://a-ok.ai/api/catalog/checkout", { items: [line], dry_run: true })));
    assert.equal(store.status, 400);
    assert.equal((await store.json()).error, priced.error);
    const agent = await quietly(() => agentCheckout(post("https://a-ok.ai/api/acp/checkout", { cart: { items: [line] }, dry_run: true })));
    assert.equal(agent.status, 400);

    process.env.STRIPE_SECRET_KEY = "sk_test_fuzzy_spectrum";
    process.env.STRIPE_NETWORK_ID = "net_fuzzy_spectrum";
    const machine = await quietly(() =>
      mppPurchase(
        post("https://a-ok.ai/api/mpp/purchase", {
          items: [line],
          shipping: { name: "Test Buyer", address: { line1: "1 Test St", city: "Testville", state: "CA", postal_code: "94110", country: "US" } },
        })
      )
    );
    assert.equal(machine.status, 404);
  } finally {
    if (saved.key === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = saved.key;
    if (saved.net === undefined) delete process.env.STRIPE_NETWORK_ID;
    else process.env.STRIPE_NETWORK_ID = saved.net;
  }
});
