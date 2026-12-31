import { test } from "node:test";
import assert from "node:assert/strict";
import { getAllProducts, getProductByHandle, type SimpleProduct } from "@/app/lib/catalog";
import { CAP_OFFER_HANDLE } from "@/app/lib/cap-offer";
import { getCapOffer } from "@/app/lib/cap-offer-server";
import {
  MAX_GOES_WITH_IN_CART,
  capOfferState,
  cartSuggestion,
  freeShippingPickState,
  goesWithInCart,
  type CartSuggestion,
} from "@/app/lib/cart-suggestion";
import { isFairMade } from "@/app/lib/fair-made";
import { FREE_SHIPPING_THRESHOLD_CENTS } from "@/app/lib/free-shipping";
import { pickFreeShippingAddOn } from "@/app/lib/free-shipping-pick";
import { colorsOf, garmentOf, isPickable, pickGoesWithCart, toGoesWithCard } from "@/app/lib/goes-with";
import { pickForCountry, type GoesWithCard } from "@/app/lib/goes-with-card";
import { isUsOnly } from "@/app/lib/us-only";

// The cart shows one suggestion at a time (app/lib/cart-suggestion.ts): the free-shipping pick or the cap's
// line where one fits, else the best "goes with" pick. Before, a Canadian one-tee cart showed three $30 tees.

const catalog = getAllProducts();
const product = (handle: string): SimpleProduct => {
  const found = getProductByHandle(handle);
  assert.ok(found, `${handle} is in the catalog`);
  return found;
};
const cents = (p: SimpleProduct) => Math.round(parseFloat(p.priceRange.minVariantPrice.amount) * 100);
const allToCanada = (p: SimpleProduct) => !isUsOnly(p.handle) && colorsOf(p).every((color) => !isUsOnly(p.handle, color));
const fairTees = catalog.filter(
  (p) => garmentOf(p) === "tee" && cents(p) === 3000 && isPickable(p) && isFairMade(p, catalog) && allToCanada(p)
);
const [tee, otherTee] = fairTees;
const cap = product(CAP_OFFER_HANDLE);
const hoodie = catalog.find((p) => garmentOf(p) === "hoodie" && isPickable(p) && isFairMade(p, catalog) && allToCanada(p))!;
const capOffer = getCapOffer();

type Shown = { kind: CartSuggestion; handle: string };

/**
 * What the drawer shows for a cart, once everything has loaded: each line's state as its component works it
 * out, the pick as /api/free-shipping-pick answers, and the "goes with" picks as /api/goes-with answers and
 * GoesWithCart narrows them for the visitor's country.
 */
function cartView(
  inCart: SimpleProduct[],
  country: string,
  express = false,
  sold: SimpleProduct[] = catalog
): { suggestion: CartSuggestion | null; shown: Shown[] } {
  const subtotalCents = inCart.reduce((sum, p) => sum + cents(p), 0);
  const lines = inCart.map((p) => ({ handle: p.handle }));
  const capState = capOfferState({
    hidden: express,
    countryKnown: true,
    country,
    capPriceCents: capOffer?.priceCents ?? null,
    capLoaded: true,
    subtotalCents,
    lines,
  });
  const answer =
    inCart.length > 0 && subtotalCents < FREE_SHIPPING_THRESHOLD_CENTS
      ? pickFreeShippingAddOn({ inCart, subtotalCents, country, catalog: sold })
      : null;
  const pickState = freeShippingPickState({
    hidden: false,
    express,
    countryKnown: true,
    country,
    subtotalCents,
    lineCount: inCart.length,
    answer,
    handlesInCart: new Set(inCart.map((p) => p.handle)),
  });
  const suggestion = cartSuggestion({ capOffer: capState, freeShippingPick: pickState });

  const shown: Shown[] = [];
  // The drawer shows the cap's line only when it is the one suggestion; the others show by their own state.
  if (capState === "shown" && suggestion === "cap-offer") shown.push({ kind: "cap-offer", handle: CAP_OFFER_HANDLE });
  if (pickState === "shown" && answer) shown.push({ kind: "free-shipping-pick", handle: answer.handle });
  if (suggestion === "goes-with" && inCart.length > 0) {
    const cards = pickGoesWithCart(inCart, catalog)
      .map(({ product: picked, reason }) => toGoesWithCard(picked, reason, { withVariants: true }))
      .map((card) => pickForCountry(card, country))
      .filter((card): card is GoesWithCard => card !== null);
    for (const card of goesWithInCart(cards)) shown.push({ kind: "goes-with", handle: card.handle });
  }
  return { suggestion, shown };
}

const tees = (shown: Shown[]) => shown.filter((item) => garmentOf(product(item.handle)) === "tee");

test("the samples: two fair-made $30 tees that ship to Canada, a hoodie, and the cap on sale", () => {
  assert.ok(tee && otherTee && hoodie);
  assert.ok(capOffer, "the cap is on sale");
  assert.equal(MAX_GOES_WITH_IN_CART, 1);
});

test("a Canadian one-tee cart shows one suggestion: a tee that reaches free shipping", () => {
  const { suggestion, shown } = cartView([tee], "CA");
  assert.equal(suggestion, "free-shipping-pick");
  assert.equal(shown.length, 1);
  assert.equal(shown[0].kind, "free-shipping-pick");
  assert.equal(garmentOf(product(shown[0].handle)), "tee");
});

test("a US one-tee cart shows one matching tee, and not the cap", () => {
  const { suggestion, shown } = cartView([tee], "US");
  assert.equal(suggestion, "free-shipping-pick");
  assert.equal(shown.length, 1);
  assert.equal(tees(shown).length, 1);
});

test("a US one-tee cart with no other tee on sale shows the cap's line alone", () => {
  const { suggestion, shown } = cartView([tee], "US", false, [tee, hoodie, cap]);
  assert.equal(suggestion, "cap-offer");
  assert.deepEqual(shown, [{ kind: "cap-offer", handle: CAP_OFFER_HANDLE }]);
  assert.equal(tees(shown).length, 0);
});

test("a US cart holding only the cap shows one tee that reaches free shipping", () => {
  const { suggestion, shown } = cartView([cap], "US");
  assert.equal(suggestion, "free-shipping-pick");
  assert.equal(shown.length, 1);
  assert.equal(garmentOf(product(shown[0].handle)), "tee");
});

test("a two-tee cart, already shipping free, shows the one best 'goes with' pick", () => {
  for (const country of ["US", "CA"]) {
    const { suggestion, shown } = cartView([tee, otherTee], country);
    assert.equal(suggestion, "goes-with", country);
    assert.equal(shown.length, 1, `${country}: one pick`);
    assert.equal(shown[0].kind, "goes-with");
    // The best one: the first the goes-with rules give that ships there.
    const best = pickGoesWithCart([tee, otherTee], catalog)
      .map(({ product: picked, reason }) => pickForCountry(toGoesWithCard(picked, reason, { withVariants: true }), country))
      .find((card) => card !== null);
    assert.equal(shown[0].handle, best?.handle, country);
  }
});

test("an empty cart shows nothing", () => {
  for (const country of ["US", "CA"]) {
    assert.deepEqual(cartView([], country).shown, [], country);
  }
});

test("with express ticked, no free-shipping line: at most the one 'goes with' pick", () => {
  for (const country of ["US", "CA"]) {
    for (const inCart of [[tee], [tee, otherTee], [hoodie]]) {
      const { suggestion, shown } = cartView(inCart, country, true);
      assert.ok(suggestion === "goes-with", `${country} ${inCart.map((p) => p.handle)}`);
      assert.ok(shown.length <= 1);
      assert.ok(shown.every((item) => item.kind === "goes-with"));
    }
  }
});

test("every one- and two-item cart, US and Canada, express or not, shows at most one suggestion", () => {
  const pickable = catalog.filter(isPickable);
  const carts: SimpleProduct[][] = [[], ...pickable.map((p) => [p])];
  for (let i = 0; i < pickable.length; i++) {
    for (let j = i + 1; j < pickable.length; j++) carts.push([pickable[i], pickable[j]]);
  }
  let checked = 0;
  for (const inCart of carts) {
    for (const country of ["US", "CA"]) {
      for (const express of [false, true]) {
        const { shown } = cartView(inCart, country, express);
        const label = `${country}${express ? " express" : ""}: ${inCart.map((p) => p.handle).join(" + ") || "empty"}`;
        assert.ok(shown.length <= 1, `${label} shows ${shown.map((item) => `${item.kind} ${item.handle}`).join(", ")}`);
        assert.ok(tees(shown).length <= 1, label);
        if (express) assert.ok(shown.every((item) => item.kind === "goes-with"), `${label}: nothing for free shipping`);
        checked++;
      }
    }
  }
  assert.ok(checked > 400, `checked ${checked} carts`);
});

test("while a free-shipping line is loading, nothing shows, so a 'goes with' pick doesn't flash up", () => {
  const base = { hidden: false, country: null, capPriceCents: null, capLoaded: false, subtotalCents: 3000, lines: [{ handle: tee.handle }] };
  // Country not looked up yet: both lines wait, under the mark.
  assert.equal(capOfferState({ ...base, countryKnown: false }), "pending");
  const pickBase = { hidden: false, express: false, subtotalCents: 3000, lineCount: 1, handlesInCart: new Set<string>() };
  assert.equal(freeShippingPickState({ ...pickBase, countryKnown: false, country: null, answer: undefined }), "pending");
  assert.equal(cartSuggestion({ capOffer: "pending", freeShippingPick: "none" }), null);
  assert.equal(cartSuggestion({ capOffer: "none", freeShippingPick: "pending" }), null);
  // The cap has loaded and the tee hasn't: the cap waits, so it doesn't flash up before the tee.
  assert.equal(cartSuggestion({ capOffer: "shown", freeShippingPick: "pending" }), null);
  // A US visitor while the cap loads; a Canadian one while the pick loads.
  assert.equal(capOfferState({ ...base, countryKnown: true, country: "US" }), "pending");
  assert.equal(freeShippingPickState({ ...pickBase, countryKnown: true, country: "CA", answer: undefined }), "pending");
  // Over the mark, or with express, neither line can show: no wait.
  assert.equal(capOfferState({ ...base, countryKnown: false, subtotalCents: 6000 }), "none");
  assert.equal(freeShippingPickState({ ...pickBase, countryKnown: false, country: null, subtotalCents: 6000, answer: undefined }), "none");
  assert.equal(freeShippingPickState({ ...pickBase, express: true, countryKnown: false, country: null, answer: undefined }), "none");
  assert.equal(cartSuggestion({ capOffer: "none", freeShippingPick: "none" }), "goes-with");
});

test("the pick goes first where both lines fit, the cap's line where there is no pick, and a pick already in the cart doesn't show", () => {
  assert.equal(cartSuggestion({ capOffer: "shown", freeShippingPick: "shown" }), "free-shipping-pick");
  assert.equal(cartSuggestion({ capOffer: "pending", freeShippingPick: "shown" }), "free-shipping-pick");
  assert.equal(cartSuggestion({ capOffer: "shown", freeShippingPick: "none" }), "cap-offer");
  assert.equal(cartSuggestion({ capOffer: "none", freeShippingPick: "shown" }), "free-shipping-pick");
  const state = freeShippingPickState({
    hidden: false,
    express: false,
    countryKnown: true,
    country: "CA",
    subtotalCents: 3000,
    lineCount: 1,
    answer: { handle: otherTee.handle },
    handlesInCart: new Set([otherTee.handle]),
  });
  assert.equal(state, "none");
  // Unknown country once looked up: no free-shipping line, so the "goes with" pick.
  assert.equal(
    capOfferState({ hidden: false, countryKnown: true, country: null, capPriceCents: 3200, capLoaded: false, subtotalCents: 3000, lines: [{ handle: tee.handle }] }),
    "none"
  );
});

test("the cart shows only the first 'goes with' pick left for it", () => {
  assert.deepEqual(goesWithInCart(["a", "b"]), ["a"]);
  assert.deepEqual(goesWithInCart([]), []);
});
