import { test } from "node:test";
import assert from "node:assert/strict";
import { getAllProducts } from "@/app/lib/catalog";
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
  const stamped = photos.find((photo) => photo.url === "/images/products/a-ok-refusal-tee-red.webp");
  assert.ok(stamped && isDrawnMockup(stamped), "the Red Refusal tee is a stamped drawing");
  assert.equal(needsDrawnMockupBadge(stamped), false);

  const photo = photos.find((p) => p.url === "/images/products/a-ok-refusal-tee-green.webp");
  assert.ok(photo && !isDrawnMockup(photo), "the Green Refusal tee is a model photo");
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
