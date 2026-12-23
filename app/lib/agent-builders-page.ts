import { getProductByHandle } from "@/app/lib/catalog";
import { formatCents } from "@/app/lib/free-shipping";
import { SITE_URL } from "@/app/lib/site";

/*
 * "For people building agents" (/agents/developers): a plain technical page for developers who build
 * AI shopping agents and want a real store to test agent checkout against. It points to the shop's
 * existing agent routes and offers the $0.50 agent-only sticker as the test purchase.
 *
 * Every claim on it rests on one of two checks, and the page says which is which: a look at the live
 * site with plain page loads (GET) on 19 December 2026, and POSTs to a local build of the same code.
 * tests/agent-builders-page.test.ts sends the requests shown here through the real route handlers,
 * with Stripe replaced by a stand-in, and checks the answers the page describes. A paid purchase with
 * a real shared payment token has not been run against the live site, and the page says so.
 *
 * The words and requests live here, apart from the page, because the tests can't load .tsx files.
 */

/** The page's address. It sits under /agents, the page for people who send their own agent. */
export const BUILDERS_PAGE_PATH = "/agents/developers";
export const BUILDERS_PAGE_URL = `${SITE_URL}${BUILDERS_PAGE_PATH}`;

/** Search title and description (about 60 and 160 characters show in results). */
export const BUILDERS_PAGE_TITLE = "A real store to test agent checkout against · A-OK";
export const BUILDERS_PAGE_DESCRIPTION =
  "A-OK, a small print-on-demand shop, takes orders from AI agents: a 402 machine-payment route and a hosted Stripe checkout. A $0.50 sticker is the test buy.";

/** The shop's catalog as plain text, from a terminal (middleware.ts); the README gives the same command. */
export const TERMINAL_TRY = "curl -L a-ok.ai";

/** The day the live site's agent addresses were last looked at (plain page loads only). */
export const LIVE_CHECK_DAY = "19 December 2026";

/** The agent-only sticker offered as the test purchase (app/lib/agent-only.ts). */
export const TEST_ITEM_HANDLE = "a-ok-machine-payable-sticker";

/** The test item's title, its one variant and its price, from the catalog. */
export function testItem() {
  const product = getProductByHandle(TEST_ITEM_HANDLE);
  const variant = product?.variants.edges.map((edge) => edge.node).find((node) => node.availableForSale);
  if (!product || !variant) throw new Error(`${TEST_ITEM_HANDLE} is not on sale: the agent builders' page offers it`);
  const cents = Math.round(parseFloat(variant.price.amount) * 100);
  return { title: product.title, handle: product.handle, variantId: variant.id, cents, price: formatCents(cents) };
}

/** The machine-payment purchase, and the ACP checkout. */
export const PURCHASE_URL = `${SITE_URL}/api/mpp/purchase`;
export const ACP_CHECKOUT_URL = `${SITE_URL}/api/acp/checkout`;

/** The sticker order the page shows, with or without the dry run. Nothing ships, so no address. */
export function testOrder(dryRun: boolean): Record<string, unknown> {
  const item = testItem();
  return {
    items: [{ handle: item.handle, variantId: item.variantId, quantity: 1 }],
    ...(dryRun ? { dry_run: true } : {}),
  };
}

/** The fields of the sticker's dry-run answer the page shows; the test checks each against the route. */
export function dryRunExcerpt() {
  const { cents } = testItem();
  return { dry_run: true, would_create: "payment_request", subtotal_cents: cents, shipping_cents: 0, total_cents: cents };
}

/** The parts of the 402 answer the page shows ("…" where each answer has its own value). */
export const CHALLENGE_HEADER_EXCERPT =
  'WWW-Authenticate: Payment id="…", realm="a-ok.ai", method="stripe", intent="charge", request="…", expires="…"';
export function challengeBodyExcerpt() {
  return { status: 402, id: "…", request: "…", expires: "…", amount: testItem().cents, currency: "USD" };
}

/** A curl command that POSTs a JSON body, as a developer would paste it. */
export function curlPost(url: string, body: Record<string, unknown> | null): string {
  const data = body === null ? "" : ` \\\n  -H 'content-type: application/json' \\\n  -d '${JSON.stringify(body)}'`;
  return `curl -i -X POST ${url}${data}`;
}

/** Where everything is. Each was opened on the live site on LIVE_CHECK_DAY and answered as described. */
export const ADDRESSES: ReadonlyArray<{ path: string; what: string }> = [
  { path: "/llms.txt", what: "The shop for agents: products, prices, delivery, and how to buy." },
  { path: "/agents.md", what: "A short guide for an agent buying on a person's behalf, through the hosted checkout." },
  { path: "/openapi.json", what: "OpenAPI 3.1 description of the machine-payment purchase (402)." },
  { path: "/.well-known/openapi.json", what: "OpenAPI 3.0 description of the ACP catalog and hosted checkout." },
  { path: "/.well-known/acp.json", what: "The shop's ACP manifest: endpoints, capabilities, Stripe card payment, US and Canada." },
  { path: "/api/mpp/products", what: "Every product an agent can buy with a machine payment, the sticker included." },
  { path: "/api/mpp/catalog", what: "The same products with every variant and price." },
  { path: "/api/acp/catalog", what: "Products, variants, prices and pictures for the hosted checkout." },
  { path: "/api/feed/products.json", what: "Product feed as JSON." },
];

/** What was seen working, and how. The page shows these as they are. */
export const CHECKED_LIVE = `On ${LIVE_CHECK_DAY} every address in the list above was opened on the live site, and each answered as its description says. The two order routes answer 405 to a GET, as routes that only take orders should.`;
export const CHECKED_LOCALLY =
  "The POST answers on this page (the 402 payment request, both dry runs and the refusals) come from a local build of the same code, started with a made-up Stripe test key. The shop's automated tests send these same requests on every change.";
export const NOT_SEEN_YET =
  "Not seen on the live site yet: a 402 or a dry run from a-ok.ai itself, and a paid purchase from start to finish with a real shared payment token. The paying step is covered by the shop's automated tests, against a stand-in for Stripe, not by a real payment. If your agent meets an answer this page doesn't describe, we'd like to hear about it.";
