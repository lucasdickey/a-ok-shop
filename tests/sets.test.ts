import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type Stripe from "stripe";
import { findCatalogVariant, getAllProducts, getProductByHandle, type SimpleProduct } from "@/app/lib/catalog";
import { isFairMade } from "@/app/lib/fair-made";
import {
  addingToSets,
  cartSetLine,
  itemsInSets,
  joinsASet,
  productSetLine,
  setSaving,
  setOfferLine,
  setUnitCents,
  SET_PERCENT_OFF,
  type SetKind,
} from "@/app/lib/sets";
import { productSetLineFor, setKindOf, setKindsByHandle } from "@/app/lib/sets-server";
import {
  createStoreCheckoutSession,
  priceStoreCart,
  quoteStoreCheckout,
  type CartItemInput,
  type PricedCart,
} from "@/app/lib/store-checkout";
import {
  EXPRESS_SPEED,
  FREE_SHIPPING_THRESHOLD_CENTS,
  SHIPPING_SPEED_KEY,
  expressCartCents,
  expressShippingCents,
} from "@/app/lib/shipping";
import { expressCartShippingLine } from "@/app/lib/free-shipping";
import { getClothingSizes, sizesInColor } from "@/app/lib/sizes";
import { MONTHLY_DEAL, monthlyDealVariantId } from "@/app/lib/monthly-deal";
import { priceMonthlyDealLines } from "@/app/lib/monthly-deal-checkout";
import { toOrder } from "@/app/lib/paid-orders";
import { planPrintfulOrder, type PrintfulSettings } from "@/app/lib/printful";

/*
 * Sets (app/lib/sets.ts): two fair-made tees, or a tee and the cap, cost 10% less each. Checkout
 * prices them itself (no Stripe coupon), and every item still reaches Printful as a whole item.
 */

type Variant = SimpleProduct["variants"]["edges"][number]["node"];
const optionOf = (variant: Variant, name: string) =>
  variant.selectedOptions?.find((option) => option.name.toLowerCase() === name)?.value;
const cents = (variant: Variant) => Math.round(parseFloat(variant.price.amount) * 100);

function product(handle: string): SimpleProduct {
  const found = getProductByHandle(handle);
  assert.ok(found, `${handle} is in the catalog`);
  return found;
}

/** A cart line for `handle` in `color` (else its first colour on sale) and `size`. */
function item(handle: string, options: { color?: string; size?: string; quantity?: number } = {}): CartItemInput {
  const variants = product(handle).variants.edges.map((edge) => edge.node).filter((node) => node.availableForSale);
  const variant = variants.find((node) => !options.color || optionOf(node, "color") === options.color);
  assert.ok(variant, `${handle} sells ${options.color ?? "a colour"}`);
  return { variantId: variant.id, quantity: options.quantity ?? 1, size: options.size, color: optionOf(variant, "color") };
}

const TEE = "a-ok-key-rotation-tee";
const OTHER_TEE = "a-ok-local-minimum-tee";
const CAP = "a-ok-cap";
const HOODIE = "a-ok-escape-key-hoodie";
/*
 * A tee whose record names no maker and whose Printful variants no other record names, so no labour
 * list covers it. Every tee on sale is fair-made today (#261 moved the last one, the Keystrokes tee, onto
 * the Bella + Canvas 3001), so the test makes one from a real tee rather than naming a catalog product.
 */
function unlistedTee(): SimpleProduct {
  const base = product(TEE);
  return {
    ...base,
    handle: "a-tee-no-record-names",
    description: "A tee.",
    variants: {
      ...base.variants,
      edges: base.variants.edges.map((edge, index) => ({ ...edge, node: { ...edge.node, id: `stand-in-${index}`, sku: "" } })),
    },
  };
}

function priced(items: CartItemInput[]): PricedCart {
  const result = priceStoreCart(items);
  assert.ok(!("error" in result), "error" in result ? result.error : "");
  return result;
}

const unitAmounts = (cart: PricedCart) => cart.lineItems.map((line) => [line.price_data?.unit_amount, line.quantity]);
const metadataOf = (line: Stripe.Checkout.SessionCreateParams.LineItem) => line.price_data?.product_data?.metadata;

/* ------------------------------------------------------------------ the rule */

describe("the set rule", () => {
  it("takes 10% off each item, to the cent", () => {
    assert.equal(SET_PERCENT_OFF, 10);
    assert.equal(setUnitCents(3000), 2700);
    assert.equal(setUnitCents(3200), 2880);
    assert.equal(setUnitCents(4000), 3600);
    assert.equal(setUnitCents(4500), 4050);
    assert.equal(setUnitCents(3999), 3599);
  });

  it("pairs two tees, or a tee and the cap", () => {
    const tee = (quantity = 1, unitCents = 3000) => ({ kind: "tee" as SetKind, unitCents, quantity });
    const cap = (quantity = 1) => ({ kind: "cap" as SetKind, unitCents: 3200, quantity });
    const other = (quantity = 1) => ({ kind: null, unitCents: 6000, quantity });

    assert.deepEqual(itemsInSets([tee()]), [0]);
    assert.deepEqual(itemsInSets([tee(2)]), [2]);
    assert.deepEqual(itemsInSets([tee(), tee()]), [1, 1]);
    assert.deepEqual(itemsInSets([tee(), cap()]), [1, 1]);
    assert.deepEqual(itemsInSets([tee(3)]), [2], "a third tee keeps its full price");
    assert.deepEqual(itemsInSets([tee(4)]), [4]);
    assert.deepEqual(itemsInSets([tee(), cap(2)]), [1, 1], "a second cap needs a tee of its own");
    assert.deepEqual(itemsInSets([cap(2)]), [0], "two caps are no set");
    assert.deepEqual(itemsInSets([tee(3), cap()]), [3, 1], "a tee and the cap, then two tees");
    assert.deepEqual(itemsInSets([tee(2), cap(1)]), [1, 1], "$30 tees: a tee and the $32 cap save more than two tees");
    assert.deepEqual(itemsInSets([other(2), tee()]), [0, 0], "a hoodie is in no set");
    assert.deepEqual(itemsInSets([tee(0), tee(-1)]), [0, 0]);
    assert.deepEqual(itemsInSets([]), []);
  });

  it("puts the dearer tees in sets first", () => {
    const lines = [
      { kind: "tee" as SetKind, unitCents: 3000, quantity: 1 },
      { kind: "tee" as SetKind, unitCents: 4500, quantity: 1 },
      { kind: "tee" as SetKind, unitCents: 3000, quantity: 1 },
    ];
    assert.deepEqual(itemsInSets(lines), [1, 1, 0]);
    assert.deepEqual(setSaving(lines), { items: 2, cents: 300 + 450 });
  });

  it("makes the sets that save the buyer the most", () => {
    const tees = (unitCents: number, quantity = 2) => ({ kind: "tee" as SetKind, unitCents, quantity });
    const cap = { kind: "cap" as SetKind, unitCents: 3200, quantity: 1 };

    // Two $40 tees and the cap: the two tees save $8.00; a tee and the cap would save $7.20.
    assert.deepEqual(itemsInSets([tees(4000), cap]), [2, 0]);
    assert.deepEqual(setSaving([tees(4000), cap]), { items: 2, cents: 800 });
    // Two $45 tees and the cap: $9.00, not $7.70.
    assert.deepEqual(setSaving([tees(4500), cap]), { items: 2, cents: 900 });
    // Two $30 tees and the cap: a tee and the cap save $6.20, two tees $6.00.
    assert.deepEqual(setSaving([tees(3000), cap]), { items: 2, cents: 620 });
    // A $40 tee, a $30 tee and the cap: the cap pairs with the cheaper tee, nothing better is left.
    assert.deepEqual(setSaving([tees(4000, 1), tees(3000, 1), cap]), { items: 2, cents: 720 });
    // Three tees and the cap: all four go in sets, whatever the prices.
    assert.deepEqual(itemsInSets([tees(4500, 3), cap]), [3, 1]);

    // Every cart: no arrangement of sets saves more than the one chosen.
    for (const teeCents of [2500, 3000, 3200, 3500, 4000, 4500]) {
      for (const teeCount of [0, 1, 2, 3, 4]) {
        for (const capCount of [0, 1, 2]) {
          const lines = [tees(teeCents, teeCount), tees(3000, 1), { ...cap, quantity: capCount }];
          const best = Math.max(
            ...Array.from({ length: Math.min(capCount, teeCount + 1) + 1 }, (_, caps) => {
              const all = [...Array(teeCount).fill(teeCents), 3000].sort((a, b) => b - a);
              const inSets = all.slice(0, caps + 2 * Math.floor((all.length - caps) / 2));
              return [...inSets, ...Array(caps).fill(3200)].reduce((sum, cents) => sum + cents - setUnitCents(cents), 0);
            })
          );
          assert.equal(setSaving(lines).cents, best, `${teeCount} × ${teeCents} + $30 tee + ${capCount} caps`);
        }
      }
    }
  });

  it("says whether one more item would make a set", () => {
    const oneTee = [{ kind: "tee" as SetKind, unitCents: 3000, quantity: 1 }];
    assert.equal(joinsASet(oneTee, "cap", 3200), true);
    assert.equal(joinsASet(oneTee, "tee", 3000), true);
    assert.equal(joinsASet([], "cap", 3200), false);
    assert.equal(joinsASet([{ kind: "tee" as SetKind, unitCents: 3000, quantity: 2 }], "cap", 3200), false);
  });

  it("tells a suggestion what its item pairs with, and the saving once it is in", () => {
    const tee = (unitCents: number, quantity = 1) => ({ kind: "tee" as SetKind, unitCents, quantity });
    const cap = { kind: "cap" as SetKind, unitCents: 3200, quantity: 1 };
    // A tee added to a lone tee or a lone cap makes a set: 10% off both.
    assert.deepEqual(addingToSets([tee(3000)], "tee", 3000), { partner: "tee", savingCents: 600 });
    assert.deepEqual(addingToSets([cap], "tee", 3000), { partner: "cap", savingCents: 620 });
    // No set: an empty cart, a cart whose tees are already a set, a tee and the cap already a set,
    // and an item in no set (a hoodie) beside a tee.
    assert.deepEqual(addingToSets([], "tee", 3000), { partner: null, savingCents: 0 });
    assert.deepEqual(addingToSets([tee(3000, 2)], "tee", 3000), { partner: null, savingCents: 600 });
    assert.deepEqual(addingToSets([tee(3000), cap], "tee", 3000), { partner: null, savingCents: 620 });
    assert.deepEqual(addingToSets([{ kind: undefined, unitCents: 4500, quantity: 1 }], "tee", 3000), {
      partner: null,
      savingCents: 0,
    });
    // The saving is the cart's whole saving after the add, as the cart's subtotal takes it off.
    const after = addingToSets([tee(3000, 3)], "tee", 3000);
    assert.equal(after.partner, "tee");
    assert.equal(after.savingCents, setSaving([tee(3000, 4)]).cents);
    assert.equal(setOfferLine("tee"), `With your tee it's a set: ${SET_PERCENT_OFF}% off both.`);
    assert.equal(setOfferLine("cap"), `With your cap it's a set: ${SET_PERCENT_OFF}% off both.`);
  });

  it("keeps a set tee suggestion's free-shipping promise at set prices", () => {
    // The cheapest set tee with the cheapest partner, both at set prices, still reaches free shipping.
    const kinds = setKindsByHandle();
    const cents = (kind: SetKind) =>
      Math.min(
        ...getAllProducts()
          .filter((product) => kinds[product.handle] === kind)
          .map((product) => Math.round(parseFloat(product.priceRange.minVariantPrice.amount) * 100))
      );
    const tee = cents("tee");
    for (const partner of ["tee", "cap"] as SetKind[]) {
      const lines = [{ kind: partner, unitCents: cents(partner), quantity: 1 }];
      const { partner: joined, savingCents } = addingToSets(lines, "tee", tee);
      assert.equal(joined, partner);
      assert.ok(cents(partner) + tee - savingCents >= FREE_SHIPPING_THRESHOLD_CENTS, partner);
    }
  });

  it("speaks plainly: no timers, no pressure", () => {
    const lines = [productSetLine("tee", true), productSetLine("tee", false), productSetLine("cap", true), cartSetLine(2), cartSetLine(1)];
    for (const line of lines) {
      assert.match(line, /10%/);
      assert.doesNotMatch(line, /limited|hurry|today|now|last chance|ends|deal|save big|!/i, line);
    }
    assert.match(productSetLine("tee", true), /cap \(US only\)/);
    assert.doesNotMatch(productSetLine("tee", false), /cap/);
    assert.equal(cartSetLine(2), "Set price, 10% off 2 items");
  });
});

/* ------------------------------------------------------------------ which products */

describe("which products go in a set", () => {
  const all = getAllProducts();
  const kinds = setKindsByHandle();

  it("only fair-made tees on the Bella + Canvas 3001, and the cap", () => {
    assert.equal(kinds[CAP], "cap");
    assert.equal(kinds[TEE], "tee");
    for (const [handle, kind] of Object.entries(kinds)) {
      const found = product(handle);
      assert.ok(isFairMade(found, all), `${handle} is fair-made`);
      assert.ok(found.availableForSale, `${handle} is on sale`);
      if (kind === "tee") assert.match(found.productType, /t-?shirt/i, `${handle} is a tee`);
    }
    assert.equal(setKindOf(unlistedTee(), all), null, "a tee whose maker is on no list is in no set");
    assert.equal(kinds[HOODIE], undefined, "hoodies are in no set");
    assert.equal(Object.values(kinds).filter((kind) => kind === "cap").length, 1);
  });

  it("covers every fair-made 3001 tee on sale", () => {
    const tees = all.filter((p) => p.availableForSale && setKindOf(p, all) === "tee").map((p) => p.handle);
    assert.deepEqual(
      Object.keys(kinds).filter((handle) => kinds[handle] === "tee").sort(),
      [...tees].sort()
    );
    assert.ok(tees.length >= 30, `found ${tees.length} set tees`);
  });

  it("always ships free: even the cheapest set is past the free-shipping mark", () => {
    const priceOf = (handle: string) =>
      Math.min(...product(handle).variants.edges.filter((e) => e.node.availableForSale).map((e) => cents(e.node)));
    const teePrices = Object.keys(kinds).filter((h) => kinds[h] === "tee").map(priceOf);
    const cheapestTee = Math.min(...teePrices);
    const cap = priceOf(CAP);
    assert.ok(2 * setUnitCents(cheapestTee) >= FREE_SHIPPING_THRESHOLD_CENTS);
    assert.ok(setUnitCents(cheapestTee) + setUnitCents(cap) >= FREE_SHIPPING_THRESHOLD_CENTS);
  });

  it("gives the product page a line only where it applies", () => {
    assert.match(productSetLineFor(product(TEE)) ?? "", /^Set: any two short-sleeve Bella \+ Canvas tees, the same or different, or this tee and the A-OK cap \(US only\): 10% off both, taken off in your cart\./);
    assert.match(productSetLineFor(product(CAP)) ?? "", /^Set: this cap with any short-sleeve Bella \+ Canvas tee, 10% off both\./);
    assert.equal(productSetLineFor(unlistedTee()), null);
    assert.equal(productSetLineFor(product(HOODIE)), null);
    // Two tees may go to Norway, which never ships free, so the tee's line names where a set does.
    assert.match(productSetLineFor(product(TEE)) ?? "", /A set ships free in the US and Canada\.$/);
  });

  it("leaves a product that is off sale out of sets, in the cart and at checkout alike", () => {
    const offSale = { ...product(TEE), availableForSale: false };
    assert.equal(setKindOf(offSale, all), null);
    assert.equal(productSetLineFor(offSale), null);
  });
});

/* ------------------------------------------------------------------ checkout */

describe("checkout prices sets itself", () => {
  const UNLISTED = getAllProducts().find((p) => p.availableForSale && !p.archived && !isFairMade(p))?.handle;
  const teeCents = cents(product(TEE).variants.edges[0].node);
  const capCents = cents(product(CAP).variants.edges[0].node);

  it("two of the same tee: 10% off each, and free shipping", () => {
    const cart = priced([item(TEE, { size: "M", quantity: 2 })]);
    assert.deepEqual(unitAmounts(cart), [[setUnitCents(teeCents), 2]]);
    assert.equal(cart.subtotalCents, 2 * setUnitCents(teeCents));
    assert.equal(cart.shippingCents, 0);
    assert.equal(cart.setItems, 2);
    assert.equal(cart.setSavingCents, 2 * (teeCents - setUnitCents(teeCents)));
  });

  it("a tee and the cap: both 10% off, to the US only", () => {
    const cart = priced([item(TEE, { size: "L" }), item(CAP, { color: "Black" })]);
    assert.deepEqual(unitAmounts(cart), [
      [setUnitCents(teeCents), 1],
      [setUnitCents(capCents), 1],
    ]);
    assert.equal(cart.subtotalCents, setUnitCents(teeCents) + setUnitCents(capCents));
    assert.equal(cart.shippingCents, 0);
    assert.deepEqual(cart.shippingCountries, ["US"], "the cap ships to the US only, set or not");
  });

  it("splits a line only partly in a set, keeping the same item on both parts", () => {
    const cart = priced([item(TEE, { size: "S", quantity: 3 })]);
    assert.deepEqual(unitAmounts(cart), [
      [setUnitCents(teeCents), 2],
      [teeCents, 1],
    ]);
    assert.deepEqual(metadataOf(cart.lineItems[0]), metadataOf(cart.lineItems[1]));
    assert.equal(metadataOf(cart.lineItems[0])?.size, "S");
    assert.equal(cart.lineItems[0].price_data?.product_data?.name, cart.lineItems[1].price_data?.product_data?.name);
    assert.equal(cart.subtotalCents, 2 * setUnitCents(teeCents) + teeCents);
  });

  it("leaves carts with no set exactly as before", () => {
    for (const items of [
      [item(TEE, { size: "M" })],
      [item(TEE, { size: "M" }), item(HOODIE, { size: "L" })],
      // A piece whose maker is on no list (today the Ape-ocalypse Drip hoodie), with a set tee.
      ...(UNLISTED ? [[item(UNLISTED, { size: "M" }), item(TEE, { size: "M" })]] : []),
      [item(CAP, { quantity: 2 })],
    ]) {
      const cart = priced(items);
      assert.equal(cart.setItems, 0);
      assert.equal(cart.setSavingCents, 0);
      assert.equal(cart.lineItems.length, items.length);
      for (const line of cart.lineItems) {
        const found = findCatalogVariant(String(metadataOf(line)?.variantId));
        assert.ok(found);
        assert.equal(line.price_data?.unit_amount, cents(found.variant as Variant), "the catalog's own price");
      }
    }
  });

  it("still refuses a size off sale in that colour", () => {
    const tee = product(TEE);
    const nodes = tee.variants.edges.map((e) => e.node);
    const sized = nodes.map((n) => ({ color: optionOf(n, "color"), size: optionOf(n, "size"), available: n.availableForSale }));
    const offSale = nodes
      .map((n) => optionOf(n, "color"))
      .filter((c): c is string => Boolean(c))
      .flatMap((color) =>
        getClothingSizes(tee)
          .filter((size) => !sizesInColor(getClothingSizes(tee), sized, color).includes(size))
          .map((size) => ({ color, size }))
      )[0];
    if (!offSale) return; // Nothing is off sale on this tee today.
    const color = offSale.color;
    const variant = nodes.find((n) => optionOf(n, "color") === color)!;
    const result = priceStoreCart([
      { variantId: variant.id, quantity: 1, size: offSale.size, color },
      item(OTHER_TEE, { size: "M" }),
    ]);
    assert.ok("error" in result);
    assert.match(result.error, /isn't available/);
  });

  it("keeps the monthly deal out of sets", () => {
    const size = MONTHLY_DEAL.sizes[0];
    const color = MONTHLY_DEAL.colors[0];
    const deal = priceMonthlyDealLines([{ variantId: monthlyDealVariantId(size, color), quantity: 1, size, color }]);
    assert.ok(!("error" in deal));
    const result = priceStoreCart([item(TEE, { size: "M" })], deal.dealLines);
    assert.ok(!("error" in result));
    assert.equal(result.setItems, 0);
    assert.equal(result.lineItems[0].price_data?.unit_amount, teeCents);
  });

  it("tells an agent's dry run what the set took off", () => {
    const quote = quoteStoreCheckout([item(TEE, { size: "M", quantity: 2 })], { country: "US" });
    assert.ok(!("error" in quote));
    assert.equal(quote.set_saving_cents, 2 * (teeCents - setUnitCents(teeCents)));
    assert.equal(quote.subtotal_cents, 2 * setUnitCents(teeCents));
    assert.match(quote.note, /2 items are priced as sets/);
    const plain = quoteStoreCheckout([item(TEE, { size: "M" })], { country: "US" });
    assert.ok(!("error" in plain));
    assert.equal(plain.set_saving_cents, undefined);
    assert.doesNotMatch(plain.note, /set/i);
  });

  it("notes set items on the Stripe record, with no coupon or promotion code", async () => {
    const sent: Stripe.Checkout.SessionCreateParams[] = [];
    const stripe = {
      checkout: {
        sessions: {
          create: async (params: Stripe.Checkout.SessionCreateParams) => {
            sent.push(params);
            return { id: "cs_test_sets", url: "https://checkout.stripe.com/c/pay/cs_test_sets" } as Stripe.Checkout.Session;
          },
        },
      },
    } as unknown as Stripe;
    await createStoreCheckoutSession(stripe, [item(TEE, { size: "M" }), item(CAP)], { baseUrl: "https://a-ok.ai" });
    assert.equal(sent[0].metadata?.set_items, "2");
    assert.equal(sent[0].discounts, undefined);
    assert.equal(sent[0].shipping_options?.[0].shipping_rate_data?.fixed_amount?.amount, 0);

    sent.length = 0;
    await createStoreCheckoutSession(stripe, [item(TEE, { size: "M" })], { baseUrl: "https://a-ok.ai" });
    assert.equal(sent[0].metadata?.set_items, undefined);
  });
});

/* ------------------------------------------------------------------ with express */

describe("sets with express shipping", () => {
  const twoTees = () => [item(TEE, { size: "M" }), item(OTHER_TEE, { size: "L" })];

  it("charges express on the garments, whatever the set takes off, and keeps the set prices", async () => {
    const cart = priced(twoTees());
    assert.equal(cart.setItems, 2);
    assert.ok(cart.express, "two tees can go express");
    // Express counts pieces, not dollars: the same as two tees at full price.
    assert.equal(cart.expressCents, expressShippingCents([{ productType: "T-Shirts", quantity: 2 }]));
    // The cart works out the same express price from its lines' handles.
    assert.equal(cart.expressCents, expressCartCents([{ handle: TEE, quantity: 1 }, { handle: OTHER_TEE, quantity: 1 }]));

    const sent: Stripe.Checkout.SessionCreateParams[] = [];
    const stripe = {
      checkout: {
        sessions: {
          create: async (params: Stripe.Checkout.SessionCreateParams) => {
            sent.push(params);
            return { id: "cs_test_set_express", url: "https://checkout.stripe.com/c/pay/x" } as Stripe.Checkout.Session;
          },
          list: async () => ({ data: [] }),
        },
      },
    } as unknown as Stripe;
    const result = await createStoreCheckoutSession(stripe, twoTees(), { baseUrl: "https://a-ok.ai", express: true });
    assert.ok(!("error" in result), "error" in result ? result.error : "");
    const params = sent[0];
    assert.deepEqual(
      params.line_items?.map((line) => line.price_data?.unit_amount),
      cart.lineItems.map((line) => line.price_data?.unit_amount)
    );
    assert.equal(params.metadata?.set_items, "2");
    assert.equal(params.shipping_options?.length, 1);
    const rate = params.shipping_options?.[0].shipping_rate_data;
    assert.equal(rate?.fixed_amount?.amount, cart.expressCents);
    assert.equal(rate?.metadata?.[SHIPPING_SPEED_KEY], EXPRESS_SPEED);
    assert.deepEqual(params.shipping_address_collection?.allowed_countries, ["US"]);
    assert.equal(params.phone_number_collection?.enabled, true);
  });

  it("tells the shopper express is charged even where the set subtotal ships free", () => {
    const cart = priced(twoTees());
    // Free standard shipping is judged on the subtotal after the set price, in the cart and at checkout alike.
    const free = cart.subtotalCents >= FREE_SHIPPING_THRESHOLD_CENTS;
    assert.equal(cart.shippingCents === 0, free);
    assert.equal(/charged even though standard shipping would be free/.test(expressCartShippingLine(cart.expressCents, cart.subtotalCents)), free);
  });

  it("offers no express for a tee and the cap, which Printful won't ship express", async () => {
    const cart = priced([item(TEE, { size: "M" }), item(CAP)]);
    assert.equal(cart.setItems, 2);
    assert.equal(cart.express, false);
    assert.equal(cart.expressCents, 0);
    const stripe = { checkout: { sessions: { create: async () => assert.fail("no session") } } } as unknown as Stripe;
    const result = await createStoreCheckoutSession(stripe, [item(TEE, { size: "M" }), item(CAP)], {
      baseUrl: "https://a-ok.ai",
      express: true,
    });
    assert.ok("error" in result && /Express isn't offered/.test(result.error));
  });
});

/* ------------------------------------------------------------------ fulfilment */

describe("a paid set reaches Printful as whole items", () => {
  const SETTINGS: PrintfulSettings = {
    token: "test-printful-token",
    redis: true,
    autoConfirm: false,
    sendTestOrders: false,
    printFilesToken: "test-github-token",
    siteUrl: "https://a-ok.ai",
  };

  /** What Stripe hands the webhook for each checkout line (listLineItems with the product expanded). */
  function stripeLines(lines: Stripe.Checkout.SessionCreateParams.LineItem[]): Stripe.LineItem[] {
    return lines.map((line, index) => {
      const data = line.price_data!;
      const quantity = line.quantity ?? 1;
      return {
        id: `li_${index}`,
        object: "item",
        description: data.product_data!.name,
        quantity,
        amount_total: data.unit_amount! * quantity,
        price: { product: { id: `prod_${index}`, deleted: undefined, metadata: data.product_data!.metadata } },
      } as unknown as Stripe.LineItem;
    });
  }

  const session = {
    id: "cs_live_sets",
    payment_intent: "pi_sets",
    metadata: { source: "a-ok-shop-catalog", set_items: "4" },
    created: 1_765_400_000,
    customer_details: { name: "Ada Buyer", email: "ada@example.com", phone: null },
    collected_information: {
      shipping_details: {
        name: "Ada Buyer",
        address: { line1: "1 Main St", line2: null, city: "Portland", state: "OR", postal_code: "97201", country: "US" },
      },
    },
    amount_subtotal: 0,
    amount_total: 0,
    total_details: { amount_shipping: 0, amount_tax: 0 },
    livemode: true,
  } as unknown as Stripe.Checkout.Session;

  it("with each item's own design, colour and size", () => {
    const cart = priced([
      item(TEE, { color: "Red", size: "M", quantity: 3 }),
      item(CAP, { color: "Ivory" }),
      item(OTHER_TEE, { size: "XL" }),
    ]);
    assert.equal(cart.setItems, 4, "the cap with a tee, then two tees; one tee left at full price");

    const order = toOrder(session, stripeLines(cart.lineItems));
    const plan = planPrintfulOrder(order, SETTINGS);
    assert.equal(plan.kind, "order", plan.kind === "by-hand" ? plan.reasons.join("; ") : "");
    if (plan.kind !== "order") return;

    const items = plan.request.items;
    assert.equal(items.length, cart.lineItems.length);
    assert.equal(items.reduce((sum, i) => sum + i.quantity, 0), 5, "every item the buyer paid for");
    items.forEach((sent, index) => {
      const metadata = metadataOf(cart.lineItems[index])!;
      assert.equal(sent.variant_id, Number(/^printful-(\d+)$/.exec(String(metadata.sku))?.[1]));
      assert.equal(sent.retail_price, (cart.lineItems[index].price_data!.unit_amount! / 100).toFixed(2));
      assert.ok(sent.product_template_id || sent.files?.length, "each item carries its design");
    });
    const cap = items.find((i) => i.options?.some((o) => o.id === "thread_colors"));
    assert.ok(cap, "the cap goes with its embroidery threads");
    assert.equal(order.items.filter((i) => i.size === "M").reduce((sum, i) => sum + i.quantity, 0), 3);
    assert.equal(order.items.find((i) => i.size === "XL")?.quantity, 1);
  });
});
