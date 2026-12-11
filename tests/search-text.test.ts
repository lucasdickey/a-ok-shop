import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getProductByHandle } from "@/app/lib/catalog";
import { productShareMetadata } from "@/app/lib/share";

// Every product page should carry its own search title and description. Without them the page
// falls back to "<product title> | A-OK" and the first 160 characters of its long description,
// which search engines show cut off mid-sentence.

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const catalog = JSON.parse(readFileSync(path.join(root, "product-catalog.json"), "utf8")) as {
  products: { edges: { node: { handle: string } }[] };
};
// Archived and agent-only products included, so each has its text ready if it goes on sale.
const handles = catalog.products.edges.map(({ node }) => node.handle);

// Search results show about 60 characters of a title and about 160 of a description.
const TITLE_MAX = 60;
const DESCRIPTION_MAX = 165;

test("every product has its own search title and description", () => {
  assert.ok(handles.length > 0);
  for (const handle of handles) {
    const product = getProductByHandle(handle, { includeArchived: true });
    assert.ok(product, `${handle} loads`);
    const title = product.seo?.title?.trim() ?? "";
    const description = product.seo?.description?.trim() ?? "";
    assert.ok(title.length > 0, `${handle} has a search title`);
    assert.ok(description.length > 0, `${handle} has a search description`);
    assert.ok(title.length <= TITLE_MAX, `${handle} title is ${title.length} characters`);
    assert.ok(description.length <= DESCRIPTION_MAX, `${handle} description is ${description.length} characters`);
  }
});

test("no two products share a search title or description", () => {
  const seen = { title: new Map<string, string>(), description: new Map<string, string>() };
  for (const handle of handles) {
    const seo = getProductByHandle(handle, { includeArchived: true })?.seo;
    for (const field of ["title", "description"] as const) {
      const text = seo?.[field]?.trim().toLowerCase() ?? "";
      assert.ok(!seen[field].has(text), `${handle} repeats the ${field} of ${seen[field].get(text)}`);
      seen[field].set(text, handle);
    }
  }
});

test("product pages use the search text, not the fallback", () => {
  for (const handle of handles) {
    const product = getProductByHandle(handle, { includeArchived: true });
    assert.ok(product);
    const metadata = productShareMetadata(product);
    assert.equal(metadata.title, product.seo?.title, `${handle} page title`);
    assert.equal(metadata.description, product.seo?.description, `${handle} page description`);
  }
});
