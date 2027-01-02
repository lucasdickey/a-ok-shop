import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { getAllProducts, type SimpleProduct } from "@/app/lib/catalog";
import { pickFreeShippingAddOn } from "@/app/lib/free-shipping-pick";
import { colorsOf, isPickable, pickGoesWith, pickGoesWithCart, toGoesWithCard } from "@/app/lib/goes-with";
import {
  describeReason,
  pickCartLine,
  pickColor,
  pickForCountry,
  pickImage,
  pickInOwnColor,
  pickPageHref,
  type GoesWithCard,
} from "@/app/lib/goes-with-card";
import { isUsOnly } from "@/app/lib/us-only";

// A pick labelled by colour ("Also in White") is named and shown in the shopper's own colour when it sells in it.
// Before, it took the first colour the two products share: a Navy hoodie's cart was offered a White tee that
// also sells in Navy.

const catalog = getAllProducts();
const onSale = catalog.filter(isPickable);
const product = (handle: string): SimpleProduct => {
  const found = catalog.find((p) => p.handle === handle);
  assert.ok(found, `${handle} is in the catalog`);
  return found;
};
const cents = (p: SimpleProduct) => Math.round(parseFloat(p.priceRange.minVariantPrice.amount) * 100);

/** The cart's "goes with" picks as the server sends them, and as the cart shows them (GoesWithCart.tsx). */
const cartPicks = (inCart: SimpleProduct[], own: string[], country: string | null, max?: number) =>
  pickGoesWithCart(inCart, catalog, max)
    .map((pick) => toGoesWithCard(pick.product, pick.reason, { withVariants: true }))
    .map((card) => ({ card, shown: pickForCountry(pickInOwnColor(card, own, country), country) }));

/** One product among everything that goes with a cart, wherever it comes: a newer product can take the first place. */
function pickOf(handle: string, inCart: SimpleProduct, own: string, country: string) {
  const found = cartPicks([inCart], [own], country, catalog.length).find(({ card }) => card.handle === handle);
  assert.ok(found, `${handle} goes with ${inCart.handle}`);
  return found;
}

/** The label, photo, address and cart line of a pick all name this colour. */
function assertAllIn(pick: GoesWithCard, color: string, own: string[], at: string) {
  assert.equal(describeReason(pick.reason), `Also in ${color}`, at);
  assert.equal(pickColor(pick, own), color, at);
  const image = pickImage(pick, color);
  assert.equal(image.color, color, `${at}: the photo`);
  assert.equal(pickPageHref(pick, color), `/products/${pick.handle}?color=${encodeURIComponent(color)}`, at);
  if (!pick.variants) return;
  const variant = pick.variants.find((v) => v.color === color);
  assert.ok(variant, `${at}: a variant to add`);
  const line = pickCartLine(pick, variant.id, { size: variant.size, color, imageUrl: image.url });
  assert.equal(line.color, color, at);
  assert.equal(line.image, image.url, at);
}

test("a Navy Ape-ocalypse hoodie is offered the Shape Mismatch Tee in Navy, in the US and Canada", () => {
  for (const country of ["US", "CA"]) {
    const hoodie = product("ape-ocalypse-drip-dress-for-the-unknown");
    const { card, shown } = pickOf("a-ok-shape-mismatch-tee", hoodie, "Navy", country);
    assert.deepEqual(card.reason, { kind: "colour", colour: "White" });
    assert.ok(shown, country);
    assertAllIn(shown, "Navy", ["Navy"], country);
  }
});

test("every pick labelled by colour names the shopper's own where it sells in it and ships it; nothing else changes", () => {
  let renamed = 0;
  for (const country of ["US", "CA", null]) {
    for (const base of onSale) {
      const onPage = pickGoesWith(base, catalog).map((pick) => toGoesWithCard(pick.product, pick.reason));
      const freeShipping = pickFreeShippingAddOn({ inCart: [base], subtotalCents: cents(base), country, catalog });
      for (const own of colorsOf(base)) {
        const inCart = cartPicks([base], [own], country).map(({ card }) => card);
        for (const card of [...onPage, ...inCart, ...(freeShipping ? [freeShipping] : [])]) {
          const at = `${country}: ${base.handle} in ${own} → ${card.handle}`;
          const pick = pickInOwnColor(card, [own], country);
          const sends = card.colors.includes(own) && (country === "US" || !isUsOnly(card.handle, own));
          if (card.reason.kind !== "colour" || !sends) {
            assert.deepEqual(pick, card, at);
            continue;
          }
          assert.deepEqual({ ...pick, reason: card.reason }, card, `${at}: only the label differs`);
          assertAllIn(pick, own, [own], at);
          if (card.reason.colour !== own) renamed += 1;
        }
      }
    }
  }
  assert.ok(renamed > 50, `only ${renamed} picks were renamed`);
});

test("with several colours in the cart, the first one added that the pick sells in", () => {
  const card = toGoesWithCard(product("a-ok-drift-hoodie"), { kind: "colour", colour: "White" });
  const label = (own: Array<string | undefined>) => describeReason(pickInOwnColor(card, own, "US").reason);
  assert.equal(label(["Green", "Red"]), "Also in Green");
  assert.equal(label(["Red", "Green"]), "Also in Red");
  // One it isn't sold in, or a line with no colour, is passed over.
  assert.equal(label(["Navy", undefined, "Green"]), "Also in Green");
  // None of them: as before.
  assert.equal(label(["Navy"]), "Also in White");
  assert.equal(label([]), "Also in White");
  // A pick with another reason keeps it.
  const series: GoesWithCard = { ...card, reason: { kind: "series" } };
  assert.equal(pickInOwnColor(series, ["Green"], "US"), series);
});

test("outside the US, no pick is offered in a colour that ships to the US only", () => {
  const club = product("hallucination-club-2026-edition");
  const card = toGoesWithCard(club, { kind: "colour", colour: "Navy" }, { withVariants: true });
  assert.ok(isUsOnly(card.handle, "Oat"));
  assert.equal(describeReason(pickInOwnColor(card, ["Oat"], "US").reason), "Also in Oat");
  for (const country of ["CA", null]) {
    assert.equal(describeReason(pickInOwnColor(card, ["Oat"], country).reason), "Also in Navy");
    assert.equal(describeReason(pickInOwnColor(card, ["Oat", "Green"], country).reason), "Also in Green");
    for (const base of onSale) {
      for (const own of colorsOf(base)) {
        for (const { shown } of cartPicks([base], [own], country)) {
          if (!shown) continue;
          const color = pickColor(shown, [own]);
          assert.ok(!isUsOnly(shown.handle, color), `${country}: ${base.handle} in ${own} → ${shown.handle} in ${color}`);
        }
      }
    }
  }
});

test("a pick whose first shared colour is US only stays in Canada when the shopper's own ships there", () => {
  const typewriter = product("a-ok-the-typewriter");
  const { card, shown } = pickOf("same-vibes-but-more", typewriter, "Black", "CA");
  assert.deepEqual(card.reason, { kind: "colour", colour: "Beige" });
  assert.equal(pickForCountry(card, "CA"), null, "dropped for its label alone");
  assert.ok(shown);
  assertAllIn(shown, "Black", ["Black"], "Canada");
  // With Beige or Brown in the cart there is no such colour, so it still goes.
  for (const own of ["Beige", "Brown"]) assert.equal(pickOf("same-vibes-but-more", typewriter, own, "CA").shown, null, own);
});

test("both cart suggestions and the product page show it", () => {
  // These are .tsx files, which the tests can't load: this reads the calls to the rules tested above.
  const read = (path: string) => readFileSync(`app/components/${path}.tsx`, "utf8");
  const cart = read("cart/GoesWithCart");
  assert.match(cart, /pickForCountry\(pickInOwnColor\(pick, cartColors, country\), country\)/);
  assert.match(cart, /preferredColors=\{cartColors\}/);
  const freeShipping = read("cart/FreeShippingPick");
  assert.match(
    freeShipping,
    /const \{ reason \} = pickInOwnColor\(pick, cartColors, country\);\s+const color = pickColor\(\{ \.\.\.pick, reason \}, cartColors\);/
  );
  assert.match(freeShipping, /describeReason\(reason\)/);
  assert.match(
    read("product/GoesWith"),
    /const pick = pickInOwnColor\(listed, \[selectedColor\], country\);\s+const color = pickColor\(pick, \[selectedColor\]\);/
  );
});
