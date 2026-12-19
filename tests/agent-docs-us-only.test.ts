import { test } from "node:test";
import assert from "node:assert/strict";
import type Stripe from "stripe";
import { NextRequest } from "next/server";
import { buildProductMarkdown } from "@/app/lib/agent-docs";
import { AGENTS_SOURCE_TAG, buildAgentsGuide } from "@/app/lib/agents-page";
import { getAllProducts, isShopOnlyDownload, type SimpleProduct } from "@/app/lib/catalog";
import { buildCheckoutLabels } from "@/app/lib/checkout-labels";
import { getSourceTag, parseSourceTag, rememberSourceTag, sourceTagFromSearch } from "@/app/lib/source-tag";
import { createStoreCheckoutSession } from "@/app/lib/store-checkout";
import { isUsOnly, US_ONLY, usOnlyColors } from "@/app/lib/us-only";
import { POST as agentCheckout } from "@/app/api/acp/checkout/route";

/*
 * Each product's markdown guide for AI agents names the colors that ship to the US only, from
 * the rule in app/lib/us-only.ts, and its ACP checkout example carries the "agents" source tag,
 * so a sale an agent makes from a guide shows "Came from: agents" in the owner's order email.
 */

const option = (node: { selectedOptions?: Array<{ name: string; value: string }> }, name: string) =>
  node.selectedOptions?.find((o) => o.name.toLowerCase() === name)?.value;

/** The colors a product sells, read from the catalog here rather than from the guide's code. */
function sellableColors(product: SimpleProduct): string[] {
  const values = product.options?.find((o) => o.name.toLowerCase() === "color")?.values ?? [];
  const nodes = product.variants.edges.map((edge) => edge.node);
  return values.filter((color) => nodes.some((node) => node.availableForSale && option(node, "color") === color));
}

function guide(handle: string): string {
  const markdown = buildProductMarkdown(handle);
  assert.ok(markdown, `${handle} has a guide`);
  return markdown;
}

/** The colors a guide's "Ships to" line names as US-only ("all" when the whole product is). */
function guideUsOnly(markdown: string, handle: string): "all" | string[] {
  const line = markdown.split("\n").find((text) => text.startsWith("- Ships to: "));
  assert.ok(line, `${handle}'s guide has a "Ships to" line`);
  if (line.startsWith("- Ships to: the US only")) return "all";
  assert.ok(line.startsWith("- Ships to: the US and Canada"), `${handle}: ${line}`);
  const named = line.match(/, but (.+?) ships? to the US only/);
  return named ? named[1].split(/, | and /) : [];
}

// A download sold in the shop's own cart only (the Desk Kit) has a guide with no colors, shipping or agent
// checkout, by design: tests/cart-downloads.test.ts reads it.
const withGuides = getAllProducts().filter((product) => !isShopOnlyDownload(product.handle) && buildProductMarkdown(product.handle));

test("every product guide names exactly the colors the US-only rule keeps to the US", () => {
  assert.ok(withGuides.length > 10);
  for (const product of withGuides) {
    const colors = sellableColors(product);
    const slow = usOnlyColors(product.handle, colors);
    const whole = colors.length === 0 ? isUsOnly(product.handle) : slow.length === colors.length;
    assert.deepEqual(guideUsOnly(guide(product.handle), product.handle), whole ? "all" : slow, product.handle);
  }
});

test("each product in the US-only rule that has a guide says so in it", () => {
  // A US-only color off sale in every size (the Backprop tee's Bone) has nothing to say.
  const listed = withGuides.filter(
    (product) =>
      US_ONLY[product.handle] &&
      (US_ONLY[product.handle].colors === "all" || usOnlyColors(product.handle, sellableColors(product)).length > 0)
  );
  assert.ok(listed.length > 0);
  for (const product of listed) {
    const said = guideUsOnly(guide(product.handle), product.handle);
    assert.ok(said === "all" || said.length > 0, `${product.handle}'s guide names its US-only colors`);
  }
});

test("a product with one slow color names it, and keeps Canada for the rest", () => {
  const markdown = guide("a-ok-all-angles-tee");
  assert.deepEqual(guideUsOnly(markdown, "a-ok-all-angles-tee"), ["Natural"]);
  assert.match(markdown, /- Ships to: the US and Canada, but Natural ships to the US only/);
});

function post(url: string, body: unknown) {
  return new NextRequest(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function withoutStripe<T>(run: () => Promise<T>): Promise<T> {
  const saved = process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_SECRET_KEY;
  try {
    return await run();
  } finally {
    if (saved !== undefined) process.env.STRIPE_SECRET_KEY = saved;
  }
}

/** The guide's ACP example body, with a real variant and size filled in. */
function acpExample(markdown: string, variantId: string, size: string): Record<string, unknown> {
  const example = markdown.match(/POST \S+\/api\/acp\/checkout with `([^`]+)`/);
  assert.ok(example, "the guide shows an ACP checkout body");
  return JSON.parse(example[1].replace("<a variant ID below>", variantId).replace("<shopper's size>", size));
}

/** One variant on sale in each color, and a size the guide lists (M when it has it). */
function variantsByColor(product: SimpleProduct, markdown: string) {
  const sizes = markdown.match(/^- Sizes: ([^(\n]+)/m)?.[1].trim().split(", ") ?? [];
  const size = sizes.includes("M") ? "M" : sizes[0] ?? "M";
  const nodes = product.variants.edges.map((edge) => edge.node).filter((node) => node.availableForSale);
  const colors = sellableColors(product);
  return (colors.length > 0 ? colors : [undefined]).map((color) => ({
    color,
    variantId: (color ? nodes.find((node) => option(node, "color") === color) : nodes[0])!.id,
    size,
  }));
}

test("what each guide says about a color is what the agent checkout's dry run answers", async () => {
  await withoutStripe(async () => {
    for (const product of withGuides) {
      const markdown = guide(product.handle);
      const said = guideUsOnly(markdown, product.handle);
      for (const { color, variantId, size } of variantsByColor(product, markdown)) {
        const body = { ...acpExample(markdown, variantId, size), dry_run: true };
        const response = await agentCheckout(post("https://a-ok.ai/api/acp/checkout", body));
        const where = `${product.handle} in ${color ?? "its only color"}`;
        assert.equal(response.status, 200, `${where}: ${JSON.stringify(await response.clone().json())}`);
        const usOnly = said === "all" || (color !== undefined && said.includes(color));
        assert.deepEqual((await response.json()).shipping_countries, usOnly ? ["US"] : ["US", "CA"], where);
      }
    }
  });
});

test("every guide's ACP example carries the agents source tag, the same as the /agents guide's", () => {
  assert.equal(AGENTS_SOURCE_TAG, "agents");
  for (const product of withGuides) {
    const markdown = guide(product.handle);
    const body = acpExample(markdown, "variant", "M") as { metadata?: Record<string, unknown> };
    assert.equal(body.metadata?.source_tag, AGENTS_SOURCE_TAG, product.handle);
  }
  assert.equal(parseSourceTag(AGENTS_SOURCE_TAG), AGENTS_SOURCE_TAG);
});

test("the agents tag from a guide's example reaches the Stripe session the agent checkout opens", async () => {
  const created: Stripe.Checkout.SessionCreateParams[] = [];
  const stripe = {
    checkout: {
      sessions: {
        create: async (params: Stripe.Checkout.SessionCreateParams) => {
          created.push(params);
          return { id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1", metadata: params.metadata };
        },
        list: async () => ({ data: [] }),
      },
    },
  } as unknown as Stripe;
  const markdown = guide("a-ok-all-angles-tee");
  const product = withGuides.find((p) => p.handle === "a-ok-all-angles-tee")!;
  const [{ variantId }] = variantsByColor(product, markdown);
  const body = acpExample(markdown, variantId, "M") as { metadata: Record<string, string> };
  // As app/api/acp/checkout/route.ts passes them: the agent's metadata, then the shop's labels.
  const result = await createStoreCheckoutSession(stripe, [{ variantId, quantity: 1, size: "M" }], {
    baseUrl: "https://a-ok.ai",
    metadata: { ...body.metadata, source: "acp-api" },
    labels: buildCheckoutLabels({ channel: "agent_api", country: null }),
  });
  assert.ok(!("error" in result));
  assert.equal(created[0].metadata?.source_tag, "agents");
});

/** The "How to buy" line that starts with `start`. */
function howToBuy(markdown: string, start: string): string {
  const line = markdown.split("\n").find((text) => text.startsWith(start));
  assert.ok(line, `the guide has a line starting "${start}"`);
  return line;
}

test("every guide's web-page and WebMCP routes open the product's own address with the agents tag", () => {
  for (const product of withGuides) {
    const markdown = guide(product.handle);
    for (const start of ["- On the web page:", "- In a WebMCP browser:"]) {
      const address = howToBuy(markdown, start).match(/open (https:\/\/\S+?),? /)?.[1];
      assert.ok(address, `${product.handle}: ${start} names an address to open`);
      const url = new URL(address);
      assert.equal(url.pathname, `/products/${product.handle}`, product.handle);
      assert.equal(sourceTagFromSearch(url.search), AGENTS_SOURCE_TAG, product.handle);
    }
  }
});

test("landing on a guide's tagged address starts the visit with the agents tag", () => {
  const kept = new Map<string, string>();
  const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
  const address = howToBuy(guide("a-ok-all-angles-tee"), "- On the web page:").match(/open (https:\/\/\S+?),? /)![1];
  rememberSourceTag(new URL(address).search, storage);
  assert.equal(getSourceTag(storage), AGENTS_SOURCE_TAG);
});

/** Each tool's first place in `text`, which must be in this order. */
function inOrder(text: string, names: string[], where: string) {
  const at = names.map((name) => text.indexOf(`\`${name}\``));
  assert.ok(at.every((i) => i >= 0), `${where} names ${names.join(", ")}`);
  assert.deepEqual([...at].sort((a, b) => a - b), at, `${where}: ${names.join(" before ")}`);
}

test("the product guides tell a browser agent to check the cart before checkout", () => {
  for (const product of withGuides) {
    const markdown = guide(product.handle);
    inOrder(howToBuy(markdown, "- In a WebMCP browser:"), ["add_to_cart", "view_cart", "begin_checkout"], product.handle);
    assert.match(howToBuy(markdown, "- In a WebMCP browser:"), /`update_cart_item` with quantity 0/);
    assert.match(howToBuy(markdown, "- On the web page:"), /open the cart and remove anything the shopper didn't choose, then check out/);
  }
});

test("the /agents guide tells a browser agent to check the cart before checkout", () => {
  const browser = buildAgentsGuide(new Date("2026-12-09T12:00:00Z")).split("## In a browser instead")[1].split("\n## ")[0];
  inOrder(browser, ["add_to_cart", "view_cart", "begin_checkout"], "/agents guide");
  assert.match(browser, /earlier visit/);
  assert.match(browser, /`update_cart_item` with quantity 0/);
  assert.match(browser, /open the cart before checkout/);
});
