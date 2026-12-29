import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { getAllProducts, getProductByHandle } from "@/app/lib/catalog";
import { deliveryTime, expressLongestBusinessDays, longestBusinessDays, standardShortLine } from "@/app/lib/delivery-time";
import { aiPhotoCaption } from "@/app/lib/press";
import { savedChoice } from "@/app/lib/product-choice";
import { photoCaption } from "@/app/lib/product-photo";
import { returnsLines } from "@/app/lib/returns";

/*
 * Thirteen first-time readers (22 December 2026) all stumbled on one thing: clothes can't be returned or exchanged,
 * the product page said so only in a closed question near its foot, and size M was already chosen. So the rule stands
 * beside the size box and above the cart's Checkout, and nobody gets a size they didn't pick.
 */

const read = (path: string) => readFileSync(path, "utf8");
/** A page's words as a reader sees them: no tags, plain apostrophes, single spaces. */
const words = (path: string) => read(path).replace(/<[^>]+>/g, "").replace(/&apos;/g, "'").replace(/\s+/g, " ");
const PAGE = "app/products/[handle]/ProductPageClient.tsx";
const BUTTON = "app/components/product/AddToCartButton.tsx";
const CART = "app/components/cart/CartDrawer.tsx";

test("the short return lines say what the Return Policy says, and promise nothing more", () => {
  const policy = words("app/returns/page.tsx");
  assert.match(policy, /made specifically for you when you order/);
  assert.match(policy, /We don't accept returns or exchanges\./);
  assert.match(policy, /damaged or misprinted, or isn't the item you ordered, we'll refund it/);
  assert.match(policy, /Email a photo of the item/);

  const tee = returnsLines({ sized: true, chart: true });
  assert.equal(tee.rule, "Made for your order, so no returns or exchanges, even for size. Check the size chart first.");
  assert.equal(tee.refund, "Damaged, misprinted or wrong item? Send a photo and we'll refund it.");
  // No chart in view (the cart), no pointer to one; no size (the cap), no word on sizes.
  assert.equal(returnsLines({ sized: true }).rule, "Made for your order, so no returns or exchanges, even for size.");
  assert.equal(returnsLines({ sized: false, chart: true }).rule, "Made for your order, so no returns or exchanges.");
  // The rule alone, for the one line beside Checkout on a phone held sideways.
  assert.equal(returnsLines({ sized: true, chart: true }).short, "No returns or exchanges, even for size.");
  assert.equal(returnsLines({ sized: false }).short, "No returns or exchanges.");
});

test("the rule stands between the size box and the size chart, before Add to Cart, for everything that ships", () => {
  const page = read(PAGE);
  const order = ["<SizeSelector\n", "Size / One size", 'data-testid="returns-line"', "<SizeChart chart=", "<AddToCartButton"];
  const places = order.map((text) => page.indexOf(text));
  assert.ok(places.every((place) => place > 0), String(places));
  assert.deepEqual([...places].sort((a, b) => a - b), places);
  assert.match(page, /\{!shipsNothing\(product\) && \(\s+<p className="[^"]*" data-testid="returns-line">/);
  assert.match(page, /\{returns\.rule\}<\/span> \{returns\.refund\}/);

  const cart = read(CART);
  const line = cart.indexOf("{returns.rule} {returns.refund}");
  assert.ok(line > cart.indexOf("TOTAL") && line < cart.indexOf("onClick={handleCheckout}"), "right above Checkout");
});

test("no size is chosen for the shopper: only a link or their own earlier pick opens the page on one", () => {
  const page = read(PAGE);
  assert.doesNotMatch(page, /defaultSize|includes\('M'\)/);
  assert.match(page, /useState<string \| null>\(initialSize \?\? null\)/);
  // A size the color isn't sold in (White XS) is no choice, and is not swapped for another.
  assert.match(page, /selectedSize && colorSizes\.includes\(selectedSize\) \? selectedSize : null/);
  // A visit that ended with no size picked comes back with none.
  const storage = { getItem: () => JSON.stringify({ color: "Red", size: null }), setItem: () => {} };
  assert.deepEqual(savedChoice(storage, "x", ["Red"], () => ["S", "M"]), { color: "Red", size: null });
});

test("Add to Cart without a size adds nothing and takes the shopper to the size box", () => {
  const page = read(PAGE);
  assert.match(page, /onSizeNeeded=\{isClothingItem && hasSizeOptions && !chosenSize \? askForSize : undefined\}/);
  assert.match(page, /setSizeNeeded\(true\);\s+sizeSelectRef\.current\?\.focus\(\{ preventScroll: true \}\);\s+sizeSelectRef\.current\?\.scrollIntoView/);
  assert.match(page, /role="alert"[^>]*>\s+\{needed && <span[^>]*>Pick a size first\.<\/span>\}/);

  const button = read(BUTTON);
  const add = button.slice(button.indexOf("const handleAddToCart"), button.indexOf("addToCart(cartItem)"));
  assert.match(add, /=> \{\s+if \(onSizeNeeded\) \{\s+onSizeNeeded\(\);\s+return;\s+\}/, "checked before anything else");
  // The bar on a phone asks for the size and offers no box of its own until there is one to show.
  const pinned = button.slice(button.indexOf("{showPinnedBar && ("));
  assert.match(pinned, /\{sizePicker\?\.value && \(/);
  assert.match(pinned, /onSizeNeeded \? 'Choose a size'/);
});

test("standard delivery's longest time is in view beside express's, as the shipping page gives it", () => {
  const line = standardShortLine();
  assert.equal(line, `Standard delivery: allow up to ${longestBusinessDays("US")} business days in the US and ${longestBusinessDays("CA")} in Canada.`);
  assert.ok(deliveryTime().endsWith(`${line.slice(line.indexOf("allow"))}`));
  assert.doesNotMatch(standardShortLine(["US"]), /Canada/);
  assert.ok(expressLongestBusinessDays() < longestBusinessDays("US"));
  const page = read(PAGE);
  assert.ok(page.indexOf("{standardShortLine(shipsUsOnly ? ['US'] : undefined)}") < page.indexOf("{expressShortLine()}"));
});

test("a caption never says a picture was worn by a model when the line under it says the person isn't real", () => {
  const aiCaption = "AI-made picture. The person isn't real.";
  assert.equal(photoCaption({ alt: "Red A-OK World Model Tee, worn by a model", aiCaption }), "Red A-OK World Model Tee");
  assert.equal(photoCaption({ alt: "A-OK Tee, all-over print, front on a model", aiCaption }), "A-OK Tee, all-over print, front");
  // Nothing is changed where nothing says the picture is AI-made.
  assert.equal(photoCaption({ alt: "Beige Hoodie, worn by a model", aiCaption: null }), "Beige Hoodie, worn by a model");
  for (const product of getAllProducts()) {
    for (const { node } of product.images.edges) {
      const caption = photoCaption({ alt: node.altText || product.title, aiCaption: aiPhotoCaption(node) });
      assert.doesNotMatch(caption, /\ba model$/, node.url);
      assert.ok(caption.length > 0, node.url);
    }
  }
  assert.match(read(PAGE), /\{\(selectedImage && photoCaption\(selectedImage\)\) \|\| product\.title\}/);
});

test("the two pixel-art tees own up to the words on the ape's cap", () => {
  for (const handle of ["a-ok-world-model-tee", "a-ok-out-of-distribution-tee"]) {
    const product = getProductByHandle(handle);
    assert.ok(product, handle);
    for (const text of [product.description, product.descriptionHtml ?? ""]) {
      assert.match(text, /no printed words beyond (the A-OK|his) cap/i, handle);
      assert.doesNotMatch(text, /wordless|no printed words(?! beyond)/i, handle);
    }
  }
});
