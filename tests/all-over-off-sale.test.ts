import { test } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import catalogData from "../product-catalog.json";
import { getAgentProducts, getAllProducts, getProductByHandle, type Product } from "@/app/lib/catalog";
import { pickGoesWithCart } from "@/app/lib/goes-with";
import { topicLinksFor } from "@/app/lib/topic-links";
import { priceStoreCart } from "@/app/lib/store-checkout";
import { GET as storefront } from "@/app/api/storefront/route";
import { POST as catalogCheckout } from "@/app/api/catalog/checkout/route";
import { POST as agentCheckout } from "@/app/api/acp/checkout/route";
import { POST as mppPurchase } from "@/app/api/mpp/purchase/route";

/*
 * The all-over prints (printed edge to edge, cut and sewn by Printful) need a product template saved in
 * Printful before an order can go there by itself, and none exists. The owner took them off sale on
 * 10 December 2026, "for now": each is archived in product-catalog.json, its record and files kept.
 *
 * They are found by how they print (`printful.placement`), not by name, so a new all-over product is
 * covered too. To bring one back, delete its `"archived": true`, and change this test.
 */

const products = (catalogData as unknown as { products: { edges: Array<{ node: Product }> } }).products.edges.map((e) => e.node);
const allOver = products.filter((product) => product.printful?.placement === "all-over");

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

/** A cart line as the browser saved it before the product came off sale. */
const savedLine = (product: Product) => {
  const variant = product.variants.edges[0].node;
  const size = variant.selectedOptions.find((option) => option.name.toLowerCase() === "size")?.value ?? "M";
  return { handle: product.handle, variantId: variant.id, quantity: 1, size };
};

test("the all-over prints are found by how they print: the six known on 10 December 2026", () => {
  assert.deepEqual(allOver.map((product) => product.handle).sort(), [
    "a-ok-caps-lock-tee",
    "a-ok-data-augmentation-tee",
    "a-ok-infinite-monkeys-tee",
    "a-ok-multithreaded-hoodie",
    "a-ok-multithreaded-tee",
    "a-ok-paperclip-maximizer-hoodie",
  ]);
  for (const product of allOver) {
    assert.equal(product.archived, true, `${product.handle} is archived`);
    // Kept for its return and for past orders: its record still resolves when asked for archived ones.
    assert.ok(getProductByHandle(product.handle, { includeArchived: true }), product.handle);
  }
});

test("no all-over print can be added to the cart", async () => {
  const shop = getAllProducts();
  const storefrontHandles = ((await (await storefront()).json()) as { products: Array<{ handle: string }> }).products.map((p) => p.handle);

  for (const product of allOver) {
    const { handle } = product;
    // No product page (its address shows the shop's not-found page), so no Add to cart button.
    assert.equal(getProductByHandle(handle), null, `${handle} has no product page`);
    // In no list a person or an agent adds from: the shop, the agents' feeds, and the storefront the in-page agent's add_to_cart reads.
    assert.ok(!shop.some((p) => p.handle === handle), `${handle} is not in the shop`);
    assert.ok(!getAgentProducts().some((p) => p.handle === handle), `${handle} is not offered to agents`);
    assert.ok(!storefrontHandles.includes(handle), `${handle} is not in the storefront`);
    // No topic page or agent page links it, and no cart add-on suggests it.
    assert.deepEqual(topicLinksFor(handle), [], handle);
  }
  for (const product of shop) {
    for (const pick of pickGoesWithCart([product], shop)) {
      assert.ok(!allOver.some((p) => p.handle === pick.product.handle), `${product.handle} suggests ${pick.product.handle}`);
    }
  }

  // A cart saved in the browser before 10 December still holding one is refused at every checkout, by name.
  const saved = { key: process.env.STRIPE_SECRET_KEY, net: process.env.STRIPE_NETWORK_ID };
  try {
    for (const product of allOver) {
      const line = savedLine(product);
      const priced = priceStoreCart([line]);
      assert.ok("error" in priced, product.handle);
      assert.equal(priced.error, `${product.title} is no longer available. Remove it from your cart.`);

      delete process.env.STRIPE_SECRET_KEY;
      const store = await quietly(() => catalogCheckout(post("https://a-ok.ai/api/catalog/checkout", { items: [line], dry_run: true })));
      assert.equal(store.status, 400, product.handle);
      assert.equal((await store.json()).error, priced.error);
      const agent = await quietly(() => agentCheckout(post("https://a-ok.ai/api/acp/checkout", { cart: { items: [line] }, dry_run: true })));
      assert.equal(agent.status, 400, product.handle);

      process.env.STRIPE_SECRET_KEY = "sk_test_all_over";
      process.env.STRIPE_NETWORK_ID = "net_all_over";
      const machine = await quietly(() =>
        mppPurchase(
          post("https://a-ok.ai/api/mpp/purchase", {
            items: [line],
            shipping: { name: "Test Buyer", address: { line1: "1 Test St", city: "Testville", state: "CA", postal_code: "94110", country: "US" } },
          })
        )
      );
      assert.equal(machine.status, 404, product.handle);
    }
  } finally {
    if (saved.key === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = saved.key;
    if (saved.net === undefined) delete process.env.STRIPE_NETWORK_ID;
    else process.env.STRIPE_NETWORK_ID = saved.net;
  }
});
