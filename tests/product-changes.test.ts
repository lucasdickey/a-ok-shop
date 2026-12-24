import { test } from "node:test";
import assert from "node:assert/strict";
import sitemap, { PRODUCT_SEARCH_DATA_CHANGED, productLastModified } from "@/app/sitemap";
import { getAllProducts, heldBackPhotos } from "@/app/lib/catalog";
import {
  PHOTOS_HELD_BACK_DAY,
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
 */

const listed = getAllProducts();

test("every product the sitemap lists has a stored day, and no other product does", () => {
  assert.deepEqual(Object.keys(PRODUCT_CHANGES).sort(), listed.map((p) => p.handle).sort());
  for (const [handle, { day }] of Object.entries(PRODUCT_CHANGES)) {
    assert.match(day, /^\d{4}-\d{2}-\d{2}$/, handle);
    assert.ok(!Number.isNaN(Date.parse(day)), handle);
  }
});

test("each product's stored day was moved when its record last changed", () => {
  const records = currentCatalogRecords();
  const stale = listed
    .map(({ handle }) => handle)
    .filter((handle) => PRODUCT_CHANGES[handle]?.fingerprint !== productRecordFingerprint(records.get(handle) ?? {}));
  assert.deepEqual(
    stale,
    [],
    `These products' catalog records changed: ${stale.join(", ")}. Run \`npm run product-dates\` to date them today, and commit app/data/product-changes.json with the change. A pull request held for a launch: run it on the branch the day it merges, so the day is the live day.`
  );
});

test("the sitemap gives each product the newer of its own day and the day all product pages' search data changed", () => {
  const dates = Object.fromEntries(sitemap().map((entry) => [entry.url, entry.lastModified]));
  for (const { handle } of listed) {
    const own = productChangedDay(handle)!;
    assert.equal(dates[productUrl(handle)], own > PRODUCT_SEARCH_DATA_CHANGED ? own : PRODUCT_SEARCH_DATA_CHANGED, handle);
  }
  // Two reads agree: nothing in it is read from the clock.
  assert.deepEqual(sitemap(), sitemap());
});

test("a product's stored day wins over the catalog's own dates, which never move", () => {
  const heldBack = new Set(heldBackPhotos().map((photo) => photo.handle));
  const { handle } = listed.find((product) => !heldBack.has(product.handle))!;
  assert.equal(productChangedDay(handle), PRODUCT_CHANGES[handle].day);
  // The catalog's updatedAt is passed over when a day is stored...
  assert.equal(productLastModified({ handle, updatedAt: "2099-01-01T00:00:00Z" }), productLastModified({ handle }));
  // ...and counts only for a product with none.
  assert.equal(productLastModified({ handle: "no-such-product", updatedAt: "2099-01-01T00:00:00Z" }), "2099-01-01T00:00:00Z");
});

test("a product whose pictures are held back is dated that day at the earliest, as its page changed and its record didn't", () => {
  const handles = new Set(heldBackPhotos().map((photo) => photo.handle));
  assert.ok(handles.size > 0);
  for (const { handle } of listed) {
    const { day } = PRODUCT_CHANGES[handle];
    assert.equal(productChangedDay(handle), handles.has(handle) && day < PHOTOS_HELD_BACK_DAY ? PHOTOS_HELD_BACK_DAY : day, handle);
  }
  assert.equal(productChangedDay("no-such-product"), undefined);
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
