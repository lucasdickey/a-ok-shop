import { test } from "node:test";
import assert from "node:assert/strict";
import { getAllProducts } from "@/app/lib/catalog";
import { isPickable } from "@/app/lib/goes-with";
import { getClothingSizes, isClothing } from "@/app/lib/sizes";
import { priceStoreCart, type CartItemInput } from "@/app/lib/store-checkout";
import { isUsOnly } from "@/app/lib/us-only";
import { findCatalogVariant } from "@/app/lib/catalog";
import { setSaving } from "@/app/lib/sets";
import { setKindsByHandle } from "@/app/lib/sets-server";
import {
  FLAT_SHIPPING_CENTS,
  FREE_SHIPPING_THRESHOLD_CENTS,
  formatCents,
  freeShippingProgress,
  toCents,
} from "@/app/lib/free-shipping";

// The cart's free-shipping note (app/components/cart/FreeShippingNote.tsx) must say what checkout charges.

test("the note states today's rule: free from $30.00, else a flat $9.99", () => {
  assert.equal(FREE_SHIPPING_THRESHOLD_CENTS, 3000);
  assert.equal(FLAT_SHIPPING_CENTS, 999);
  assert.equal(formatCents(FREE_SHIPPING_THRESHOLD_CENTS), "$30.00");
  assert.equal(formatCents(FLAT_SHIPPING_CENTS), "$9.99");
});

test("the gap, the bar and the mark", () => {
  assert.deepEqual(freeShippingProgress(1800), { qualifies: false, remainingCents: 1200, percent: 60 });
  assert.deepEqual(freeShippingProgress(2999), { qualifies: false, remainingCents: 1, percent: 99 });
  assert.deepEqual(freeShippingProgress(3000), { qualifies: true, remainingCents: 0, percent: 100 });
  assert.deepEqual(freeShippingProgress(12000), { qualifies: true, remainingCents: 0, percent: 100 });
  assert.deepEqual(freeShippingProgress(0), { qualifies: false, remainingCents: 3000, percent: 0 });
  assert.deepEqual(freeShippingProgress(Number.NaN), { qualifies: false, remainingCents: 3000, percent: 0 });
  assert.deepEqual(freeShippingProgress(-100), { qualifies: false, remainingCents: 3000, percent: 0 });
});

test("dollars as the cart keeps them turn into exact cents", () => {
  // 3 x $16.67 is 50.010000000000005 in floating point.
  assert.equal(toCents(16.67 * 3), 5001);
  assert.equal(toCents(0.1 + 0.2), 30);
  assert.equal(toCents(29.99), 2999);
  assert.equal(toCents(Number.POSITIVE_INFINITY), 0);
  assert.equal(formatCents(2001), "$20.01");
});

// One real catalog line, priced as checkout prices it: the cheapest that matches, so a cart of one or
// more of it crosses the free-shipping line where one can (no garment on sale costs less than the line).
function lineFor(predicate: (handle: string, color?: string) => boolean): { item: CartItemInput; cents: number } {
  let best: { item: CartItemInput; cents: number } | null = null;
  for (const product of getAllProducts()) {
    if (!isPickable(product)) continue;
    const sizes = isClothing(product.productType, product.tags) ? getClothingSizes(product) : [];
    for (const { node: variant } of product.variants.edges) {
      if (!variant.availableForSale) continue;
      const color = variant.selectedOptions?.find((option) => option.name.toLowerCase() === "color")?.value;
      if (!predicate(product.handle, color)) continue;
      const cents = Math.round(parseFloat(variant.price.amount) * 100);
      if (!(cents > 0) || (best && best.cents <= cents)) continue;
      // The variant's own size, so an off-sale size in this colour (such as White XS) is never sent.
      const size = variant.selectedOptions?.find((option) => option.name.toLowerCase() === "size")?.value ?? sizes[0];
      best = { item: { variantId: variant.id, quantity: 1, size, color }, cents };
    }
  }
  if (!best) throw new Error("no catalog line matches");
  return best;
}

for (const [where, predicate] of [
  ["a cart that can ship to Canada", (handle: string, color?: string) => !isUsOnly(handle, color)],
  ["a US-only cart", (handle: string, color?: string) => isUsOnly(handle, color)],
] as const) {
  test(`checkout charges what the note says, for ${where}`, () => {
    const { item, cents } = lineFor(predicate);
    // The cart's subtotal, which the note reads, is after sets (app/components/cart/CartProvider.tsx).
    const kind = setKindsByHandle()[findCatalogVariant(item.variantId)?.product.handle ?? ""];
    for (let quantity = 1; quantity <= Math.ceil(FREE_SHIPPING_THRESHOLD_CENTS / cents) + 1; quantity++) {
      const priced = priceStoreCart([{ ...item, quantity }]);
      assert.ok(!("error" in priced), `checkout refused the cart: ${"error" in priced ? priced.error : ""}`);
      const cartCents = cents * quantity - setSaving([{ kind, unitCents: cents, quantity }]).cents;
      const note = freeShippingProgress(cartCents);
      assert.equal(priced.subtotalCents, cartCents);
      assert.equal(priced.shippingCents, note.qualifies ? 0 : FLAT_SHIPPING_CENTS, `${quantity} x ${formatCents(cents)}`);
    }
  });
}
