import { test } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { getProductByHandle } from "@/app/lib/catalog";
import { toGoesWithCard } from "@/app/lib/goes-with";
import { pickCartLine, withHandles, type GoesWithCard } from "@/app/lib/goes-with-card";
import { isUsOnly } from "@/app/lib/us-only";
import { GET as goesWith } from "@/app/api/goes-with/route";

// The cart drawer's rule for its "ships to the US only" note (app/components/cart/CartDrawer.tsx).
const usOnlyLines = (cart: Array<{ handle?: string; color?: string; title: string }>) =>
  cart.filter((item) => isUsOnly(item.handle, item.color)).map((item) => item.title);

function card(handle: string): GoesWithCard {
  const product = getProductByHandle(handle);
  assert.ok(product, `${handle} is in the catalog`);
  return toGoesWithCard(product, { kind: "theme" }, { withVariants: true });
}

/** Adds a pick the way the cart's "Goes with your cart" row does, in the given colour. */
function addPick(handle: string, color: string) {
  const pick = card(handle);
  const variant = pick.variants?.find((v) => v.color === color && (!v.size || v.size === "M"));
  assert.ok(variant, `${handle} sells ${color}`);
  return pickCartLine(pick, variant.id, { size: variant.size, color });
}

test("a US-only pick added from the cart shows the US-only note; a fast pick doesn't", () => {
  const slow = addPick("a-ok-operator-turnaround-hoodie", card("a-ok-operator-turnaround-hoodie").colors[0]);
  assert.equal(slow.handle, "a-ok-operator-turnaround-hoodie");
  assert.deepEqual(usOnlyLines([slow]), [slow.title]);

  const fast = addPick("a-ok-all-angles-tee", "White");
  assert.equal(fast.handle, "a-ok-all-angles-tee");
  assert.deepEqual(usOnlyLines([fast]), []);

  // The All Angles tee's slow colour, added from the cart, also shows it.
  const natural = addPick("a-ok-all-angles-tee", "Natural");
  assert.deepEqual(usOnlyLines([fast, natural]), [natural.title]);
});

test("a cart saved without handles gets them from the server, and the note with them", async () => {
  const slow = addPick("a-ok-operator-turnaround-hoodie", card("a-ok-operator-turnaround-hoodie").colors[0]);
  const fast = addPick("a-ok-all-angles-tee", "White");
  // As saved before the note existed: no handle on the line.
  const saved = [slow, fast].map(({ handle: _handle, ...line }) => line);
  assert.deepEqual(usOnlyLines(saved), []);

  const query = new URLSearchParams(saved.map((line) => ["variant", line.variantId]));
  const response = await goesWith(new NextRequest(`https://a-ok.shop/api/goes-with?${query}`));
  assert.equal(response.status, 200);
  const body = (await response.json()) as { handles?: Record<string, string> };
  assert.deepEqual(body.handles, {
    [slow.variantId]: "a-ok-operator-turnaround-hoodie",
    [fast.variantId]: "a-ok-all-angles-tee",
  });

  const filled = withHandles(saved, body.handles);
  assert.deepEqual(usOnlyLines(filled), [slow.title]);
});

test("filling handles leaves the cart as it is when nothing changes", () => {
  const line = addPick("a-ok-all-angles-tee", "White");
  const cart = [line];
  assert.equal(withHandles(cart, { [line.variantId]: line.handle }), cart);
  assert.equal(withHandles(cart, {}), cart);
  assert.equal(withHandles(cart, undefined), cart);
  // An unknown id, or one shaped like an object's own key, changes nothing.
  assert.equal(withHandles(cart, { "not-a-variant": "x", toString: "y" } as Record<string, string>), cart);
});
