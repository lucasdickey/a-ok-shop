import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type Stripe from "stripe";
import { NextRequest } from "next/server";
import sitemap from "@/app/sitemap";
import { POST as agentCheckout } from "@/app/api/acp/checkout/route";
import { GET as agentsGuideRoute } from "@/app/agents.md/route";
import { buildLlmsTxt, MARKDOWN_HEADERS } from "@/app/lib/agent-docs";
import {
  AGENT_PROMPT,
  AGENTS_DELIVERY_LINES,
  AGENTS_GUIDE_URL,
  AGENTS_PAGE_DESCRIPTION,
  AGENTS_PAGE_PATH,
  AGENTS_PAGE_TITLE,
  AGENTS_SOURCE_TAG,
  agentsCheckoutExample,
  agentsShopUrl,
  buildAgentsGuide,
} from "@/app/lib/agents-page";
import { isClothing } from "@/app/lib/sizes";
import { getAllProducts, getProductByHandle } from "@/app/lib/catalog";
import { PLACING_BUSINESS_DAYS, SLOWEST_BUSINESS_DAYS } from "@/app/lib/christmas-delivery";
import { thankYouDeliverySteps } from "@/app/lib/delivery-time";
import { ownerAlertEmail, toOrder } from "@/app/lib/paid-orders";
import { AGENTS_SHARE_IMAGE, SHARE_CARD_SIZE } from "@/app/lib/share";
import { SITE_URL } from "@/app/lib/site";
import {
  getSourceTag,
  isInShopSourceTag,
  parseSourceTag,
  rememberSourceTag,
  SOURCE_TAG_STORAGE_KEY,
  sourceTagFromSearch,
} from "@/app/lib/source-tag";
import { getStripeClient } from "@/app/lib/stripe-client";

// "Send your agent" (/agents) and the guide its prompt points to (/agents.md): the prompt, the
// visit tag that reaches the owner's order email, and delivery wording that matches the shop's own.

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

// A real tee from the catalog, as an agent would pick it from its markdown page.
const tee = getProductByHandle("a-ok-sovereign-tee");
assert.ok(tee, "the Sovereign Tee is in the catalog");
const variant = tee.variants.edges.map((edge) => edge.node).find((node) => node.availableForSale);
assert.ok(variant, "the Sovereign Tee has a variant for sale");
const color = variant.selectedOptions?.find((option) => option.name.toLowerCase() === "color")?.value;
assert.ok(color);

/** The guide's example body with the placeholders filled in, as an agent would. */
function filledBody(dryRun: boolean): Record<string, unknown> {
  const text = agentsCheckoutExample(dryRun)
    .replace("<variant ID>", variant!.id)
    .replace("<color>", color!)
    .replace("<size>", "M");
  return JSON.parse(text);
}

function post(body: unknown) {
  return new NextRequest(`${SITE_URL}/api/acp/checkout`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("the prompt sends the agent to the guide, and keeps the choosing and paying with the person", () => {
  assert.equal(AGENTS_GUIDE_URL, `${SITE_URL}/agents.md`);
  // One address only, the guide's, so the prompt can't send an agent anywhere else.
  assert.deepEqual(AGENT_PROMPT.match(/https?:\/\/\S+/g), [AGENTS_GUIDE_URL + ","]);
  assert.match(AGENT_PROMPT, /Ask me for the color and size; don't guess\./);
  assert.match(AGENT_PROMPT, /give me the link/);
  // Some pieces have only drawn mockups, so neither the prompt nor the guide promises a photo of each.
  assert.match(AGENT_PROMPT, /with a picture and the price of each/);
  assert.doesNotMatch(AGENT_PROMPT, /photo/);
  assert.match(buildAgentsGuide(new Date()), /with a picture link and the price\. Some pictures are drawings, not photos/);
  assert.match(AGENT_PROMPT, /I'll enter my address and pay there myself\.$/);
  // Short enough to read before pasting, and one paragraph.
  assert.ok(AGENT_PROMPT.length <= 600, `the prompt is ${AGENT_PROMPT.length} characters`);
  assert.equal(AGENT_PROMPT.includes("\n"), false);
});

test("the page's words stay calm: no hype or pressure", () => {
  const page = read("app/agents/page.tsx");
  const words = [AGENT_PROMPT, AGENTS_PAGE_TITLE, AGENTS_PAGE_DESCRIPTION, page, buildAgentsGuide(new Date())].join("\n");
  for (const hype of [
    /!/,
    /\bamazing\b/i,
    /\bawesome\b/i,
    /\brevolution/i,
    /\bgame.?chang/i,
    /\bseamless/i,
    /\beffortless/i,
    /\bmagic/i,
    /\bfuture of\b/i,
    /\bhurry\b/i,
    /\blimited time\b/i,
    /\bdon't miss\b/i,
    /\bbuy now\b/i,
    /\bunlock\b/i,
  ]) {
    // "!" is allowed in code (!==, !x) but not in what a person reads.
    const text = hype.source === "!" ? words.replace(/!(==?|\w|\(|\[)/g, "") : words;
    assert.equal(hype.test(text), false, `found ${hype} in the page's words`);
  }
});

test("the guide's dry run, filled in by an agent, prices the order through the real route and opens nothing", async () => {
  const saved = process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_SECRET_KEY;
  try {
    const response = await agentCheckout(post(filledBody(true)));
    assert.equal(response.status, 200);
    const quote = await response.json();
    assert.equal(quote.dry_run, true);
    assert.equal(quote.line_items[0].size, "M");
    assert.equal(quote.line_items[0].color, color);
    assert.deepEqual(quote.shipping_countries, ["US", "CA"]);
    assert.equal("checkout_session" in quote, false);
  } finally {
    if (saved !== undefined) process.env.STRIPE_SECRET_KEY = saved;
  }
});

test("the guide's checkout, sent to the real route, tags the Stripe session and the owner's email says so", async () => {
  // The shop keeps one Stripe client per process: make it with a dummy key, then stand in for the
  // one call checkout makes, so nothing reaches Stripe.
  const saved = process.env.STRIPE_SECRET_KEY;
  process.env.STRIPE_SECRET_KEY = "sk_test_not_a_real_key";
  const stripe = getStripeClient();
  assert.ok(stripe);
  const created: Stripe.Checkout.SessionCreateParams[] = [];
  Object.assign(stripe.checkout.sessions, {
    create: async (params: Stripe.Checkout.SessionCreateParams) => {
      created.push(params);
      return { id: "cs_test_agents", status: "open", url: "https://checkout.stripe.com/c/pay/x", expires_at: 1, metadata: params.metadata };
    },
    list: async () => ({ data: [] }),
  });
  try {
    const response = await agentCheckout(post(filledBody(false)));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.checkout_session.url, "https://checkout.stripe.com/c/pay/x");

    assert.equal(created.length, 1);
    const metadata = created[0].metadata as Record<string, string>;
    assert.equal(metadata.source_tag, AGENTS_SOURCE_TAG);
    assert.equal(metadata.channel, "agent_api");

    // What the owner's order email shows once that session is paid.
    const paid = {
      id: "cs_test_agents",
      created: 1765180800,
      livemode: false,
      payment_intent: "pi_test_1",
      metadata,
      customer_details: { name: "Ada Buyer", email: "ada@example.com", phone: "" },
      collected_information: {
        shipping_details: { name: "Ada Buyer", address: { line1: "1 Main St", line2: null, city: "Portland", state: "OR", postal_code: "97201", country: "US" } },
      },
      amount_subtotal: 3000,
      amount_total: 3999,
      total_details: { amount_shipping: 999, amount_tax: 0 },
    } as unknown as Stripe.Checkout.Session;
    const email = ownerAlertEmail(toOrder(paid, []), { status: "nothing-to-ship" }, new Date());
    assert.match(email.text, /^Came from: agents$/m);
  } finally {
    if (saved === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = saved;
  }
});

test("the tag is a valid shop tag that never takes a post's credit", () => {
  assert.equal(parseSourceTag(AGENTS_SOURCE_TAG), AGENTS_SOURCE_TAG);
  assert.ok(isInShopSourceTag(AGENTS_SOURCE_TAG));
  assert.equal(sourceTagFromSearch(new URL(agentsShopUrl()).search), AGENTS_SOURCE_TAG);

  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value) };
  // A browser agent that lands on the guide's shop link starts its visit with the tag.
  rememberSourceTag("?src=agents", storage);
  assert.equal(getSourceTag(storage), AGENTS_SOURCE_TAG);
  // A visit that came from a post keeps the post's tag.
  values.set(SOURCE_TAG_STORAGE_KEY, "x01");
  rememberSourceTag("?src=agents", storage);
  assert.equal(getSourceTag(storage), "x01");
});

test("the guide walks the shop's own agent routes, with a real example product", async () => {
  const guide = buildAgentsGuide(new Date("2026-12-10T12:00:00Z"));
  // The newest piece that comes in sizes: the example asks for a colour and a size.
  const example = getAllProducts().find((product) => isClothing(product.productType, product.tags))!;
  assert.ok(guide.includes(`${SITE_URL}/products/${example.handle}.md`));
  for (const address of [`${SITE_URL}/llms.txt`, `${SITE_URL}/api/acp/checkout`, `${SITE_URL}/api/feed/products.json`, agentsShopUrl()]) {
    assert.ok(guide.includes(address), `the guide links ${address}`);
  }
  assert.ok(guide.includes(agentsCheckoutExample(true)));
  assert.ok(guide.includes(`"metadata": {"source_tag": "${AGENTS_SOURCE_TAG}"}`));
  assert.match(guide, /never need their card details/);

  const response = agentsGuideRoute();
  assert.equal(response.headers.get("content-type"), MARKDOWN_HEADERS["Content-Type"]);
  assert.match(await response.text(), /^# Buying from A-OK for a person/);
});

test("the page promises only what each kind of assistant can do, and says who types the card", () => {
  const page = read("app/agents/page.tsx");
  // Checking the total and opening checkout need a request or a browser, not just reading pages.
  assert.equal(page.includes("any assistant that can read web pages"), false);
  assert.match(page, /an assistant that can browse the web or call web services/);
  assert.match(page, /One that can only read pages\s+can still find designs and give you the product&apos;s page/);
  // A browser agent's checkout opens Stripe's page in its own tab, so the page can't say it never sees it.
  assert.equal(/doesn't see them/.test(page), false);
  assert.match(page, /type your address and card there yourself/);
});

test("the guide tells an agent that can only read pages what to do, and not to make up a link", () => {
  const guide = buildAgentsGuide(new Date("2026-12-10T12:00:00Z"));
  // The newest piece that comes in sizes: the example asks for a colour and a size.
  const example = getAllProducts().find((product) => isClothing(product.productType, product.tags))!;
  assert.match(guide, /## If you can only read pages/);
  assert.ok(guide.includes(`${SITE_URL}/products/${example.handle}?src=${AGENTS_SOURCE_TAG}`));
  assert.match(guide, /Don't make up a checkout link/);
  assert.match(guide, /type their address and card themselves/);
});

test("the guide follows the shop's Christmas line, and drops it after Christmas", () => {
  assert.match(buildAgentsGuide(new Date("2026-12-10T12:00:00Z")), /^- Christmas: Ordered now, this may not arrive by Christmas\.$/m);
  assert.equal(buildAgentsGuide(new Date("2026-12-27T12:00:00Z")).includes("Christmas:"), false);
});

test("delivery times are the thank-you page's, and match the slowest times on record", () => {
  assert.ok(read("app/checkout/success/page.tsx").includes("...thankYouDeliverySteps(placingDays ?? undefined, shipsTo ?? SHIPPING_COUNTRIES)"));
  const thankYou = thankYouDeliverySteps().join(" ");
  assert.ok(thankYou.includes("within 1-2 business days"));
  assert.ok(thankYou.includes("delivery takes about 7-10 business days in the US and 6-9 in Canada, printing or embroidery included"));
  const text = AGENTS_DELIVERY_LINES.join(" ");
  assert.ok(text.includes("within 1-2 business days"));
  assert.ok(text.includes("delivery takes about 7-10 business days in the US and 6-9 in Canada, printing or embroidery included"));
  assert.equal(PLACING_BUSINESS_DAYS, 2, "the placing time changed: update AGENTS_DELIVERY_LINES");
  assert.deepEqual(SLOWEST_BUSINESS_DAYS, { US: 10, CA: 9 }, "Printful's times changed: update AGENTS_DELIVERY_LINES");
});

test("people and agents can find the page: footer, sitemap and llms.txt", () => {
  assert.ok(read("app/components/layout/Footer.tsx").includes(`href="${AGENTS_PAGE_PATH}"`));
  assert.ok(sitemap().some((entry) => entry.url === `${SITE_URL}${AGENTS_PAGE_PATH}`));
  assert.ok(buildLlmsTxt().includes(`(${AGENTS_GUIDE_URL})`));
});

test("its own search title, description and share card", () => {
  assert.ok(AGENTS_PAGE_TITLE.length <= 60, `title is ${AGENTS_PAGE_TITLE.length} characters`);
  assert.ok(AGENTS_PAGE_DESCRIPTION.length <= 160, `description is ${AGENTS_PAGE_DESCRIPTION.length} characters`);
  assert.equal(AGENTS_SHARE_IMAGE.width, SHARE_CARD_SIZE.width);
  assert.equal(AGENTS_SHARE_IMAGE.height, SHARE_CARD_SIZE.height);
  assert.ok(existsSync(path.join(root, "public", AGENTS_SHARE_IMAGE.url)), "run `npm run share-cards -- agents`");
});

test("as the guide says, a dry run tells the agent when a piece ships to US addresses only", async () => {
  const usOnly = getProductByHandle("a-ok-blueprint-sweatshirt");
  assert.ok(usOnly, "the Blueprint Sweatshirt (US only in every color) is in the catalog");
  const item = usOnly.variants.edges.map((edge) => edge.node).find((node) => node.availableForSale);
  assert.ok(item);
  const saved = process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_SECRET_KEY;
  try {
    const body = { ...filledBody(true), cart: { items: [{ variantId: item.id, size: "M", quantity: 1 }] } };
    const response = await agentCheckout(post(body));
    assert.equal(response.status, 200);
    const quote = await response.json();
    assert.deepEqual(quote.shipping_countries, ["US"]);
    assert.match(quote.note, /US addresses only/);
  } finally {
    if (saved !== undefined) process.env.STRIPE_SECRET_KEY = saved;
  }
});
