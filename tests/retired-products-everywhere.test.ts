import { test } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { getProductByHandle, type SimpleProduct } from "@/app/lib/catalog";
import { buildChatGptFeedJsonl } from "@/app/lib/chatgpt-feed";
import { orderedProducts, pickForOrder } from "@/app/lib/order-picks";
import { GET as catalogList } from "@/app/api/catalog/route";
import { GET as catalogOne } from "@/app/api/catalog/[handle]/route";
import { GET as acpCatalog } from "@/app/api/acp/catalog/route";
import { GET as mppCatalog } from "@/app/api/mpp/catalog/route";
import { GET as mppProducts } from "@/app/api/mpp/products/route";
import { GET as chatGptFeed } from "@/app/api/feed/chatgpt.jsonl/route";
import { GET as productsFeed } from "@/app/api/feed/products.json/route";
import { GET as googleFeed } from "@/app/api/feed/google.xml/route";
import { GET as microsoftFeed } from "@/app/api/feed/microsoft.xml/route";
import { GET as imageSitemap } from "@/app/sitemap-images.xml/route";
import { GET as llmsTxt } from "@/app/llms.txt/route";
import { GET as agentsMd } from "@/app/agents.md/route";
import { GET as indexMd } from "@/app/index.md/route";
import { GET as productMd, generateStaticParams as productMdParams } from "@/app/md/products/[handle]/route";
import { GET as goesWith } from "@/app/api/goes-with/route";
import { GET as freeShippingPick } from "@/app/api/free-shipping-pick/route";
import { GET as capOffer } from "@/app/api/cap-offer/route";
import { POST as monthlyDealsCheckout } from "@/app/api/monthly-deals/create-checkout-session/route";

/*
 * The owner asked, on 14 December 2026, for the Operator Turnaround hoodie and the Fuzzy Spectrum
 * sweatshirt to be removed from inventory and made unavailable: neither has original art at print size,
 * so each order had to be placed at Printful by hand. Both are archived in product-catalog.json (their
 * own tests, operator-turnaround-off-sale and fuzzy-spectrum-off-sale, cover the shop's lists, the
 * topic pages, the sitemaps, llms.txt, the agents guide and the store, agent and machine checkouts).
 *
 * This test reads every other address the shop serves products from, by its route, and finds neither:
 * the agent catalogs, the ChatGPT, Google and product feeds, the image sitemap, the Markdown pages,
 * the cart's "goes with" and free-shipping picks, the order thank-you picks, the cap offer, and the
 * monthly-deals checkout, which must refuse an old cart line before it reaches Stripe.
 */

const RETIRED = ["a-ok-operator-turnaround-hoodie", "a-ok-fuzzy-spectrum-sweatshirt"] as const;
const NAMES = /operator turnaround|fuzzy spectrum/i;

const get = (url: string) => new NextRequest(url);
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

const retired = (handle: string): SimpleProduct => {
  const product = getProductByHandle(handle, { includeArchived: true });
  assert.ok(product, `${handle}'s record is kept`);
  assert.equal(product.archived, true, `${handle} is archived`);
  return product;
};

/** A variant id of the retired product that was on sale before it was archived. */
const oldVariantId = (handle: string) => retired(handle).variants.edges.find(({ node }) => node.availableForSale)!.node.id;

const assertNeither = (text: string, where: string) => {
  for (const handle of RETIRED) assert.ok(!text.includes(handle), `${handle} in ${where}`);
  assert.doesNotMatch(text, NAMES, where);
};

test("both are archived, their records kept for past orders", () => {
  for (const handle of RETIRED) {
    retired(handle);
    assert.equal(getProductByHandle(handle), null, `${handle} has no product`);
  }
});

test("no agent catalog, feed, sitemap or Markdown page lists either", async () => {
  const reads: Array<[string, () => Promise<Response> | Response]> = [
    ["/api/catalog", () => catalogList(get("https://a-ok.ai/api/catalog"))],
    ["/api/catalog?category=hoodies", () => catalogList(get("https://a-ok.ai/api/catalog?category=hoodies"))],
    ["/api/acp/catalog", () => acpCatalog(get("https://a-ok.ai/api/acp/catalog"))],
    ["/api/mpp/catalog", () => mppCatalog(get("https://a-ok.ai/api/mpp/catalog"))],
    ["/api/mpp/products", () => mppProducts(get("https://a-ok.ai/api/mpp/products"))],
    ["/api/feed/chatgpt.jsonl", () => chatGptFeed()],
    ["/api/feed/products.json", () => productsFeed()],
    ["/api/feed/google.xml", () => googleFeed()],
    ["/api/feed/microsoft.xml", () => microsoftFeed()],
    ["/sitemap-images.xml", () => imageSitemap()],
    ["/llms.txt", () => llmsTxt()],
    ["/agents.md", () => agentsMd()],
    ["/index.md", () => indexMd()],
    ["/api/cap-offer", () => capOffer()],
  ];
  for (const [where, read] of reads) {
    const response = await quietly(async () => read());
    assert.equal(response.status, 200, `${where} answers`);
    assertNeither(await response.text(), where);
  }
  assertNeither(buildChatGptFeedJsonl(), "the ChatGPT feed rows");
});

test("their own agent addresses answer not found", async () => {
  const mdHandles = productMdParams().map((params: { handle: string }) => params.handle);
  for (const handle of RETIRED) {
    const one = await quietly(() => catalogOne(get(`https://a-ok.ai/api/catalog/${handle}`), { params: Promise.resolve({ handle }) }));
    assert.equal(one.status, 404, `/api/catalog/${handle}`);
    assert.ok(!mdHandles.includes(handle), `/md/products/${handle} is not built`);
    const md = await productMd(new Request(`https://a-ok.ai/md/products/${handle}`), { params: Promise.resolve({ handle }) });
    assert.equal(md.status, 404);
  }
});

test("no pick in the cart or after an order offers either, even to a cart or order that holds one", async () => {
  for (const handle of RETIRED) {
    const id = encodeURIComponent(oldVariantId(handle));
    const withOld = await (await goesWith(get(`https://a-ok.ai/api/goes-with?variant=${id}`))).json();
    assert.ok(!(withOld.from as string[]).includes(handle), "an old cart line is not read as on sale");
    assertNeither(JSON.stringify(withOld.picks), `goes-with for a cart holding ${handle}`);

    const addOn = await (await freeShippingPick(get(`https://a-ok.ai/api/free-shipping-pick?variant=${id}&subtotal=1000&country=US`))).json();
    assertNeither(JSON.stringify(addOn.pick), `free-shipping pick for a cart holding ${handle}`);

    const bought = orderedProducts([{ variantId: oldVariantId(handle), handle, quantity: 1 }]);
    for (const country of ["US", "CA"]) {
      const picks = pickForOrder(bought, country);
      assertNeither(JSON.stringify(picks), `thank-you picks after an order of ${handle} to ${country}`);
    }
  }
});

test("the monthly-deals checkout refuses an old cart line by name, before Stripe", async () => {
  const saved = process.env.STRIPE_SECRET_KEY;
  try {
    // A key that reaches no account: the cart is priced on the server before any call to Stripe.
    process.env.STRIPE_SECRET_KEY = "sk_test_retired_products";
    for (const handle of RETIRED) {
      const line = { handle, variantId: oldVariantId(handle), quantity: 1, size: "M" };
      const response = await quietly(() =>
        monthlyDealsCheckout(post("https://a-ok.ai/api/monthly-deals/create-checkout-session", { items: [line] }))
      );
      assert.equal(response.status, 400, handle);
      assert.equal((await response.json()).error, `${retired(handle).title} is no longer available. Remove it from your cart.`);
    }
  } finally {
    if (saved === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = saved;
  }
});
