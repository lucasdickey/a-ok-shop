import { test } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { getAgentProducts, getAllProducts, getProductByHandle } from "@/app/lib/catalog";
import { getClothingSizes, isClothing, sizesOnSale } from "@/app/lib/sizes";
import { GET as acpCatalog } from "@/app/api/acp/catalog/route";
import { GET as mppCatalog } from "@/app/api/mpp/catalog/route";
import { GET as catalogList } from "@/app/api/catalog/route";
import { GET as catalogOne } from "@/app/api/catalog/[handle]/route";

/*
 * The agent catalog feeds offer only the sizes a garment is sold in (sizesOnSale in app/lib/sizes.ts),
 * never the catalog's raw size list, which can name a size checkout refuses:
 *   - The Operator Turnaround hoodie's blank, the Stanley/Stella Chaser, has no XS.
 *   - The Virtual Machine tee comes in White only, and White XS is off sale.
 * Both list XS in product-catalog.json's Size option.
 */

const SHORT = ["a-ok-operator-turnaround-hoodie", "a-ok-virtual-machine-tee"];
// Off sale until its art is redrawn: read from its kept record, and in no feed at all.
const OFF_SALE = new Set(["a-ok-operator-turnaround-hoodie"]);

type FeedOption = { name: string; values: string[] };
type FeedProduct = { handle: string; productType?: string; tags?: string[]; options?: FeedOption[] };

const request = (url: string) => new NextRequest(url);
const sizeValues = (product: { options?: FeedOption[] }) =>
  product.options?.find((option) => option.name.toLowerCase() === "size")?.values;

async function feeds(): Promise<Array<{ name: string; products: FeedProduct[]; variantsOf: (p: any) => Array<{ size?: string; available: boolean }> }>> {
  const acp = await (await acpCatalog(request("https://a-ok.ai/api/acp/catalog"))).json();
  const mpp = await (await mppCatalog(request("https://a-ok.ai/api/mpp/catalog"))).json();
  const list = await (await catalogList(request("https://a-ok.ai/api/catalog"))).json();
  const sizeOf = (options: Array<{ name: string; value: string }> = []) =>
    options.find((o) => o.name.toLowerCase() === "size")?.value;
  const catalogVariants = (p: any) =>
    p.variants.edges.map(({ node }: any) => ({ size: sizeOf(node.selectedOptions), available: node.availableForSale }));
  return [
    {
      name: "/api/acp/catalog",
      products: acp.catalog.products,
      variantsOf: (p) =>
        p.variants.map((v: any) => ({
          size: Object.entries(v.attributes as Record<string, string>).find(([k]) => k.toLowerCase() === "size")?.[1],
          available: v.availableForSale,
        })),
    },
    {
      name: "/api/mpp/catalog",
      products: mpp.products,
      variantsOf: (p) => p.variants.map((v: any) => ({ size: sizeOf(v.options), available: v.available })),
    },
    { name: "/api/catalog", products: list.products, variantsOf: catalogVariants },
  ];
}

test("the catalog's raw Size option names XS for both garments, which they don't sell", () => {
  for (const handle of SHORT) {
    const product = getProductByHandle(handle, { includeArchived: OFF_SALE.has(handle) });
    assert.ok(product, `${handle} is in the catalog`);
    assert.ok(sizeValues(product)?.includes("XS"), `${handle}'s raw Size option still names XS`);
    assert.deepEqual(sizesOnSale(product), ["S", "M", "L", "XL", "2XL"], `${handle} sells S-2XL`);
  }
});

test("no agent catalog feed offers XS on the Operator Turnaround hoodie or the Virtual Machine tee", async () => {
  for (const feed of await feeds()) {
    for (const handle of SHORT) {
      const product = feed.products.find((p) => p.handle === handle);
      if (OFF_SALE.has(handle)) {
        assert.equal(product, undefined, `${feed.name} lists ${handle}, which is off sale`);
        continue;
      }
      assert.ok(product, `${feed.name} lists ${handle}`);
      assert.deepEqual(sizeValues(product), ["S", "M", "L", "XL", "2XL"], `${feed.name}: ${handle}'s sizes`);
      for (const variant of feed.variantsOf(product)) {
        if (variant.size === "XS") assert.equal(variant.available, false, `${feed.name}: ${handle} XS reads off sale`);
      }
    }
  }
  for (const handle of SHORT) {
    const response = await catalogOne(request(`https://a-ok.ai/api/catalog/${handle}`), { params: Promise.resolve({ handle }) });
    if (OFF_SALE.has(handle)) {
      assert.equal(response.status, 404, `/api/catalog/${handle} answers not found while it is off sale`);
      continue;
    }
    const one = await response.json();
    assert.deepEqual(sizeValues(one.product), ["S", "M", "L", "XL", "2XL"], `/api/catalog/${handle}'s sizes`);
  }
});

test("every agent catalog feed's sizes are ones checkout sells, for every product", async () => {
  const source = new Map([...getAllProducts(), ...getAgentProducts()].map((p) => [p.handle, p]));
  for (const feed of await feeds()) {
    assert.ok(feed.products.length > 0, `${feed.name} lists products`);
    for (const fed of feed.products) {
      const product = source.get(fed.handle);
      assert.ok(product, `${feed.name}: ${fed.handle} is in the catalog`);
      if (!isClothing(product.productType, product.tags)) continue;
      const onSale = sizesOnSale(product);
      for (const size of sizeValues(fed) ?? []) {
        assert.ok(onSale.includes(size), `${feed.name}: ${fed.handle} offers ${size}, not on sale`);
      }
      const blank = getClothingSizes(product);
      for (const variant of feed.variantsOf(fed)) {
        if (variant.available && variant.size) {
          assert.ok(blank.includes(variant.size), `${feed.name}: ${fed.handle} sells ${variant.size}, not on its blank`);
        }
      }
    }
  }
});
