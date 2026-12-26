// A "was" price tells a buyer the item really sold for more. Nothing records that any product did, so none carries
// one: /api/acp/catalog, /api/mpp/catalog, /api/catalog and /api/catalog/<handle> pass a record's compareAtPrice on.
// To add one, first keep a dated record of the item on sale at that price, then name the product and the record here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { GET as acpCatalog } from "@/app/api/acp/catalog/route";
import { GET as catalogOne } from "@/app/api/catalog/[handle]/route";
import { GET as catalogList } from "@/app/api/catalog/route";
import { GET as mppCatalog } from "@/app/api/mpp/catalog/route";
import catalogData from "../product-catalog.json";

type Money = { amount: string } | null | undefined;
type Node = {
  handle: string;
  compareAtPriceRange?: { minVariantPrice: Money; maxVariantPrice: Money };
  variants: { edges: Array<{ node: { title: string; compareAtPrice?: Money } }> };
};

const TEE = "hallucination-club-inference-error-edition";
const records = (catalogData as unknown as { products: { edges: Array<{ node: Node }> } }).products.edges.map((e) => e.node);

test("no product's record carries a comparison price", () => {
  assert.ok(records.some(({ handle }) => handle === TEE));
  for (const { handle, compareAtPriceRange: range, variants } of records) {
    for (const { node } of variants.edges) {
      assert.equal(node.compareAtPrice ?? null, null, `${handle}, ${node.title}: a comparison price with no record`);
    }
    for (const money of [range?.minVariantPrice, range?.maxVariantPrice]) {
      assert.equal(Number(money?.amount ?? 0), 0, `${handle}: a comparison price range with no record`);
    }
  }
});

test("no list for agents gives a comparison price", async () => {
  const request = (path: string) => new NextRequest(`https://a-ok.ai${path}`);
  const answers = {
    "/api/acp/catalog": await acpCatalog(request("/api/acp/catalog")),
    "/api/mpp/catalog": await mppCatalog(request("/api/mpp/catalog")),
    "/api/catalog": await catalogList(request("/api/catalog")),
    [`/api/catalog/${TEE}`]: await catalogOne(request(`/api/catalog/${TEE}`), { params: Promise.resolve({ handle: TEE }) }),
  };
  for (const [path, answer] of Object.entries(answers)) {
    const text = await answer.text();
    assert.ok(text.includes(TEE), `${path} lists the tee`);
    assert.doesNotMatch(text, /"compareAt\w*":(?!null)/, `${path} gives a comparison price`);
  }
});
