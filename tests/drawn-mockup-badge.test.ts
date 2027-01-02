import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { getAllProducts } from "@/app/lib/catalog";
import { getCapOffer } from "@/app/lib/cap-offer-server";
import { isDrawnMockup, needsDrawnMockupBadge } from "@/app/lib/drawn-mockup";

/*
 * A product card puts a small "Drawn mockup" badge on a drawn picture that has no red stamp painted in: the cap's
 * drawings say so only in a grey line at their foot, which the card's crop cuts off (seen 20 Dec 2026). A stamped
 * drawing gets no second label, and a photo none at all. tests/google-feed-photos.test.ts checks the rule against
 * every drawing's pixels.
 */

const photos = getAllProducts().flatMap((product) =>
  product.images.edges.map(({ node }) => ({ handle: product.handle, ...node }))
);

test("the cap's drawings, which carry no stamp, get the badge in every colour", () => {
  const cap = photos.filter((photo) => photo.handle === "a-ok-cap" && isDrawnMockup(photo));
  assert.ok(cap.length >= 3, `${cap.length} cap drawings`);
  for (const photo of cap) assert.ok(needsDrawnMockupBadge(photo), photo.url);
});

test("a stamped drawing gets no second label, and a photo gets none", () => {
  const stamped = photos.find((photo) => photo.url === "/images/products/a-ok-emergent-tee-black.webp");
  assert.ok(stamped && isDrawnMockup(stamped), "the Black Emergent tee is a stamped drawing");
  assert.equal(needsDrawnMockupBadge(stamped), false);

  const photo = photos.find((p) => p.url === "/images/products/a-ok-refusal-tee-green-alone.webp");
  assert.ok(photo && !isDrawnMockup(photo), "the Green Refusal tee is not a drawing");
  assert.equal(needsDrawnMockupBadge(photo), false);

  for (const p of photos.filter((p) => !isDrawnMockup(p))) assert.equal(needsDrawnMockupBadge(p), false, p.url);
});

test("a drawing added without a stamp gets the badge by itself", () => {
  // As the long-sleeve tees' drawings would (#290): nothing to list.
  assert.ok(
    needsDrawnMockupBadge({
      url: "/images/products/a-ok-long-context-long-sleeve-tee-white.webp",
      altText: "Drawn mockup of the White A-OK Long Context Long Sleeve Tee, not a photo",
    })
  );
  assert.equal(needsDrawnMockupBadge({ url: "/images/products/x.webp", altText: null }), false);
});

test("the cart's cap offer carries each colour's alt text, so its line tags every cap drawing", () => {
  const offer = getCapOffer();
  assert.ok(offer, "the cap is on sale");
  assert.ok(offer.variants.length >= 3, `${offer.variants.length} cap colours`);
  for (const variant of offer.variants) {
    assert.ok(needsDrawnMockupBadge({ url: variant.image, altText: variant.imageAlt }), variant.image);
  }
});

/*
 * Every other place a product picture can show one of these drawings tags it too (checked 20 Dec 2026): the cart's
 * cap offer, its free-shipping pick and its goes-with picks (under their 48-56px thumbnails, too small to hold the
 * badge), and the thank-you page's picks. The gift guide's cards are product cards; the product page prints the alt
 * text under its photo.
 */
const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("the product cards and every pick beside the cart and the order show the badge", () => {
  for (const path of [
    "app/components/product/ProductCard.tsx",
    "app/components/product/GoesWith.tsx",
    "app/components/OrderPicks.tsx",
  ]) {
    assert.match(source(path), /<DrawnMockupBadge photo=/, path);
  }
  for (const path of [
    "app/components/cart/CapOffer.tsx",
    "app/components/cart/FreeShippingPick.tsx",
    "app/components/cart/GoesWithCart.tsx",
  ]) {
    assert.match(source(path), /<DrawnMockupBadge photo=\{[^}]+\}\} placement="below" \/>/, path);
  }
  assert.match(source("app/gift-guide/GiftPickCard.tsx"), /<ProductCard /);
});

test("from two cards a row, the item number sits in the top corner, and under the painted stamp on a drawing only", () => {
  // Lower down on a photo it covered the print: the L of LOCAL MINIMUM on /team-orders, 23 Dec 2026.
  assert.match(
    source("app/components/product/ProductCard.tsx"),
    /photo && isDrawnMockup\(photo\) \? 'sm:top-\[calc\(16cqw\+4px\)\]' : 'sm:top-2'/
  );
});
