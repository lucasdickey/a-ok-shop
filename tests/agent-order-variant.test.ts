import { test } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { findCatalogVariant, getProductByHandle } from "@/app/lib/catalog";
import { getStripeClient } from "@/app/lib/stripe-client";
import { planPrintfulOrder, type FulfilmentOrder, type PrintfulSettings } from "@/app/lib/printful";
import { POST as mppPurchase } from "@/app/api/mpp/purchase/route";
import type { MPPItem } from "@/app/types/mpp";

/*
 * An agent sends a variant id and, beside it, a size. If the two disagree (the Red M variant with
 * size L), the purchase uses the Red L variant, so the paid order plans as a whole Printful order
 * instead of falling back to a hand order ("the catalog variant is size M, the order says L").
 */

const TEE = "a-ok-sovereign-tee";

const SETTINGS: PrintfulSettings = {
  token: "test-printful-token",
  redis: true,
  autoConfirm: false,
  sendTestOrders: false,
  printFilesToken: "test-github-token",
  siteUrl: "https://a-ok.ai",
};

const usAddress = {
  name: "Test Buyer",
  address: { line1: "1 Test St", city: "Portland", state: "OR", postal_code: "97201", country: "US" },
};

function variantId(handle: string, color: string, size: string): string {
  const product = getProductByHandle(handle);
  assert.ok(product, `${handle} is in the catalog`);
  const option = (node: (typeof product.variants.edges)[number]["node"], name: string) =>
    node.selectedOptions?.find((o) => o.name.toLowerCase() === name)?.value;
  const variant = product.variants.edges.find(({ node }) => option(node, "color") === color && option(node, "size") === size)?.node;
  assert.ok(variant, `${handle} has a ${color} / ${size} variant`);
  return variant.id;
}

function post(body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest("https://a-ok.ai/api/mpp/purchase", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

/** The Authorization header an agent's wallet sends with a payment token. */
function paymentHeader(): string {
  const credential = { payload: { spt: "spt_test_variant" } };
  return `Payment ${Buffer.from(JSON.stringify(credential)).toString("base64url")}`;
}

/** An agent order line as the Stripe webhook builds it from the payment's metadata (toMPPOrder). */
function webhookLine(item: MPPItem): FulfilmentOrder["items"][number] {
  const found = findCatalogVariant(item.variantId);
  assert.ok(found, `${item.variantId} is in the catalog`);
  const { product, variant } = found;
  return {
    name: product.title,
    quantity: item.quantity,
    size: item.size ?? "",
    color: variant.selectedOptions?.find((o) => o.name.toLowerCase() === "color")?.value ?? "",
    variantId: item.variantId,
    sku: variant.sku ?? "",
    amountTotal: Math.round(parseFloat(variant.price.amount) * 100) * item.quantity,
  };
}

function agentOrder(items: MPPItem[]): FulfilmentOrder {
  return {
    sessionId: "pi_test_variant",
    paymentIntentId: "pi_test_variant",
    livemode: false,
    customerName: "test-agent",
    customerEmail: "buyer@example.com",
    customerPhone: "",
    shippingName: usAddress.name,
    shippingAddress: usAddress.address,
    items: items.map(webhookLine),
  };
}

async function quietly<T>(run: () => Promise<T>): Promise<T> {
  const { log, warn } = console;
  console.log = () => {};
  console.warn = () => {};
  try {
    return await run();
  } finally {
    console.log = log;
    console.warn = warn;
  }
}

test("an agent's variant of another size is swapped for the one in the size chosen, and plans as a whole Printful order", async () => {
  const saved = { key: process.env.STRIPE_SECRET_KEY, net: process.env.STRIPE_NETWORK_ID };
  process.env.STRIPE_SECRET_KEY = "sk_test_variant";
  process.env.STRIPE_NETWORK_ID = "net_variant";
  const stripe = getStripeClient();
  assert.ok(stripe);
  const charged: Array<{ amount: number; metadata: Record<string, string> }> = [];
  Object.assign(stripe.paymentIntents, {
    // Stripe's own record of payments: none made before.
    list: async function* () {},
    search: async () => ({ data: [] }),
    create: async (params: { amount: number; metadata: Record<string, string> }) => {
      charged.push(params);
      return { id: "pi_test_variant", status: "succeeded", amount: params.amount, currency: "usd", created: 1765000000 };
    },
  });

  try {
    await quietly(async () => {
      const sent = { handle: TEE, variantId: variantId(TEE, "Red", "M"), quantity: 1, size: "L" };

      // The payment request already names the L variant.
      const challenge = await mppPurchase(post({ items: [sent], shipping: usAddress }));
      assert.equal(challenge.status, 402);
      const request = JSON.parse(Buffer.from((await challenge.json()).request, "base64url").toString("utf8"));
      assert.equal(request.items[0].variantId, variantId(TEE, "Red", "L"));

      // Paid: the order Stripe records (and the webhook reads) carries the L variant and size L.
      const paid = await mppPurchase(post({ items: [sent], shipping: usAddress }, { Authorization: paymentHeader() }));
      assert.equal(paid.status, 200);
      assert.equal(charged.length, 1);
      assert.equal(charged[0].amount, 3000, "same price as before: every size of this tee costs the same, and ships free");
      const recorded: MPPItem[] = JSON.parse(charged[0].metadata.items);
      assert.deepEqual(recorded, [{ handle: TEE, variantId: variantId(TEE, "Red", "L"), quantity: 1, size: "L" }]);
      assert.equal((await paid.json()).items[0].variantId, variantId(TEE, "Red", "L"), "the agent is told which variant it bought");

      const plan = planPrintfulOrder(agentOrder(recorded), SETTINGS);
      assert.equal(plan.kind, "order", plan.kind === "by-hand" ? plan.reasons.join("; ") : "");
      assert.ok(plan.kind === "order");
      assert.equal(plan.request.items.length, 1);
      assert.equal(plan.request.items[0].variant_id, 4143, "Printful's Red L, not Red M (4142)");
    });
  } finally {
    if (saved.key === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = saved.key;
    if (saved.net === undefined) delete process.env.STRIPE_NETWORK_ID;
    else process.env.STRIPE_NETWORK_ID = saved.net;
  }
});

test("without the swap, the same line would have gone to a hand order", () => {
  const unswapped: MPPItem = { handle: TEE, variantId: variantId(TEE, "Red", "M"), quantity: 1, size: "L" };
  const plan = planPrintfulOrder(agentOrder([unswapped]), SETTINGS);
  assert.equal(plan.kind, "by-hand");
  assert.ok(plan.kind === "by-hand");
  assert.match(plan.reasons[0], /the catalog variant is size M, the order says L/);
});

test("the size chosen decides: an off-sale size is still refused, and an off-sale variant id with a size on sale is swapped", async () => {
  const saved = { key: process.env.STRIPE_SECRET_KEY, net: process.env.STRIPE_NETWORK_ID };
  process.env.STRIPE_SECRET_KEY = "sk_test_variant";
  process.env.STRIPE_NETWORK_ID = "net_variant";
  try {
    await quietly(async () => {
      // White XS is off sale on this tee's blank (Printful is out of it).
      const refused = await mppPurchase(
        post({ items: [{ handle: TEE, variantId: variantId(TEE, "White", "M"), quantity: 1, size: "XS" }], shipping: usAddress })
      );
      assert.equal(refused.status, 400);
      assert.match((await refused.json()).error, /in White comes in S, M, L, XL, 2XL/);

      const swapped = await mppPurchase(
        post({ items: [{ handle: TEE, variantId: variantId(TEE, "White", "XS"), quantity: 1, size: "S" }], shipping: usAddress })
      );
      assert.equal(swapped.status, 402);
      const request = JSON.parse(Buffer.from((await swapped.json()).request, "base64url").toString("utf8"));
      assert.equal(request.items[0].variantId, variantId(TEE, "White", "S"));
    });
  } finally {
    if (saved.key === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = saved.key;
    if (saved.net === undefined) delete process.env.STRIPE_NETWORK_ID;
    else process.env.STRIPE_NETWORK_ID = saved.net;
  }
});
