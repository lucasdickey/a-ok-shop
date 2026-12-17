import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import sitemap, { PRODUCT_SEARCH_DATA_CHANGED, productLastModified } from "@/app/sitemap";
import { getAllProducts } from "@/app/lib/catalog";
import {
  PRODUCT_CHANGES,
  catalogRecords,
  currentCatalogRecords,
  productChangedDay,
  productRecordFingerprint,
} from "@/app/lib/product-changes";
import { updatedChanges } from "@/scripts/product-dates";
import { productUrl } from "@/app/lib/agent-docs";

/*
 * Each product's sitemap date follows its own catalog record: the day stored for it in
 * app/data/product-changes.json, beside its record's fingerprint, from stored dates alone, never the clock.
 * The file is rebuilt from main's history when a catalog change lands there
 * (.github/workflows/product-dates.yml), so a pull request that adds or changes a product leaves it alone:
 * only main knows the day the change goes live.
 */

const listed = getAllProducts();

test("every stored day is a real day beside a record's fingerprint", () => {
  assert.ok(Object.keys(PRODUCT_CHANGES).length > 0);
  for (const [handle, { day, fingerprint }] of Object.entries(PRODUCT_CHANGES)) {
    assert.match(day, /^\d{4}-\d{2}-\d{2}$/, handle);
    assert.ok(!Number.isNaN(Date.parse(day)), handle);
    assert.match(fingerprint, /^[0-9a-f]{12}$/, handle);
  }
});

test("the stored days are rebuilt from main's history whenever the catalog reaches main", () => {
  const workflow = fs.readFileSync(path.join(process.cwd(), ".github/workflows/product-dates.yml"), "utf8");
  // Every catalog change on main, whoever makes it: a merged pull request or chaos sell's own commit.
  assert.match(workflow, /push:\s*\n\s*branches: \[main\]/);
  assert.match(workflow, /paths:[\s\S]*- product-catalog\.json/);
  // The day each product's page last changed on main, read from main's own history.
  assert.match(workflow, /fetch-depth: 0/);
  assert.match(workflow, /npm run product-dates -- --from-git/);
  // And the file goes back to main.
  assert.match(workflow, /contents: write/);
  assert.match(workflow, /git add app\/data\/product-changes\.json/);
  assert.match(workflow, /git push origin HEAD:main/);
});

test("the sitemap gives each product the newer of its own day and the day all product pages' search data changed", () => {
  const dates = Object.fromEntries(sitemap().map((entry) => [entry.url, entry.lastModified]));
  for (const product of listed) {
    const own = productChangedDay(product.handle);
    // A product added in a pull request has no stored day until it lands on main: it keeps its catalog date.
    const expected = own === undefined ? productLastModified(product) : own > PRODUCT_SEARCH_DATA_CHANGED ? own : PRODUCT_SEARCH_DATA_CHANGED;
    assert.equal(dates[productUrl(product.handle)], expected, product.handle);
  }
  // Two reads agree: nothing in it is read from the clock.
  assert.deepEqual(sitemap(), sitemap());
});

test("a product's stored day wins over the catalog's own dates, which never move", () => {
  // A product with a stored day: one just added in a pull request has none until it lands on main.
  const handle = listed.map((p) => p.handle).find((h) => h in PRODUCT_CHANGES)!;
  assert.equal(productChangedDay(handle), PRODUCT_CHANGES[handle].day);
  // The catalog's updatedAt is passed over when a day is stored...
  assert.equal(productLastModified({ handle, updatedAt: "2099-01-01T00:00:00Z" }), productLastModified({ handle }));
  // ...and counts only for a product with none.
  assert.equal(productLastModified({ handle: "no-such-product", updatedAt: "2099-01-01T00:00:00Z" }), "2099-01-01T00:00:00Z");
});

test("a record's fingerprint follows what its page shows, not how the file is laid out", () => {
  const record = currentCatalogRecords().get(listed[0].handle)!;
  const fingerprint = productRecordFingerprint(record);
  // Keys in another order: the same record.
  const reversed = Object.fromEntries(Object.entries(record).reverse());
  assert.equal(productRecordFingerprint(reversed), fingerprint);
  // Dates, Printful's print set-up and home-page featuring don't show on the page.
  for (const key of ["updatedAt", "createdAt", "publishedAt", "printful", "featured", "featuredOrder"]) {
    assert.equal(productRecordFingerprint({ ...record, [key]: "changed" }), fingerprint, key);
  }
  // A new title, description, photo or size does.
  for (const key of ["title", "description", "images", "variants", "supportedSizes", "seo"]) {
    assert.notEqual(productRecordFingerprint({ ...record, [key]: "changed" }), fingerprint, key);
  }
});

test("a Stripe sync, which writes only Stripe's ids, changes no product's fingerprint", () => {
  const record = currentCatalogRecords().get(listed[0].handle)!;
  const fingerprint = productRecordFingerprint(record);
  const variants = record.variants as { edges: Array<{ node: Record<string, unknown> }> };
  assert.ok(variants.edges.length > 0);
  const synced = {
    ...record,
    stripeProductId: "prod_new",
    variants: { ...variants, edges: variants.edges.map((edge) => ({ ...edge, node: { ...edge.node, stripePriceId: "price_new" } })) },
  };
  assert.equal(productRecordFingerprint(synced), fingerprint);
  // A new price for the same variant is a change: the page shows it.
  const repriced = {
    ...record,
    variants: { ...variants, edges: variants.edges.map((edge) => ({ ...edge, node: { ...edge.node, price: { amount: "99.00", currencyCode: "USD" } } })) },
  };
  assert.notEqual(productRecordFingerprint(repriced), fingerprint);
});

test("updating the record dates a changed or new product today, keeps the rest, and drops one no longer listed", () => {
  const [first, second] = listed;
  // Today's records, each dated 2026-12-01: only the changes below should move.
  const records = currentCatalogRecords();
  const current = Object.fromEntries(
    listed.map(({ handle }) => [handle, { day: "2026-12-01", fingerprint: productRecordFingerprint(records.get(handle)!) }])
  );
  const stored = {
    ...current,
    [first.handle]: { day: "2026-12-01", fingerprint: "000000000000" },
    "gone-product": { day: "2026-01-01", fingerprint: "111111111111" },
  };
  delete (stored as Record<string, unknown>)[second.handle];
  const { changes, moved } = updatedChanges(stored, "2027-01-05");
  assert.deepEqual(moved.sort(), [first.handle, second.handle].sort());
  assert.equal(changes[first.handle].day, "2027-01-05");
  assert.equal(changes[second.handle].day, "2027-01-05");
  assert.ok(!("gone-product" in changes));
  const kept = listed.find((p) => p.handle !== first.handle && p.handle !== second.handle)!;
  assert.deepEqual(changes[kept.handle], current[kept.handle]);
});

test("an older catalog file reads by handle, and one of another shape reads as empty", () => {
  assert.equal(catalogRecords({ products: { edges: [{ node: { handle: "a", title: "A" } }] } }).get("a")?.title, "A");
  assert.equal(catalogRecords({ items: [] }).size, 0);
  assert.equal(catalogRecords(null).size, 0);
});
