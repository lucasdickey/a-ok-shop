import { test } from "node:test";
import assert from "node:assert/strict";
import { getAllProducts, getProductByHandle, type SimpleProduct } from "@/app/lib/catalog";
import { CAP_OFFER_HANDLE, showsCapOffer } from "@/app/lib/cap-offer";
import { getCapOffer } from "@/app/lib/cap-offer-server";
import { isFairMade } from "@/app/lib/fair-made";
import { FREE_SHIPPING_THRESHOLD_CENTS, showsFreeShippingPick } from "@/app/lib/free-shipping";
import { pickFreeShippingAddOn, type FreeShippingPick } from "@/app/lib/free-shipping-pick";
import { colorsOf, garmentOf, isPickable, pickGoesWithCart } from "@/app/lib/goes-with";
import { sizesOnSale } from "@/app/lib/sizes";
import { isUsOnly } from "@/app/lib/us-only";

// The cart's free-shipping pick (app/components/cart/FreeShippingPick.tsx, chosen by app/lib/free-shipping-pick.ts):
// one item that takes a cart under the free-shipping mark past it, at the shop's own prices. Since the mark
// is $30, the cheapest garment's price, a real cart with anything in it is already past it and gets no
// pick; the tests below make up subtotals under the mark, and cheaper copies of tees, to test the choice.

const catalog = getAllProducts();
const product = (handle: string): SimpleProduct => {
  const found = getProductByHandle(handle);
  assert.ok(found, `${handle} is in the catalog`);
  return found;
};
const cents = (p: SimpleProduct) => Math.round(parseFloat(p.priceRange.minVariantPrice.amount) * 100);
// Every colour of it ships to Canada (some products keep one slow colour to the US: app/lib/us-only.ts).
const allToCanada = (p: SimpleProduct) => !isUsOnly(p.handle) && colorsOf(p).every((color) => !isUsOnly(p.handle, color));

// A $30 tee on sale everywhere, fair-made, as the common one-tee cart holds it.
const tee = catalog.find(
  (p) => garmentOf(p) === "tee" && cents(p) === 3000 && isPickable(p) && isFairMade(p, catalog) && allToCanada(p)
)!;
const cap = product(CAP_OFFER_HANDLE);
const MARK = FREE_SHIPPING_THRESHOLD_CENTS;

/** A made-up copy of a tee at a lower price (nothing on sale costs less than the mark), under its own handle. */
function cheaper(p: SimpleProduct, dollars: number): SimpleProduct {
  const amount = dollars.toFixed(1);
  const price = (money: { amount: string; currencyCode: string }) => ({ ...money, amount });
  return {
    ...p,
    handle: `${p.handle}-at-${dollars}`,
    priceRange: { ...p.priceRange, minVariantPrice: price(p.priceRange.minVariantPrice) },
    variants: { ...p.variants, edges: p.variants.edges.map((edge) => ({ ...edge, node: { ...edge.node, price: price(edge.node.price) } })) },
  };
}

/** Everything a pick promises: on sale, fair-made, not in the cart, shippable there, sizes on sale, one price. */
function assertFits(pick: FreeShippingPick, inCart: SimpleProduct[], country: string) {
  const source = product(pick.handle);
  assert.ok(isPickable(source), `${pick.handle} is on sale`);
  assert.ok(isFairMade(source, catalog), `${pick.handle} is fair-made`);
  assert.ok(!inCart.some((p) => p.handle === pick.handle), `${pick.handle} isn't in the cart`);
  assert.equal(pick.priceCents, cents(source));
  assert.ok(pick.variants && pick.variants.length > 0);
  const onSale = sizesOnSale(source);
  for (const size of pick.sizes) assert.ok(onSale.includes(size), `${pick.handle} ${size} is on sale`);
  for (const variant of pick.variants) {
    const node = source.variants.edges.find((edge) => edge.node.id === variant.id)?.node;
    assert.ok(node?.availableForSale, `${variant.id} is on sale`);
    assert.equal(Math.round(parseFloat(node.price.amount) * 100), pick.priceCents);
    if (variant.size) assert.ok(onSale.includes(variant.size));
    if (country !== "US") assert.ok(!isUsOnly(pick.handle, variant.color), `${pick.handle} ${variant.color} ships to ${country}`);
  }
  for (const color of pick.colors) assert.ok(pick.variants.some((variant) => variant.color === color));
}

test("when the cart shows a pick: under the mark, US or Canada, standard shipping, something in it", () => {
  const base = { express: false, country: "US", subtotalCents: MARK - 500, lineCount: 1 };
  assert.equal(showsFreeShippingPick(base), true);
  assert.equal(showsFreeShippingPick({ ...base, country: "ca" }), true);
  assert.equal(showsFreeShippingPick({ ...base, subtotalCents: MARK - 1 }), true);
  // At and over the mark the cart already ships free: a lone $30 tee does.
  assert.equal(showsFreeShippingPick({ ...base, subtotalCents: 3000 }), false);
  assert.equal(showsFreeShippingPick({ ...base, subtotalCents: FREE_SHIPPING_THRESHOLD_CENTS }), false);
  assert.equal(showsFreeShippingPick({ ...base, subtotalCents: 7500 }), false);
  // Empty cart.
  assert.equal(showsFreeShippingPick({ ...base, subtotalCents: 0, lineCount: 0 }), false);
  // Express is charged on every order: nothing about free shipping.
  assert.equal(showsFreeShippingPick({ ...base, express: true }), false);
  // Unknown country, or one the mark doesn't hold for.
  assert.equal(showsFreeShippingPick({ ...base, country: null }), false);
  assert.equal(showsFreeShippingPick({ ...base, country: "GB" }), false);
  assert.equal(showsFreeShippingPick({ ...base, subtotalCents: Number.NaN }), false);
});

test("a Canadian cart $20 short gets one tee that closes the gap and ships to Canada", () => {
  const inCart = [tee];
  const pick = pickFreeShippingAddOn({ inCart, subtotalCents: MARK - 2000, country: "CA", catalog });
  assert.ok(pick);
  assertFits(pick, inCart, "CA");
  assert.equal(pick.closesGap, true);
  assert.ok(pick.priceCents >= 2000);
  // The lightest, cheapest kind that closes it: a tee, not a hoodie.
  assert.equal(garmentOf(product(pick.handle)), "tee");
  assert.equal(pick.priceCents, 3000);
  // Never the cap, which ships to the US only.
  assert.notEqual(pick.handle, CAP_OFFER_HANDLE);
});

test("a US cart under the mark is left to the cap's own line; nothing shows twice", () => {
  const capOffer = getCapOffer();
  assert.ok(capOffer, "the cap is on sale");
  const subtotalCents = MARK - 2000;
  assert.ok(showsCapOffer({ country: "US", subtotalCents, lines: [{ handle: tee.handle }], capPriceCents: capOffer.priceCents }));
  assert.equal(pickFreeShippingAddOn({ inCart: [tee], subtotalCents, country: "US", catalog, capOffer }), null);
  // With the cap off sale, the pick takes over.
  const pick = pickFreeShippingAddOn({ inCart: [tee], subtotalCents, country: "US", catalog, capOffer: null });
  assert.ok(pick);
  assertFits(pick, [tee], "US");
});

test("a US cart holding only the cap ships free already, so it gets no pick", () => {
  const subtotalCents = cents(cap);
  assert.ok(subtotalCents >= MARK);
  assert.equal(pickFreeShippingAddOn({ inCart: [cap], subtotalCents, country: "US", catalog, capOffer: null }), null);
});

test("no pick at or over the mark, for an empty cart, or outside the US and Canada", () => {
  assert.equal(pickFreeShippingAddOn({ inCart: [tee], subtotalCents: MARK, country: "CA", catalog }), null);
  assert.equal(pickFreeShippingAddOn({ inCart: [tee, tee], subtotalCents: 6000, country: "CA", catalog }), null);
  assert.equal(pickFreeShippingAddOn({ inCart: [], subtotalCents: 0, country: "CA", catalog }), null);
  assert.equal(pickFreeShippingAddOn({ inCart: [tee], subtotalCents: 3000, country: "GB", catalog }), null);
  assert.equal(pickFreeShippingAddOn({ inCart: [tee], subtotalCents: 3000, country: null, catalog }), null);
});

test("every real one-item cart, in the US and in Canada, ships free already and gets no pick", () => {
  for (const item of catalog.filter((p) => isPickable(p) && cents(p) >= MARK)) {
    for (const country of ["US", "CA"]) {
      assert.equal(pickFreeShippingAddOn({ inCart: [item], subtotalCents: cents(item), country, catalog }), null, `${item.handle} in ${country}`);
    }
  }
});

test("every one-item cart under the mark (none on sale today), in the US and in Canada, gets a fitting pick", () => {
  for (const item of catalog.filter((p) => isPickable(p) && cents(p) < FREE_SHIPPING_THRESHOLD_CENTS)) {
    for (const country of ["US", "CA"]) {
      const pick = pickFreeShippingAddOn({ inCart: [item], subtotalCents: cents(item), country, catalog });
      const capLine = country === "US" && item.handle !== CAP_OFFER_HANDLE;
      if (capLine) {
        assert.equal(pick, null, `${item.handle} in the US gets the cap's line`);
        continue;
      }
      assert.ok(pick, `${item.handle} in ${country} gets a pick`);
      assertFits(pick, [item], country);
      assert.equal(pick.closesGap, true, `${item.handle} in ${country}: ${pick.handle} closes the gap`);
    }
  }
});

test("when nothing closes the gap, the nearest price below it", () => {
  // A cart of $5 (made up) is $25 short; among $10 tees (made up) and nothing dearer, no item closes it.
  const tees = catalog.filter((p) => garmentOf(p) === "tee" && cents(p) === 3000 && p.handle !== tee.handle).map((p) => cheaper(p, 10));
  const pick = pickFreeShippingAddOn({ inCart: [tee], subtotalCents: 500, country: "CA", catalog: [tee, ...tees] });
  assert.ok(pick);
  assert.equal(pick.closesGap, false);
  assert.equal(pick.priceCents, 1000);
  // With a $15 tee (made up) in reach as well, the nearer $15 one.
  const fifteen = cheaper(catalog.find((p) => garmentOf(p) === "tee" && cents(p) === 4000 && isFairMade(p, catalog))!, 15);
  const nearer = pickFreeShippingAddOn({ inCart: [tee], subtotalCents: 500, country: "US", catalog: [tee, ...tees, fifteen], capOffer: null });
  assert.equal(nearer?.handle, fifteen.handle);
  assert.equal(nearer?.closesGap, false);
});

test("an item that closes the gap beats one that doesn't; a tee beats a dearer hoodie", () => {
  const hoodie = catalog.find((p) => garmentOf(p) === "hoodie" && isFairMade(p, catalog) && isPickable(p) && allToCanada(p));
  assert.ok(hoodie);
  // $15 short: the $30 tee closes it, so it wins over the $60 hoodie, which closes it too.
  const other = catalog.find((p) => garmentOf(p) === "tee" && cents(p) === 3000 && p.handle !== tee.handle && isFairMade(p, catalog) && allToCanada(p))!;
  const pick = pickFreeShippingAddOn({ inCart: [tee], subtotalCents: MARK - 1500, country: "CA", catalog: [tee, hoodie, other] });
  assert.equal(pick?.handle, other.handle);
  // $25 short, beside a $20 tee (made up): only the hoodie closes it.
  const far = pickFreeShippingAddOn({ inCart: [tee], subtotalCents: MARK - 2500, country: "CA", catalog: [tee, hoodie, cheaper(other, 20)] });
  assert.equal(far?.handle, hoodie.handle);
  assert.equal(far?.closesGap, true);
});

test("an item off the labour lists is never picked", () => {
  const notFair = catalog.filter((p) => isPickable(p) && !isFairMade(p, catalog));
  // None today (tests/fair-made.test.ts, OFF_THE_LISTS), so this guards any that comes back.
  for (const country of ["US", "CA"]) {
    const pick = pickFreeShippingAddOn({ inCart: [tee], subtotalCents: MARK - 500, country, catalog, capOffer: null });
    assert.ok(pick && !notFair.some((p) => p.handle === pick.handle));
  }
  assert.equal(pickFreeShippingAddOn({ inCart: [tee], subtotalCents: MARK - 500, country: "US", catalog: [tee, ...notFair], capOffer: null }), null);
});

test("the pick is the best match among the items that fit as well, even the cart's top goes-with item", () => {
  // The cart shows one suggestion at a time (app/lib/cart-suggestion.ts), so nothing is skipped for showing above.
  const ranked = pickGoesWithCart([tee], catalog, catalog.length).map((match) => match.product.handle);
  const pick = pickFreeShippingAddOn({ inCart: [tee], subtotalCents: MARK - 2000, country: "CA", catalog });
  assert.ok(pick);
  assert.equal(pick.matched, true, `${pick.handle} is a real match for ${tee.handle}`);
  // Each item matched more closely is one the pick may not offer here, or a heavier or dearer one.
  for (const handle of ranked.slice(0, ranked.indexOf(pick.handle))) {
    const alone = pickFreeShippingAddOn({ inCart: [tee], subtotalCents: MARK - 2000, country: "CA", catalog: [tee, product(handle)] });
    const asGood =
      alone?.handle === handle &&
      alone.closesGap === pick.closesGap &&
      garmentOf(product(handle)) === garmentOf(product(pick.handle)) &&
      alone.priceCents === pick.priceCents;
    assert.ok(!asGood, `${handle} matches ${tee.handle} better than ${pick.handle} and fits as well`);
  }
  // The cart's own top goes-with item, once skipped, is the pick whenever it is a $30 tee that fits.
  const top = product(ranked[0]);
  const topAlone = pickFreeShippingAddOn({ inCart: [tee], subtotalCents: MARK - 2000, country: "CA", catalog: [tee, top] });
  if (topAlone?.handle === top.handle && garmentOf(top) === "tee" && topAlone.priceCents === 3000) {
    assert.equal(pick.handle, top.handle);
  }
});

test("the pick varies with the cart: no one item is the pick for most carts", () => {
  const counts = new Map<string, number>();
  let carts = 0;
  let matched = 0;
  // Each one-tee cart, as if $20 short of the mark (a real one already ships free).
  for (const item of catalog.filter((p) => isPickable(p) && garmentOf(p) === "tee")) {
    const pick = pickFreeShippingAddOn({ inCart: [item], subtotalCents: MARK - 2000, country: "CA", catalog });
    if (!pick) continue;
    carts++;
    if (pick.matched) matched++;
    counts.set(pick.handle, (counts.get(pick.handle) ?? 0) + 1);
  }
  assert.ok(carts >= 20, `${carts} one-tee carts in Canada get a pick`);
  const most = Math.max(...Array.from(counts.values()));
  // Before the cart showed one suggestion at a time, one tee was the pick in about half of these carts.
  assert.ok(most <= carts / 4, `one item is the pick in ${most} of ${carts} carts`);
  assert.ok(counts.size >= carts / 3, `${counts.size} different picks for ${carts} carts`);
  // Nearly every pick is a real match (shared theme, colour or series), not a plain add-on.
  assert.ok(matched >= carts * 0.9, `${matched} of ${carts} picks match their cart`);
});
