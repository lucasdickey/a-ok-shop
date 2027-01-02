// The page for people building agents (/agents/developers, app/lib/agent-builders-page.ts): every
// request it shows, sent through the real route handlers, gets the answer it describes. Stripe and
// the order store are stand-ins: nothing here reaches Stripe or Redis.
import { mock, test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NextRequest } from "next/server";
import {
  ADDRESSES,
  BUILDERS_PAGE_DESCRIPTION,
  BUILDERS_PAGE_PATH,
  BUILDERS_PAGE_TITLE,
  BUILDERS_PAGE_URL,
  CHALLENGE_HEADER_EXCERPT,
  CHECKED_LIVE,
  CHECKED_LOCALLY,
  NOT_SEEN_YET,
  challengeBodyExcerpt,
  dryRunExcerpt,
  testItem,
  testOrder,
} from "@/app/lib/agent-builders-page";
import { buildLlmsTxt, buildProductMarkdown } from "@/app/lib/agent-docs";
import { isAgentOnly } from "@/app/lib/agent-only";
import { getAgentProducts, getAllProducts, getProductByHandle } from "@/app/lib/catalog";
import sitemap from "@/app/sitemap";

// @types/node 20 doesn't describe mock.module yet (Node 22.3+, --experimental-test-module-mocks).
const mockModule = (mock as unknown as {
  module: (specifier: string, options: { namedExports?: Record<string, unknown> }) => void;
}).module.bind(mock);

// Stripe stand-in: counts calls and charges; every token but "spt_declined..." is paid.
const stripe = {
  calls: 0,
  charges: 0,
  paymentIntents: {
    // Stripe's own record of payments: none made before.
    list: async function* () {},
    search: async () => ({ data: [] }),
    create: async (params: { amount: number }) => {
      stripe.calls++;
      stripe.charges++;
      return { id: `pi_test_${stripe.charges}`, status: "succeeded", amount: params.amount, currency: "usd", created: 1700000000 };
    },
  },
};
mockModule("@/app/lib/stripe-client", { namedExports: { getStripeClient: () => stripe } });

const store = new Map<string, unknown>();
mockModule("@/app/lib/mpp-order-store", {
  namedExports: {
    getOrder: async (orderId: string) => store.get(orderId) ?? null,
    saveOrder: async (order: { orderId: string }) => void store.set(order.orderId, order),
  },
});

// Loaded after the stand-ins above are in place.
const purchase = import("@/app/api/mpp/purchase/route");
const acp = import("@/app/api/acp/checkout/route");

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const PAGE = "app/agents/developers/page.tsx";

function post(url: string, body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: body === null ? "" : JSON.stringify(body),
  });
}
const buy = async (body: unknown, headers?: Record<string, string>) =>
  (await purchase).POST(post("https://a-ok.ai/api/mpp/purchase", body, headers));
const checkout = async (body: unknown) => (await acp).POST(post("https://a-ok.ai/api/acp/checkout", body));

/** The Authorization: Payment header the page describes: base64url JSON with the payment request and the token. */
const credential = (challenge: unknown, spt: string) =>
  `Payment ${Buffer.from(JSON.stringify({ challenge, payload: { spt } })).toString("base64url")}`;

beforeEach(() => {
  stripe.calls = 0;
  stripe.charges = 0;
  store.clear();
  process.env.STRIPE_NETWORK_ID = "net_test";
  // Signs the 402 payment request's id (app/lib/mpp-challenge.ts); Stripe itself is the stand-in above.
  process.env.STRIPE_SECRET_KEY = "sk_test_agent_builders_page";
});

test("the test item is the agent-only sticker, a download on sale at the smallest card payment", () => {
  const item = testItem();
  const product = getProductByHandle(item.handle);
  assert.ok(product && isAgentOnly(product), "agent-only");
  assert.ok(product.tags.includes("digital"), "a download");
  assert.equal(item.cents, 50);
  assert.equal(item.price, "$0.50");
});

test("step 1: the dry run prices the sticker as the page shows, and calls nothing", async () => {
  const response = await buy(testOrder(true));
  assert.equal(response.status, 200);
  const quote = await response.json();
  for (const [field, value] of Object.entries(dryRunExcerpt())) assert.deepEqual(quote[field], value, field);
  assert.equal(stripe.calls, 0);
});

test("step 2: the same order without the dry run is a 402 payment request, as the page shows", async () => {
  const response = await buy(testOrder(false));
  assert.equal(response.status, 402);
  assert.equal(response.headers.get("content-type"), "application/problem+json");
  const header = response.headers.get("www-authenticate") ?? "";
  // Each quoted part of the page's header, with its own values where the page shows "…".
  for (const part of CHALLENGE_HEADER_EXCERPT.replace(/^WWW-Authenticate: /, "").split(", ")) {
    const [name, value] = part.split("=");
    assert.match(header, value === '"…"' ? new RegExp(`${name}="[^"]+"`) : new RegExp(`${name}=${value}`), part);
  }
  assert.match(header, /^Payment /);
  const body = await response.json();
  for (const [field, value] of Object.entries(challengeBodyExcerpt())) {
    if (value === "…") assert.ok(body[field], field);
    else assert.deepEqual(body[field], value, field);
  }
  assert.equal(stripe.calls, 0, "nothing is charged");
});

test("an empty POST gets a payment request for one sticker", async () => {
  const response = await buy(null);
  assert.equal(response.status, 402);
  const body = await response.json();
  assert.equal(body.amount, testItem().cents);
  assert.equal(stripe.calls, 0);
});

test("step 3: paying with a token answers 200 with a receipt and the download, and a repeat charges nothing new", async () => {
  const challenge = await (await buy(testOrder(false))).json();
  const paid = await buy(testOrder(false), { authorization: credential({ id: challenge.id }, "spt_first") });
  assert.equal(paid.status, 200);
  assert.ok(paid.headers.get("payment-receipt"), "Payment-Receipt header");
  const order = await paid.json();
  assert.ok(Array.isArray(order.downloads) && order.downloads.length > 0, "the download link");
  assert.equal(stripe.charges, 1);

  const again = await buy(testOrder(false), { authorization: credential({ id: challenge.id }, "spt_second") });
  assert.ok([200, 409].includes(again.status), `answered ${again.status}`);
  assert.equal(stripe.charges, 1, "charged once");
});

test("a dry run with a credential checks its form without using it", async () => {
  const challenge = await (await buy(testOrder(false))).json();
  const response = await buy(testOrder(true), { authorization: credential({ id: challenge.id }, "spt_test") });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).payment.credential_format_ok, true);
  assert.equal(stripe.calls, 0);
});

test("both routes refuse a guessed test flag by name, and nothing is charged or opened", async () => {
  const refused = await buy({ ...testOrder(false), test_mode: true });
  assert.equal(refused.status, 400);
  assert.match((await refused.json()).error, /test_mode/);

  const tee = getAllProducts()[0].variants.edges[0].node.id;
  const refusedAcp = await checkout({ cart: { items: [{ variantId: tee, quantity: 1 }] }, test_mode: true });
  assert.equal(refusedAcp.status, 400);
  assert.match((await refusedAcp.json()).error, /test_mode/);
  assert.equal(stripe.calls, 0);
});

test("the hosted checkout refuses the sticker, and prices a tee in a dry run with the fields the page names", async () => {
  const sticker = await checkout({ cart: { items: [{ variantId: testItem().variantId, quantity: 1 }] }, dry_run: true });
  assert.equal(sticker.status, 400);

  const product = getProductByHandle("a-ok-world-model-tee");
  const variant = product?.variants.edges.map((edge) => edge.node).find((node) => node.availableForSale);
  assert.ok(variant);
  const color = variant.selectedOptions?.find((o) => o.name === "Color")?.value;
  const size = variant.selectedOptions?.find((o) => o.name === "Size")?.value;
  const response = await checkout({ cart: { items: [{ variantId: variant.id, quantity: 1, size, color }] }, dry_run: true });
  assert.equal(response.status, 200);
  const quote = await response.json();
  for (const field of ["line_items", "subtotal_cents", "shipping_cents", "total_before_tax_cents", "shipping_countries"]) {
    assert.ok(field in quote, field);
  }
  assert.ok(quote.shipping_countries.length > 0, "somewhere to ship");
  for (const country of quote.shipping_countries) assert.ok(["US", "CA"].includes(country), `clothing ships to the US and Canada only, not ${country}`);
  assert.equal("checkout_session" in quote, false);
});

test("every address the page lists is a route or a published file", () => {
  for (const { path: address } of ADDRESSES) {
    const route = path.join(root, "app", address, "route.ts");
    const file = path.join(root, "public", address);
    assert.ok(existsSync(route) || existsSync(file), address);
  }
});

test("people and agents can find the page: /agents, the sitemap and llms.txt", () => {
  assert.match(read("app/agents/page.tsx"), /href=\{BUILDERS_PAGE_PATH\}/);
  assert.ok(sitemap().some((entry) => entry.url === BUILDERS_PAGE_URL));
  assert.ok(buildLlmsTxt().includes(`(${BUILDERS_PAGE_URL})`));
  assert.ok(existsSync(path.join(root, PAGE)), "the page is at its path");
  assert.equal(BUILDERS_PAGE_URL.endsWith(BUILDERS_PAGE_PATH), true);
});

test("llms.txt's markdown line is true: a .md copy for every cart product, none for agent-only items", () => {
  const llms = buildLlmsTxt();
  for (const product of getAllProducts()) assert.ok(buildProductMarkdown(product.handle), product.handle);
  const agentOnly = getAgentProducts().filter(isAgentOnly);
  assert.ok(agentOnly.length > 0);
  for (const product of agentOnly) assert.equal(buildProductMarkdown(product.handle), null, product.handle);
  assert.match(llms, /Items sold to agents only, such as the \$0\.50 sticker, have none/);
  // The price llms.txt names is the sticker's.
  assert.equal((llms.match(/\$0\.50 sticker/g) ?? []).length >= 1 && testItem().price === "$0.50", true);
});

test("the page's words stay calm and say plainly what hasn't been seen", () => {
  const words = [read(PAGE), BUILDERS_PAGE_TITLE, BUILDERS_PAGE_DESCRIPTION, CHECKED_LIVE, CHECKED_LOCALLY, NOT_SEEN_YET].join("\n");
  const text = words.replace(/!(==?|\w|\(|\[)/g, "");
  for (const hype of [/!/, /\bamazing\b/i, /\bseamless/i, /\beffortless/i, /\brevolution/i, /\bmagic/i, /\bunlock\b/i, /\bbuy now\b/i]) {
    assert.equal(hype.test(text), false, `found ${hype}`);
  }
  assert.match(NOT_SEEN_YET, /paid purchase/);
  assert.match(read(PAGE), /There are no test cards/);
  assert.ok(BUILDERS_PAGE_TITLE.length <= 60, `title is ${BUILDERS_PAGE_TITLE.length} characters`);
  assert.ok(BUILDERS_PAGE_DESCRIPTION.length <= 160, `description is ${BUILDERS_PAGE_DESCRIPTION.length} characters`);
});
