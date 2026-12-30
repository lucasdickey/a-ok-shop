import { test } from "node:test";
import assert from "node:assert/strict";
import { GET as storefront } from "@/app/api/storefront/route";
import { getAgentProducts, getAllProducts } from "@/app/lib/catalog";
import { garmentFor } from "@/app/lib/fair-made";
import { MONTHLY_DEAL } from "@/app/lib/monthly-deal";
import { GARMENTS, type GarmentKey } from "@/app/lib/size-charts";

/** Where each garment on sale is made, in the exact words its description ends with. */
const LINES: Partial<Record<GarmentKey, string>> = {
  bc3001: "Made in U.S.A. or imported.",
  gildan18500: "Imported.",
  gildan18000: "Imported.",
};

/** The only product types that go without a line. Any other type on sale needs one. */
const WITHOUT_A_LINE = new Set(["Hats", "Stickers"]);

test("every garment's description ends by saying where it is made; the cap and the downloads say nothing", async () => {
  const { products: shown } = (await (await storefront()).json()) as { products: Array<{ handle: string; description: string }> };
  const cutShort = new Map(shown.map(({ handle, description }) => [handle, description]));
  const products = new Map([...getAllProducts(), ...getAgentProducts()].map((product) => [product.handle, product]));
  assert.ok(products.size > 50, `${products.size} products`);

  for (const [handle, product] of Array.from(products)) {
    const { description, descriptionHtml = "" } = product;
    if (WITHOUT_A_LINE.has(product.productType)) {
      assert.doesNotMatch(description + descriptionHtml, /imported|made in/i, handle);
      continue;
    }
    const garment = garmentFor(product);
    const line = garment && LINES[garment];
    assert.ok(line, `${handle} is on ${garment ?? "an unknown garment"}: say where that is made, in GARMENTS (app/lib/size-charts.ts) and here`);
    assert.equal(GARMENTS[garment].origin, line, garment);
    assert.ok(description.endsWith(` ${line}`), `${handle}: ${description}`);
    assert.ok(descriptionHtml.endsWith(`<p>${line}</p>`), `${handle}: ${descriptionHtml}`);
    assert.equal(description.match(/imported/gi)?.length, 1, `${handle} says it once`);
    // The browser tools' list cuts a description at 400 letters: a longer one would lose its last line.
    if (cutShort.has(handle)) assert.ok(cutShort.get(handle)!.endsWith(line), `${handle}: its description is too long for its last line`);
  }

  // The monthly deal isn't a catalog product, so its page's list says it.
  assert.equal(MONTHLY_DEAL.features.at(-1), LINES[MONTHLY_DEAL.garment]);
});
