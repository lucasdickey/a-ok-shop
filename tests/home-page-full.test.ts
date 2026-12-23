import { test } from "node:test";
import assert from "node:assert/strict";
import catalogData from "@/product-catalog.json";
import { designOf, getAllProducts, getFeaturedProducts, onSaleDate, type Product } from "@/app/lib/catalog";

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

test("the home page shows the latest designs to go on sale, latest first", () => {
  for (const days of [0, 15, 31, 60, 400]) {
    const shown = getFeaturedProducts(new Date(latestLaunch + days * DAY));
    const launches = shown.filter((product) => product.featuredOrder === undefined).map(wentOnSale);
    assert.deepEqual(launches, [...launches].sort((a, b) => b - a), `${days} days after the last launch`);

    // Its heading says "Latest": no design left out went on sale after one that is shown.
    const designs = new Set(shown.map(designOf));
    const leftOut = getAllProducts().filter((product) => !designs.has(designOf(product)));
    assert.ok(Math.max(...leftOut.map(wentOnSale)) <= Math.min(...shown.map(wentOnSale)), `${days} days after the last launch`);
  }
});

test("a design held for over a month before its launch leads the home page when it goes on sale", () => {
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
    assert.equal(getFeaturedProducts(new Date(launch))[0].handle, held.handle);
  } finally {
    edges.pop();
  }
});
