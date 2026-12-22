// Downloads in the shop's cart, against the real catalog: the cart's own list of them (DOWNLOAD_HANDLES,
// which the browser reads in place of the catalog) matches the catalog, each keeps its file in the private
// archive, the cart's express rules leave it out, and none is on sale before the Terms cover downloads.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { getAllProducts, getProductByHandle, isShopOnlyDownload } from "@/app/lib/catalog";
import { DOWNLOAD_HANDLES, cartShipsNothing, expressCartCents, shipsNothing } from "@/app/lib/shipping";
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
const TERMS_DOWNLOAD_WORDS = ["Some items are downloads", "for your own personal use"];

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
  assert.match(webhook, /const downloadEmailError = await runOnce\(`download-email:\$\{order\.sessionId\}`, \(\) =>\s*sendDownloadEmail\(order, /);
  // A failed email is sent again: the run fails, after the rest of the order is handled, so Stripe retries it.
  const fails = webhook.indexOf("if (downloadEmailError) throw new Error(");
  const handled = webhook.indexOf("await fulfilPaidOrder(order, paidAt, () => emailBuyerTheirOrder(session, lineItems, order, paidAt));\n\n  // Last, so it can never hold up");
  assert.ok(handled > 0 && fails > handled, "the retry comes after the order is handled");
  assert.ok(page.includes("{lookupFailed && ("), "the page says what to do when the lookup fails");
  const agent = readFileSync("app/api/mpp/purchase/route.ts", "utf8");
  assert.ok(agent.includes("if (isShopOnlyDownload(item.handle)) {"), "the agent purchase refuses a shop download");
});
