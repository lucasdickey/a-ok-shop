// A paid download hands the buyer its file. The machine-payable sticker's page says it arrives
// "As a download", so its paid order's answer carries the link (in `downloads` and in the message),
// a repeat of the order carries it again, and the buyer's email gives it with no delivery time.
// Stripe, Redis and Resend are stand-ins.
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { AGENT_ONLY_TAG, getAgentProducts, orderDownloads } from "@/app/lib/catalog";
import { isArchiveDownloadPath } from "@/app/lib/downloads";
import { absoluteUrl } from "@/app/lib/site";
import { agentItemsMetadata } from "@/app/lib/mpp-items-metadata";
import { isClothing } from "@/app/lib/sizes";
import type { MPPItem, MPPOrderConfirmation } from "@/app/types/mpp";
import catalogData from "../product-catalog.json";

// @types/node 20 doesn't describe mock.module yet (Node 22.3+, --experimental-test-module-mocks).
const mockModule = (mock as unknown as {
  module: (specifier: string, options: { namedExports?: Record<string, unknown>; defaultExport?: unknown }) => void;
}).module.bind(mock);

// In-memory Redis with the commands kv.ts and mpp-order-store.ts use.
const redisData = new Map<string, string>();
class FakeRedis {
  async set(key: string, value: string, ...args: Array<string | number>) {
    if (args.includes("NX") && redisData.has(key)) return null;
    redisData.set(key, value);
    return "OK";
  }
  async setex(key: string, _seconds: number, value: string) {
    redisData.set(key, value);
    return "OK";
  }
  async get(key: string) {
    return redisData.get(key) ?? null;
  }
  async del(key: string) {
    return redisData.delete(key) ? 1 : 0;
  }
  async incr(key: string) {
    const next = Number(redisData.get(key) ?? 0) + 1;
    redisData.set(key, String(next));
    return next;
  }
  async expire() {
    return 1;
  }
}
mockModule("ioredis", { defaultExport: FakeRedis });

// Stripe stand-in: each payment the purchase creates is kept; the webhook's event is its body.
type Charged = { amount: number; metadata: Record<string, string> };
const charged: Charged[] = [];
/** The payments Stripe has, by id. */
const paid = new Map<string, object>();
mockModule("@/app/lib/stripe-client", {
  namedExports: {
    getStripeClient: () => ({
      webhooks: { constructEvent: (body: string) => JSON.parse(body) },
      paymentIntents: {
        // Stripe's own record of payments: none made before.
        list: async function* () {},
        search: async () => ({ data: [] }),
        create: async (params: Charged) => {
          charged.push(params);
          return { id: `pi_test_download_${charged.length}`, status: "succeeded", amount: params.amount, currency: "usd", created: 1765000000 };
        },
        retrieve: async (id: string) => paid.get(id),
      },
    }),
  },
});

// Resend stand-in: keeps each email's body by its Idempotency-Key.
const emails = new Map<string, { html: string; text: string }>();
globalThis.fetch = (async (_url: string, init: { headers: Record<string, string>; body: string }) => {
  emails.set(init.headers["Idempotency-Key"] ?? "", JSON.parse(init.body));
  return new Response(JSON.stringify({ id: "email_test" }), { status: 200 });
}) as typeof fetch;

// Loaded after the stand-ins above are in place.
const purchase = import("@/app/api/mpp/purchase/route");
const webhook = import("@/app/api/stripe/webhook/route");

process.env.STRIPE_SECRET_KEY = "sk_test_download";
process.env.STRIPE_NETWORK_ID = "profile_test_download";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_test";
process.env.RESEND_API_KEY = "re_test";
process.env.ORDER_NOTIFICATION_EMAIL = "owner@example.com";
process.env.REDIS_URL = "redis://test";

const STICKER = "a-ok-machine-payable-sticker";
const sticker = getAgentProducts().find((product) => product.handle === STICKER);
assert.ok(sticker, "the sticker is on sale to agents");
const stickerItem: MPPItem = { handle: STICKER, variantId: sticker.variants.edges[0].node.id, quantity: 1 };
const stickerUrl = absoluteUrl("/images/a-ok-8bit-retro.png");

function post(body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest("https://a-ok.ai/api/mpp/purchase", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

function credential(spt: string, challenge?: string): string {
  return `Payment ${Buffer.from(JSON.stringify({ challenge, payload: { spt } })).toString("base64url")}`;
}

async function quietly<T>(run: () => Promise<T>): Promise<T> {
  const { log, warn, error } = console;
  console.log = () => {};
  console.warn = () => {};
  console.error = () => {};
  try {
    return await run();
  } finally {
    Object.assign(console, { log, warn, error });
  }
}

/** Sends the webhook Stripe would send once an agent order with these items is paid; returns the buyer's email. */
async function paidEmail(id: string, items: MPPItem[], shipping: unknown = null) {
  const { POST: deliver } = await webhook;
  const intent = {
    id,
    object: "payment_intent",
    amount: 50,
    currency: "usd",
    created: 1765000000,
    livemode: false,
    receipt_email: "buyer@example.com",
    shipping,
    metadata: { source: "mpp-agent", agentId: "test-agent", customerEmail: "buyer@example.com", ...agentItemsMetadata(items) },
  };
  paid.set(id, { ...intent, status: "succeeded", amount_received: intent.amount });
  const answer = await quietly(() =>
    deliver(
      new NextRequest("https://a-ok.ai/api/stripe/webhook", {
        method: "POST",
        headers: { "stripe-signature": "t=1,v1=test" },
        body: JSON.stringify({ id: `evt_${id}`, type: "payment_intent.succeeded", data: { object: intent } }),
      })
    )
  );
  assert.equal(answer.status, 200);
  const email = emails.get(`mpp-confirmation-${id}`);
  assert.ok(email, "the buyer is emailed");
  return email;
}

test("every download in the catalog names its file: in public/, or in the private archive for one sold in the shop", () => {
  const products = catalogData.products.edges.map(({ node }) => node as { handle: string; tags: string[]; download?: string });
  for (const product of products) {
    const digital = product.tags.some((tag) => tag.toLowerCase() === "digital");
    if (!digital) {
      assert.equal(product.download, undefined, `${product.handle} is printed, so it has no download`);
      continue;
    }
    const file = product.download;
    // A download sold in the shop's own cart (the Desk Kit) names its file in the private print-files archive, which
    // no one opens without a signed, expiring link (app/lib/downloads.ts); an agent-only one (the sticker) is in public/.
    if (file && isArchiveDownloadPath(file)) {
      assert.ok(!product.tags.some((tag) => tag.toLowerCase() === AGENT_ONLY_TAG), `${product.handle}: an archive file is for the shop's own cart`);
      continue;
    }
    assert.ok(file && file.startsWith("/"), `${product.handle} names the site path of its file`);
    assert.ok(existsSync(path.join(process.cwd(), "public", file)), `${file} is served from public/`);
  }
});

test("orderDownloads: the sticker's file once, by its full address; printed items none", () => {
  assert.deepEqual(orderDownloads([stickerItem]), [{ handle: STICKER, title: "A-OK Machine-Payable Sticker", url: stickerUrl }]);
  assert.deepEqual(orderDownloads([stickerItem, { ...stickerItem, quantity: 2 }]).length, 1);
  assert.deepEqual(orderDownloads([{ handle: "a-ok-sovereign-tee" }]), []);
  assert.deepEqual(orderDownloads([{ handle: "no-such-product" }]), []);
});

test("a paid sticker order's answer hands over the file, and so does a repeat of it", async () => {
  const { POST } = await purchase;
  await quietly(async () => {
    const order = { items: [stickerItem], email: "buyer@example.com" };
    const challenge = await POST(post(order));
    assert.equal(challenge.status, 402);
    const { id } = await challenge.json();

    const paid = await POST(post(order, { Authorization: credential("spt_test_download", id) }));
    assert.equal(paid.status, 200);
    const confirmation: MPPOrderConfirmation = await paid.json();
    assert.deepEqual(confirmation.downloads, [{ handle: STICKER, title: "A-OK Machine-Payable Sticker", url: stickerUrl }]);
    assert.ok(confirmation.message.includes(stickerUrl), "the message names the link too");

    // Sent again (an agent that timed out): nothing new is charged, and the file is still handed over.
    const before = charged.length;
    const repeat = await POST(post(order, { Authorization: credential("spt_test_download_again", id) }));
    assert.equal(repeat.status, 200);
    const again: MPPOrderConfirmation = await repeat.json();
    assert.equal(again.repeat, true);
    assert.equal(charged.length, before, "nothing new was charged");
    assert.deepEqual(again.downloads, confirmation.downloads);
    assert.ok(again.message.includes(stickerUrl));
  });
});

test("a printed order's answer has no downloads", async () => {
  const { POST } = await purchase;
  const tee = getAgentProducts().find((product) => isClothing(product.productType, product.tags) && product.variants.edges.some((edge) => edge.node.availableForSale));
  assert.ok(tee);
  const shipping = { name: "Test Buyer", address: { line1: "1 Test St", city: "Portland", state: "OR", postal_code: "97201", country: "US" } };
  await quietly(async () => {
    for (const size of ["M", "L", "XL"]) {
      const variantId = tee.variants.edges.find((edge) => edge.node.availableForSale)!.node.id;
      const order = { items: [{ handle: tee.handle, variantId, quantity: 1, size }], email: "buyer@example.com", shipping };
      const challenge = await POST(post(order));
      if (challenge.status !== 402) continue;
      const { id } = await challenge.json();
      const paid = await POST(post(order, { Authorization: credential(`spt_test_tee_${size}`, id) }));
      assert.equal(paid.status, 200);
      const confirmation: MPPOrderConfirmation = await paid.json();
      assert.equal(confirmation.downloads, undefined);
      assert.ok(!confirmation.message.includes("Download"));
      return;
    }
    assert.fail("no size of the tee could be ordered");
  });
});

test("the buyer's email for a sticker gives the link, and no delivery time or gift note", async () => {
  const email = await paidEmail("pi_test_sticker_email", [stickerItem]);
  for (const body of [email.text, email.html]) {
    assert.ok(body.includes(stickerUrl), "the email links the file");
    assert.ok(!body.includes("made to order"), "nothing is made");
    assert.ok(!/gift note/i.test(body), "nothing is on its way");
  }
  assert.ok(email.html.includes(`<a href="${stickerUrl}">`));
});

test("the buyer's email for a printed order is as before: a delivery time and no download", async () => {
  const email = await paidEmail("pi_test_tee_email", [{ handle: "a-ok-sovereign-tee", variantId: "gid://a-ok/ProductVariant/1", quantity: 1, size: "M" }]);
  for (const body of [email.text, email.html]) {
    assert.ok(body.includes("made to order"));
    assert.ok(!body.includes("Download"));
  }
});

test("a sticker with a printed item: the link and the delivery time both", async () => {
  const email = await paidEmail("pi_test_mixed_email", [stickerItem, { handle: "a-ok-sovereign-tee", variantId: "gid://a-ok/ProductVariant/1", quantity: 1, size: "M" }]);
  assert.ok(email.text.includes(stickerUrl));
  assert.ok(email.text.includes("made to order"));
});
