import { test } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { getAgentProducts } from "@/app/lib/catalog";
import { listedForAgents } from "@/app/lib/fair-made";
import { toGoesWithCard } from "@/app/lib/goes-with";
import { isClothing, sizesOnSale } from "@/app/lib/sizes";
import { GET as mppProducts } from "@/app/api/mpp/products/route";
import { POST as mppPurchase } from "@/app/api/mpp/purchase/route";

/*
 * The machine-payments product list (/api/mpp/products) offers agents only sizes the purchase takes:
 * `sizes` is the sizes on sale in any color (sizesOnSale), and `sizesByColor` the sizes on sale in
 * each color, since White XS is off sale on the Bella + Canvas 3001 tees while other colors keep XS.
 * Before, it listed each blank's full sizes, so an agent was offered White XS and then refused.
 */

type Listed = {
  id: string;
  handle: string;
  sizes: string[];
  sizesByColor: Record<string, string[]>;
  variants: Array<{ id: string; title: string; available: boolean }>;
};

const catalog = listedForAgents(getAgentProducts());
const byHandle = (handle: string) => {
  const product = catalog.find((p) => p.handle === handle);
  assert.ok(product, `${handle} is listed for agents`);
  return product;
};

type Variant = (typeof catalog)[number]["variants"]["edges"][number]["node"];
const optionOf = (variant: Variant, name: string) =>
  variant.selectedOptions?.find((option) => option.name.toLowerCase() === name)?.value;

async function listed(): Promise<Listed[]> {
  const response = await mppProducts(new NextRequest("https://a-ok.ai/api/mpp/products"));
  assert.equal(response.status, 200);
  return ((await response.json()) as { products: Listed[] }).products;
}

const usAddress = {
  name: "Test Buyer",
  address: { line1: "1 Test St", city: "Portland", state: "OR", postal_code: "97201", country: "US" },
};

function purchase(item: { handle: string; variantId: string; size?: string }) {
  return mppPurchase(
    new NextRequest("https://a-ok.ai/api/mpp/purchase", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ items: [{ ...item, quantity: 1 }], email: "buyer@example.com", shipping: usAddress, dry_run: true }),
    })
  );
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

test("every size listed, overall and per color, has a variant on sale in that color and size", async () => {
  for (const item of await listed()) {
    const product = byHandle(item.handle);
    assert.deepEqual(item.sizes, sizesOnSale(product), `${item.handle}: sizes are the sizes on sale`);
    if (!isClothing(product.productType, product.tags)) {
      assert.deepEqual(item.sizesByColor, {}, `${item.handle} takes no size`);
      continue;
    }
    const variants = product.variants.edges.map((edge) => edge.node);
    for (const [color, sizes] of Object.entries(item.sizesByColor)) {
      assert.ok(sizes.length > 0, `${item.handle} ${color} lists some size`);
      for (const size of sizes) {
        assert.ok(item.sizes.includes(size), `${item.handle} ${color} ${size} is among its sizes`);
        const sized = variants.filter((v) => optionOf(v, "color") === color && optionOf(v, "size"));
        if (sized.length === 0) continue; // A color whose variants carry no size keeps every size.
        assert.ok(
          sized.some((v) => optionOf(v, "size") === size && v.availableForSale),
          `${item.handle} ${color} ${size} is on sale`
        );
      }
    }
  }
});

test("White lists no XS on the tees, where other colors keep it", async () => {
  const items = await listed();
  const tee = items.find((p) => p.handle === "a-ok-long-running-tee");
  assert.ok(tee, "the Long Running tee is listed");
  assert.deepEqual(tee.sizes, ["XS", "S", "M", "L", "XL", "2XL"], "XS is on sale in some color");
  assert.deepEqual(tee.sizesByColor.White, ["S", "M", "L", "XL", "2XL"]);
  assert.ok(
    Object.entries(tee.sizesByColor).some(([color, sizes]) => color !== "White" && sizes.includes("XS")),
    "another color keeps XS"
  );

  // Sold only in White, so it lists no XS at all.
  const whiteOnly = items.find((p) => p.handle === "a-ok-virtual-machine-tee");
  assert.ok(whiteOnly, "the Virtual Machine tee is listed");
  assert.deepEqual(whiteOnly.sizes, ["S", "M", "L", "XL", "2XL"]);
  assert.deepEqual(whiteOnly.sizesByColor, { White: ["S", "M", "L", "XL", "2XL"] });
});

test("a color with no size on sale is left out of sizesByColor", async () => {
  for (const item of await listed()) {
    const product = byHandle(item.handle);
    if (!isClothing(product.productType, product.tags)) continue;
    const colors = Array.from(new Set(product.variants.edges.map((edge) => optionOf(edge.node, "color")).filter(Boolean)));
    for (const color of colors) {
      const onSale = product.variants.edges.some((edge) => optionOf(edge.node, "color") === color && edge.node.availableForSale);
      assert.equal(color! in item.sizesByColor, onSale, `${item.handle} ${color}`);
    }
  }
});

test("the purchase takes every listed color and size, and names only those when it refuses one", async () => {
  const items = await listed();
  await withoutStripe(async () => {
    for (const handle of ["a-ok-long-running-tee", "a-ok-virtual-machine-tee"]) {
      const item = items.find((p) => p.handle === handle);
      assert.ok(item, `${handle} is listed`);
      const product = byHandle(handle);
      for (const [color, sizes] of Object.entries(item.sizesByColor)) {
        const variant = product.variants.edges.map((e) => e.node).find((v) => optionOf(v, "color") === color && v.availableForSale);
        assert.ok(variant, `${handle} has a ${color} variant on sale`);
        for (const size of sizes) {
          const response = await purchase({ handle, variantId: variant.id, size });
          assert.notEqual(response.status, 400, `${handle} ${color} ${size}: ${(await response.clone().text()).slice(0, 200)}`);
        }
      }
    }

    const white = byHandle("a-ok-long-running-tee").variants.edges
      .map((e) => e.node)
      .find((v) => optionOf(v, "color") === "White" && v.availableForSale);
    assert.ok(white, "the Long Running tee comes in White");
    for (const size of [undefined, "XS", "3XL"]) {
      const response = await purchase({ handle: "a-ok-long-running-tee", variantId: white.id, size });
      assert.equal(response.status, 400, `White ${size ?? "with no size"} is refused`);
      const { error } = (await response.json()) as { error: string };
      assert.match(error, /in White/, `White ${size ?? "with no size"}: ${error}`);
      assert.match(error, /S, M, L, XL, 2XL/, `White ${size ?? "with no size"}: ${error}`);
      assert.doesNotMatch(error, /XS,/, `White ${size ?? "with no size"} names no XS: ${error}`);
    }
  });
});

test("goes-with picks carry the sizes on sale, not the blank's", () => {
  const whiteOnly = byHandle("a-ok-virtual-machine-tee");
  assert.deepEqual(toGoesWithCard(whiteOnly, { kind: "theme" }).sizes, ["S", "M", "L", "XL", "2XL"]);
});
