import { test } from "node:test";
import assert from "node:assert/strict";
import catalogData from "@/product-catalog.json";
import { designOf, getAllProducts, getFeaturedProducts, HOME_PAGE_FIRST, onSaleDate, type Product } from "@/app/lib/catalog";

/*
 * The home page's designs are picked by the clock when the site is built, so a page that is full today can thin out
 * with no code change. In December 2026 it showed 10, and would have shown 4 by 19 January. These tests move the clock.
 */

const DAY = 24 * 60 * 60 * 1000;
/** How many designs the home page always shows: as many as it did in December 2026. */
const FULL = 10;

const wentOnSale = (product: { handle: string; createdAt: string }) => Date.parse(onSaleDate(product));
const latestLaunch = Math.max(...getAllProducts().map(wentOnSale));

test("the home page stays full however long ago the last launch was", () => {
  for (let days = 0; days <= 400; days++) {
    const shown = getFeaturedProducts(new Date(latestLaunch + days * DAY));
    assert.ok(shown.length >= FULL, `${days} days after the last launch it shows ${shown.length} designs`);
    assert.equal(new Set(shown.map(designOf)).size, shown.length, `${days} days after the last launch a design shows twice`);
  }
});

test("the hand-set products open the home page in their order, however long ago the last launch was", () => {
  const onSale = new Set(getAllProducts().map((product) => product.handle));
  const expected = HOME_PAGE_FIRST.filter((handle) => onSale.has(handle));
  assert.ok(expected.length > 0, "none of the hand-set products is on sale");
  for (const days of [0, 15, 31, 60, 400]) {
    const shown = getFeaturedProducts(new Date(latestLaunch + days * DAY)).map((product) => product.handle);
    assert.deepEqual(shown.slice(0, expected.length), expected, `${days} days after the last launch`);
  }
});

test("a hand-set product taken off sale is skipped, and the others keep their order", () => {
  const edges = catalogData.products.edges as unknown as Array<{ node: Product }>;
  const now = new Date(latestLaunch);
  const before = getFeaturedProducts(now).map((product) => product.handle);
  for (const handle of HOME_PAGE_FIRST.filter((name) => before.includes(name))) {
    const { node } = edges.find((edge) => edge.node.handle === handle)!;
    const { archived } = node;
    node.archived = true;
    try {
      const shown = getFeaturedProducts(now);
      const others = HOME_PAGE_FIRST.filter((name) => name !== handle && before.includes(name));
      assert.ok(!shown.some((product) => product.handle === handle), `${handle} is off sale but still shows`);
      assert.deepEqual(shown.slice(0, others.length).map((product) => product.handle), others, `without ${handle}`);
      assert.ok(shown.length >= FULL, `without ${handle} it shows ${shown.length} designs`);
    } finally {
      node.archived = archived;
    }
  }
});

test("after the hand-set products, the home page shows the latest designs to go on sale, latest first", () => {
  for (const days of [0, 15, 31, 60, 400]) {
    const shown = getFeaturedProducts(new Date(latestLaunch + days * DAY));
    const rest = shown.filter((product) => !HOME_PAGE_FIRST.includes(product.handle));
    const launches = rest.filter((product) => product.featuredOrder === undefined).map(wentOnSale);
    assert.deepEqual(launches, [...launches].sort((a, b) => b - a), `${days} days after the last launch`);

    // No design left out went on sale after one that the date picked.
    const designs = new Set(shown.map(designOf));
    const leftOut = getAllProducts().filter((product) => !designs.has(designOf(product)));
    assert.ok(Math.max(...leftOut.map(wentOnSale)) <= Math.min(...rest.map(wentOnSale)), `${days} days after the last launch`);
  }
});

test("a design held for over a month before its launch comes right after the hand-set products when it goes on sale", () => {
  const launch = latestLaunch + 30 * DAY;
  const edges = catalogData.products.edges as unknown as Array<{ node: Product }>;
  const [{ handle }] = getAllProducts();
  const held: Product = {
    ...edges.find(({ node }) => node.handle === handle)!.node,
    id: "gid://a-ok/Product/1",
    handle: "a-ok-held-tee",
    title: "A-OK Held Tee",
    createdAt: new Date(launch - 45 * DAY).toISOString(),
    publishedAt: new Date(launch).toISOString(),
  };
  edges.push({ node: held });
  try {
    const [next] = getFeaturedProducts(new Date(launch)).filter((product) => !HOME_PAGE_FIRST.includes(product.handle));
    assert.equal(next.handle, held.handle);
  } finally {
    edges.pop();
  }
});
