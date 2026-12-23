import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { getAllProducts, getProductByHandle } from "@/app/lib/catalog";
import { toCardProduct } from "@/app/lib/card-product";
import { cartLineFor, lineInputs } from "@/app/lib/cart-line";
import { toGoesWithCard } from "@/app/lib/goes-with";
import { productPagePhotoOrder } from "@/app/lib/product-photo";
import { productCardFacts } from "@/app/lib/share";
import { checkoutImages } from "@/app/lib/store-checkout";

/*
 * What a stranger meets on the page an ad opens. The Off By One tee's print is a thin band, about 84 px wide on a
 * phone in the whole-shirt drawing, so its page opens on the ad's own crop; everywhere else keeps the whole shirt.
 */

const CHEST = "/images/products/a-ok-off-by-one-tee-black-chest.webp";
const WHOLE = "/images/products/a-ok-off-by-one-tee-black.webp";
const tee = getProductByHandle("a-ok-off-by-one-tee")!;
const photos = tee.images.edges.map(({ node }) => node);

test("the Off By One page opens on the ad's crop in Black, and still on the whole shirt in White", () => {
  const ordered = productPagePhotoOrder(photos);
  assert.equal(ordered.length, photos.length);
  assert.equal(ordered.find((photo) => photo.color === "Black")?.url, CHEST);
  assert.equal(ordered[0].url, photos[0].url);
  assert.equal(ordered[0].color, "White");
});

test("tiles, the cart, checkout, picks and the share card keep the picture they had", () => {
  const firstBlack = (list: ReadonlyArray<{ url: string; color?: string }>) => list.find((photo) => photo.color === "Black")?.url;
  // A tile, a gift note and the assistants' catalog take the first picture in the color.
  assert.equal(firstBlack(photos), WHOLE);
  assert.equal(firstBlack(toCardProduct(tee).images.edges.map(({ node }) => node)), WHOLE);
  assert.equal(firstBlack(toGoesWithCard(tee, { kind: "theme" }).images), WHOLE);
  // The product page hands its own order to the cart line.
  const { variants, price } = lineInputs(tee);
  const { line } = cartLineFor({ product: tee, variants, images: productPagePhotoOrder(photos), price, color: "Black", size: "L" });
  assert.equal(line.image, WHOLE);
  assert.deepEqual(checkoutImages(tee, "Black", "https://a-ok.ai"), [`https://a-ok.ai${WHOLE}`]);
  assert.equal(productCardFacts(tee).photo, photos[0].url);
});

test("every other product's page keeps the catalog's order", () => {
  for (const product of getAllProducts()) {
    if (product.handle === tee.handle) continue;
    const list = product.images.edges.map(({ node }) => node);
    assert.deepEqual(productPagePhotoOrder(list), list, product.handle);
  }
});

test("the product page names the seller by Add to Cart, links the contact page, and labels the price plainly", () => {
  const page = readFileSync("app/products/[handle]/ProductPageClient.tsx", "utf8");
  assert.match(page, /Sold by \{SITE_LEGAL_NAME\}, doing business as A-OK\.\{' '\}\s*<Link href=\{CONTACT_PATH\}/);
  // Outside the choice between the button and the agent-only notice, so every product's page has it.
  assert.ok(page.indexOf('data-testid="seller-line"') > page.indexOf("<AddToCartButton"));
  assert.match(page, /<span className="micro">Price<\/span>/);
});
