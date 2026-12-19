// Downloads in the shop's cart, against the real catalog: the cart's own list of them (DOWNLOAD_HANDLES,
// which the browser reads in place of the catalog) matches the catalog, each keeps its file in the private
// archive, the cart's express rules leave it out, and none is on sale before the Terms cover downloads.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type Stripe from "stripe";
import { getAllProducts, getProductByHandle, getProductsByCategory, isShopOnlyDownload } from "@/app/lib/catalog";
import { isPickable } from "@/app/lib/goes-with";
import { buildProductMarkdown } from "@/app/lib/agent-docs";
import { shareCardMadeLine } from "@/app/lib/share";
import {
  DOWNLOAD_COUNTRY_NOTE,
  DOWNLOAD_HANDLES,
  DOWNLOAD_SHOP_ONLY_NOTE,
  cartShipsNothing,
  expressCartCents,
  lineQuantityLimit,
  shipsNothing,
} from "@/app/lib/shipping";
import { MAX_QUANTITY_PER_ITEM, priceStoreCart, quoteStoreCheckout } from "@/app/lib/store-checkout";
import { giftCardItemsFromLineItems } from "@/app/lib/gift-card";
import { expressFor } from "@/app/lib/delivery-time";
import { isArchiveDownloadPath } from "@/app/lib/downloads";
import { isAgentOnly } from "@/app/lib/agent-only";
import catalogData from "../product-catalog.json";

type Node = { handle: string; tags: string[]; download?: string; archived?: boolean };
const records = (catalogData.products.edges as Array<{ node: Node }>).map((edge) => edge.node);

/** Downloads a person can buy in the cart: on the storefront, tagged "digital". */
const shopDownloads = () => getAllProducts().filter((product) => shipsNothing(product));

test("the cart's list of downloads is exactly the storefront's downloads", () => {
  assert.deepEqual(
    shopDownloads().map((product) => product.handle).sort(),
    Array.from(DOWNLOAD_HANDLES).sort(),
    "add each download on the storefront to DOWNLOAD_HANDLES in app/lib/shipping.ts, and nothing else"
  );
});

test("a storefront download keeps its file in the private archive; an agent-only one keeps a public site file", () => {
  for (const record of records.filter((r) => r.tags.some((tag) => tag.toLowerCase() === "digital") && !r.archived)) {
    assert.ok(record.download, `${record.handle} is a download with no file`);
    if (isAgentOnly(record)) {
      assert.ok(record.download.startsWith("/"), `${record.handle} is sold to agents, whose link is open: a public site file`);
    } else {
      assert.ok(isArchiveDownloadPath(record.download), `${record.handle}: its file must be downloads/<folder>/<name>.zip in the archive`);
      assert.equal(isShopOnlyDownload(record.handle), true);
    }
  }
  for (const record of records.filter((r) => r.download && !r.tags.some((tag) => tag.toLowerCase() === "digital"))) {
    assert.fail(`${record.handle} has a download file but isn't tagged "digital"`);
  }
});

test("a storefront download sits in no clothing category, and no clothing list or pick offers it", () => {
  // Categories match words in the type and tags ("hat" is in "chat"), so a download's tags must name none.
  for (const category of ["t-shirts", "hoodies", "hats"]) {
    const listed = getProductsByCategory(category).map((product) => product.handle);
    for (const handle of Array.from(DOWNLOAD_HANDLES)) assert.ok(!listed.includes(handle), `${handle} is listed under ${category}`);
  }
  for (const handle of Array.from(DOWNLOAD_HANDLES)) assert.equal(isPickable(getProductByHandle(handle)!), false, `${handle} is offered as a pick`);
});

test("a storefront download's agent page names no color, shipping, agent checkout or variant, and says how to buy it on this website", () => {
  for (const handle of Array.from(DOWNLOAD_HANDLES)) {
    const guide = buildProductMarkdown(handle)!;
    assert.ok(guide, `${handle} has an agent page`);
    assert.match(guide, /A download: nothing is printed or shipped\. Sold to buyers in the US and Canada\./);
    assert.ok(guide.includes("It is sold through this website's own cart only"), `${handle}'s agent page says it is sold in the shop only`);
    assert.ok(guide.includes(`- On the web page: open https://a-ok.ai/products/${handle}?src=agents`), `${handle}'s agent page links its web page`);
    // An agent in the shopper's browser can buy it with the site's own tools, as the product page says.
    assert.ok(guide.includes(`- In a WebMCP browser: open https://a-ok.ai/products/${handle}?src=agents, then \`add_to_cart\` with \`{"handle":"${handle}"}\``), `${handle}'s agent page names the in-page tools`);
    for (const absent of ["Ships to", "Colors:", "Category:", "/api/acp/checkout", "Variant ID", "pick a color"]) {
      assert.ok(!guide.includes(absent), `${handle}'s agent page says "${absent}"`);
    }
  }
});

test("the home page's hero shows a printed piece, never a download, with its \"Choose your options\" ticket", () => {
  assert.match(readFileSync("app/page.tsx", "utf8"), /const heroProduct = productsToShow\.find\(\(product\) => !shipsNothing\(product\)\) \?\? productsToShow\[0\];/);
});

test("a download's share card says it comes right after paying, not that it is printed", () => {
  assert.equal(shareCardMadeLine(undefined, { download: true }), "Download right after you pay");
  assert.match(readFileSync("scripts/generate-share-cards.ts", "utf8"), /shareCardMadeLine\(placement, \{ download: shipsNothing\(product\) \}\)/);
});

test("the cart's express rules leave downloads out, as checkout does", () => {
  const tee = "a-ok-long-context-tee";
  assert.ok(getProductByHandle(tee));
  for (const handle of Array.from(DOWNLOAD_HANDLES)) {
    assert.equal(cartShipsNothing([handle]), true);
    assert.equal(cartShipsNothing([handle, tee]), false);
    assert.equal(expressFor([handle]), false, `${handle} alone has nothing to send express`);
    assert.equal(expressFor([tee, handle]), expressFor([tee]), `${handle} doesn't change whether a cart goes express`);
    assert.equal(
      expressCartCents([{ handle: tee, quantity: 1 }, { handle, quantity: 2 }]),
      expressCartCents([{ handle: tee, quantity: 1 }]),
      `${handle} adds nothing to express`
    );
  }
  assert.equal(cartShipsNothing([]), false);
});

/**
 * The Terms' words on downloads (app/terms/page.tsx, sections 2, 6 and 7). Selling a download is the owner's
 * call, and so are the Terms, so a download may be on sale only once these words are in them.
 */
const TERMS_DOWNLOAD_WORDS = ["Some items are downloads", "for your own use"];

test("no download is on sale before the Terms cover downloads", () => {
  const onSale = shopDownloads().filter((product) => product.variants.edges.some(({ node }) => node.availableForSale));
  if (onSale.length === 0) return;
  const terms = readFileSync("app/terms/page.tsx", "utf8");
  for (const words of TERMS_DOWNLOAD_WORDS) {
    assert.ok(
      terms.includes(words),
      `${onSale.map((product) => product.handle).join(", ")} is on sale, but the Terms don't say "${words}": merge the Terms' download wording first`
    );
  }
});

test("the cart and the thank-you page read the download rules", () => {
  const cart = readFileSync("app/components/cart/CartDrawer.tsx", "utf8");
  assert.ok(cart.includes("const downloadsOnly = cartShipsNothing(cart.map((item) => cartLineHandle(item)));"));
  assert.ok(cart.includes("{downloadsOnly ? 'None' : totals.shippingCents === 0 ? 'Free' : formatCents(totals.shippingCents)}"));
  const page = readFileSync("app/checkout/success/page.tsx", "utf8");
  assert.ok(page.includes("{downloads.length > 0 && <Downloads downloads={downloads} orderId={sessionId.slice(-12)} />}"));
  assert.ok(page.includes("{isOrderRef(sessionId) && !downloadsOnly && ("), "no gift note for an order of downloads alone");
  const webhook = readFileSync("app/api/stripe/webhook/route.ts", "utf8");
  assert.ok(webhook.includes("const downloadEmailError = await runOnce(`download-email:${order.sessionId}`, () => sendDownloadEmail(order))"));
  // A failed email is sent again: the run fails, after the rest of the order is handled, so Stripe retries it.
  const fails = webhook.indexOf("if (downloadEmailError) throw new Error(");
  assert.ok(fails > webhook.indexOf("await fulfilPaidOrder(order, paidAt);\n\n  // Last, so it can never hold up"), "the retry comes after the order is handled");
  assert.ok(page.includes("{lookupFailed && ("), "the page says what to do when the lookup fails");
  const agent = readFileSync("app/api/mpp/purchase/route.ts", "utf8");
  assert.ok(agent.includes("if (isShopOnlyDownload(item.handle)) {"), "the agent purchase refuses a shop download");
});

/** A storefront download's cart line: one copy of its only variant. */
const downloadLine = (product: ReturnType<typeof shopDownloads>[number], quantity = 1) => ({
  variantId: product.variants.edges[0].node.id,
  quantity,
});

test("a download is one file: a cart line holds one copy, and checkout refuses more", () => {
  assert.ok(shopDownloads().length > 0, "a download is on the storefront");
  for (const product of shopDownloads()) {
    assert.equal(lineQuantityLimit(product.handle, MAX_QUANTITY_PER_ITEM), 1, product.handle);
    assert.ok(!("error" in priceStoreCart([downloadLine(product)])), `${product.handle}: one copy prices`);
    for (const cart of [[downloadLine(product, 2)], [downloadLine(product), downloadLine(product)]]) {
      const refused = priceStoreCart(cart);
      assert.ok("error" in refused, `${product.handle}: two copies are refused`);
      assert.equal(refused.error, `${product.title} is one file, so an order holds one copy. Change its quantity to 1.`);
    }
  }
  const printed = getAllProducts().find((product) => !shipsNothing(product))!;
  assert.equal(lineQuantityLimit(printed.handle, MAX_QUANTITY_PER_ITEM), MAX_QUANTITY_PER_ITEM);
});

test("the dry run refuses a download where the real checkout does, and says nothing ships where it sells", () => {
  for (const product of shopDownloads()) {
    const items = [downloadLine(product)];
    // The ChatGPT (ACP) dry run passes no buyer country, as its real checkout doesn't.
    assert.deepEqual(quoteStoreCheckout(items, { country: null }), { error: DOWNLOAD_SHOP_ONLY_NOTE });
    assert.deepEqual(quoteStoreCheckout(items, { country: "GB", buyerCountry: "GB" }), { error: DOWNLOAD_COUNTRY_NOTE });
    const quote = quoteStoreCheckout(items, { country: "US", buyerCountry: "US" });
    assert.ok(!("error" in quote), `${product.handle}: the shop's own dry run sells it`);
    assert.match(quote.note, /Nothing in this cart ships: the download link is on the page right after the shopper pays/);
    assert.doesNotMatch(quote.note, /ships to addresses/);
  }
});

test("the gift note lists what's on its way, so it leaves a download out", () => {
  const printed = getAllProducts().find((product) => !shipsNothing(product) && product.variants.edges.length > 0)!;
  const line = (variantId: string) =>
    ({ quantity: 1, price: { product: { deleted: false, metadata: { variantId } } } }) as unknown as Stripe.LineItem;
  for (const product of shopDownloads()) {
    const items = giftCardItemsFromLineItems([line(printed.variants.edges[0].node.id), line(downloadLine(product).variantId)]);
    assert.deepEqual(items.map((item) => item.name), [printed.title], product.handle);
  }
});
