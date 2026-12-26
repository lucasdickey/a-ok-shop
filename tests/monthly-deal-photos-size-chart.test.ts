import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { getProductByHandle } from "@/app/lib/catalog";
import { garmentFor } from "@/app/lib/fair-made";
import { sizeChartFor } from "@/app/lib/size-charts";
import { sizesOnSale } from "@/app/lib/sizes";
import { MONTHLY_DEAL } from "@/app/lib/monthly-deal";

/*
 * The monthly deal is the catalog's Day 2 Monkey hoodie (same art and blank) at a deal price. Its page
 * shows only photos of a colour it sells, and the same size chart as that hoodie's own page.
 */

const REGULAR_HANDLE = "same-vibes-but-more";

function regular() {
  const product = getProductByHandle(REGULAR_HANDLE);
  assert.ok(product, `${REGULAR_HANDLE} is in the catalog`);
  return product;
}

test("the deal's photos are the Day 2 Monkey hoodie's own, in a colour the deal sells", () => {
  assert.ok(MONTHLY_DEAL.images.length > 0, "the deal has a photo");
  assert.ok(MONTHLY_DEAL.colors.includes(MONTHLY_DEAL.photoColor), `${MONTHLY_DEAL.photoColor} is a colour the deal sells`);

  const photos = regular().images.edges.map((edge) => edge.node);
  for (const image of MONTHLY_DEAL.images) {
    assert.ok(fs.existsSync(path.join(process.cwd(), "public", image)), `${image} is in public/`);
    const record = photos.find((photo) => photo.url === image);
    assert.ok(record, `${image} is one of the Day 2 Monkey hoodie's catalog photos`);
    assert.equal(record.color, MONTHLY_DEAL.photoColor, `${image} shows ${MONTHLY_DEAL.photoColor}`);
  }
});

test("the deal shows no photo of a colour it doesn't sell", () => {
  const photos = regular().images.edges.map((edge) => edge.node);
  for (const image of MONTHLY_DEAL.images) {
    const color = photos.find((photo) => photo.url === image)?.color;
    assert.ok(color && MONTHLY_DEAL.colors.includes(color), `${image} shows ${color}, which the deal doesn't sell`);
  }
});

test("the cart says which colour the deal's photo shows, as the deal's page does, for a colour no photo shows", () => {
  const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), "utf8");
  assert.match(read("app/monthly-deals/page.tsx"), /selectedColor !== MONTHLY_DEAL\.photoColor && \(\s*<p[^>]*>Shown in \{MONTHLY_DEAL\.photoColor\}\.<\/p>/);
  assert.match(
    read("app/components/cart/CartDrawer.tsx"),
    /cartLineHandle\(item\) === MONTHLY_DEAL_HANDLE && item\.color !== MONTHLY_DEAL\.photoColor && \(\s*<p[^>]*>Shown in \{MONTHLY_DEAL\.photoColor\}\.<\/p>/
  );
});

test("the deal's size chart is the Gildan 18500's, S to 2XL, as the regular Day 2 Monkey hoodie shows", () => {
  const chart = sizeChartFor(MONTHLY_DEAL.garment, MONTHLY_DEAL.sizes);
  assert.ok(chart, "the deal has a size chart");
  assert.equal(chart.garment, "Gildan 18500 hoodie");
  assert.deepEqual(
    chart.rows.map((row) => row.size),
    ["S", "M", "L", "XL", "2XL"]
  );
  assert.deepEqual(chart.rows.map((row) => row.size), [...MONTHLY_DEAL.sizes], "a row for each size the deal sells, and no other");

  const product = regular();
  assert.equal(garmentFor(product), MONTHLY_DEAL.garment, "the deal names the regular hoodie's garment");
  assert.deepEqual(chart, sizeChartFor(garmentFor(product), sizesOnSale(product)), "the same chart as the regular hoodie's page");
});
