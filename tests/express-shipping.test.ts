import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type Stripe from "stripe";
import { getAllProducts, getProductByHandle } from "@/app/lib/catalog";
import {
  NO_EXPRESS_HANDLES,
  EXPRESS_BUSINESS_DAYS,
  checkoutDeliveryNote,
  expressCartLine,
  expressCostLine,
  expressDeliveryTime,
  expressFor,
  expressLongestBusinessDays,
  expressShortLine,
} from "@/app/lib/delivery-time";
import { NO_DELIVERY_TIME, PLACING_BUSINESS_DAYS, SLOWEST_BUSINESS_DAYS } from "@/app/lib/christmas-delivery";
import {
  EXPRESS_EXTRA_HEAVY_CENTS,
  EXPRESS_EXTRA_TEE_CENTS,
  EXPRESS_SHIPPING_CENTS,
  EXPRESS_SPEED,
  FLAT_SHIPPING_CENTS,
  PHONE_FIELD_KEY,
  SHIPPING_SPEED_KEY,
  expressCartCents,
  expressShippingCents,
  phoneFromSession,
} from "@/app/lib/shipping";
import { createStoreCheckoutSession, priceStoreCart, type CartItemInput } from "@/app/lib/store-checkout";
import { ownerAlertEmail, pickedExpress, toOrder } from "@/app/lib/paid-orders";
import {
  pickExpressRate,
  planPrintfulOrder,
  sendToPrintful,
  type FulfilmentOrder,
  type PrintfulSettings,
} from "@/app/lib/printful";

/*
 * Paid express shipping: chosen in the cart, priced from the cart's pieces, then a checkout for US
 * addresses only with Stripe's required phone field; marked on the paid order; sent to Printful with
 * its Express rate, or handed to the owner saying why; and named, with its price and time, on the
 * shipping page, the Terms, the product page and the cart.
 */

/* ------------------------------------------------------------------ helpers */

function fakeStripe() {
  const created: Stripe.Checkout.SessionCreateParams[] = [];
  const stripe = {
    checkout: {
      sessions: {
        create: async (params: Stripe.Checkout.SessionCreateParams) => {
          created.push(params);
          return { id: `cs_test_${created.length}`, url: "https://checkout.stripe.com/c/pay/x", status: "open" } as Stripe.Checkout.Session;
        },
        list: async () => ({ data: [] }),
      },
    },
  } as unknown as Stripe;
  return { stripe, created };
}

function line(handle: string, quantity = 1): CartItemInput {
  const product = getProductByHandle(handle)!;
  const sizeOf = (node: (typeof product.variants.edges)[number]["node"]) =>
    node.selectedOptions?.find((o) => o.name.toLowerCase() === "size")?.value;
  // In M, or the product's one size: XS reaches Canada only in some colours (app/lib/us-only.ts).
  const variant = product.variants.edges.find(({ node }) => node.availableForSale && (sizeOf(node) ?? "M") === "M")!.node;
  const option = (name: string) => variant.selectedOptions?.find((o) => o.name.toLowerCase() === name)?.value;
  return { variantId: variant.id, quantity, size: option("size") ?? "M", color: option("color") };
}

async function sessionFor(items: CartItemInput[], express = false): Promise<Stripe.Checkout.SessionCreateParams> {
  const { stripe, created } = fakeStripe();
  const result = await createStoreCheckoutSession(stripe, items, { baseUrl: "https://a-ok.ai", giftMessage: true, express });
  assert.ok(!("error" in result), JSON.stringify(result));
  return created[0];
}

async function refusal(items: CartItemInput[]): Promise<string> {
  const { stripe, created } = fakeStripe();
  const result = await createStoreCheckoutSession(stripe, items, { baseUrl: "https://a-ok.ai", giftMessage: true, express: true });
  assert.equal(created.length, 0, "no Stripe session");
  assert.ok("error" in result);
  return "error" in result ? result.error : "";
}

type RateData = Stripe.Checkout.SessionCreateParams.ShippingOption.ShippingRateData;
const rates = (params: Stripe.Checkout.SessionCreateParams): RateData[] =>
  (params.shipping_options ?? []).map((option) => option.shipping_rate_data!);
const submitNote = (params: Stripe.Checkout.SessionCreateParams) =>
  (params.custom_text?.submit as { message?: string } | undefined)?.message ?? "";
const addressNote = (params: Stripe.Checkout.SessionCreateParams) =>
  (params.custom_text?.shipping_address as { message?: string } | undefined)?.message ?? "";

const TEE = "a-ok-key-rotation-tee";
const CAP = "a-ok-cap";
/** On the Gildan 18500. */
const HOODIE = "a-ok-drift-hoodie";
/** On the Cotton Heritage M2480. */
const SWEATSHIRT = "a-ok-blueprint-sweatshirt";
/** On the Stanley/Stella Chaser, which Printful won't ship express. */
const CHASER_HOODIE = "a-ok-operator-turnaround-hoodie";
/* The Ape-ocalypse hoodie stood here as the store-checkout garment with no Printful time; it has one since
   its Printful link (Gildan 18500), and no other garment the store checkout sells lacks one. */
/** On the Gildan 18500 and the Bella + Canvas 3001 since #261, like HOODIE and TEE. */
const PROPHECY_HOODIE = "1984-ape";
const KEYSTROKES_TEE = "a-ok-the-typewriter";

/** What express costs this cart at checkout. */
function expressCentsFor(items: CartItemInput[]): number {
  const priced = priceStoreCart(items);
  assert.ok(!("error" in priced), JSON.stringify(priced));
  return "error" in priced ? 0 : priced.expressCents;
}

/** Printful's $0.40 per-order holiday surcharge, until 17 January 2027. */
const SURCHARGE = 40;

/* ------------------------------------------------------------------ the price and times */

describe("express price and times", () => {
  it("is $12.99 for the first piece, $2.50 for each more tee and $6.99 for each more hoodie or sweatshirt", () => {
    assert.equal(EXPRESS_SHIPPING_CENTS, 1299);
    assert.equal(EXPRESS_EXTRA_TEE_CENTS, 250);
    assert.equal(EXPRESS_EXTRA_HEAVY_CENTS, 699);
    assert.ok(EXPRESS_SHIPPING_CENTS > FLAT_SHIPPING_CENTS);
    const tee = (quantity: number) => ({ productType: "T-Shirts", quantity });
    const hoodie = (quantity: number) => ({ productType: "Hoodies", quantity });
    assert.equal(expressShippingCents([]), 0);
    assert.equal(expressShippingCents([tee(0)]), 0);
    assert.equal(expressShippingCents([tee(1)]), 1299);
    assert.equal(expressShippingCents([hoodie(1)]), 1299);
    assert.equal(expressShippingCents([tee(3)]), 1299 + 2 * 250);
    assert.equal(expressShippingCents([hoodie(3)]), 1299 + 2 * 699);
    // A hoodie counts as the first piece, whatever the order of the lines.
    assert.equal(expressShippingCents([tee(1), hoodie(1)]), 1299 + 250);
    assert.equal(expressShippingCents([hoodie(1), tee(1)]), 1299 + 250);
    assert.equal(expressShippingCents([tee(2), hoodie(2)]), 1299 + 699 + 2 * 250);
    // A garment of any other type is priced as a hoodie or sweatshirt, the dearer kind.
    assert.equal(expressShippingCents([{ productType: "Sweatshirts", quantity: 2 }]), 1299 + 699);
    assert.equal(expressShippingCents([{ quantity: 2 }]), 1299 + 699);
  });

  it("covers each of Printful's express quotes, with its holiday surcharge, on the shop's own carts", () => {
    // Printful's quotes for this account, 11 December 2026, to New York, plus $0.40 per order.
    const quotes: Array<[string, CartItemInput[], number]> = [
      ["one tee", [line(TEE)], 999],
      ["one hoodie", [line(HOODIE)], 1249],
      ["one M2480 sweatshirt", [line(SWEATSHIRT)], 1249],
      ["two tees", [line(TEE, 2)], 1219],
      ["a tee and a hoodie", [line(TEE), line(HOODIE)], 1469],
      ["a hoodie and a tee", [line(HOODIE), line(TEE)], 1469],
      ["two hoodies", [line(HOODIE, 2)], 1899],
      ["two M2480 sweatshirts", [line(SWEATSHIRT, 2)], 1899],
      ["a hoodie and a sweatshirt", [line(HOODIE), line(SWEATSHIRT)], 1899],
    ];
    for (const [name, items, printfulCents] of quotes) {
      assert.ok(expressCentsFor(items) >= printfulCents + SURCHARGE, `${name}: ${expressCentsFor(items)}`);
    }
    // The Gildan 18000 crewneck quoted as the hoodie; the shop prices any sweatshirt the same.
    assert.ok(expressShippingCents([{ productType: "Sweatshirts", quantity: 1 }]) >= 1249 + SURCHARGE);
  });

  it("keeps a margin on bigger, unquoted carts: each more piece adds more than Printful's step", () => {
    // From the quotes, a second tee adds $2.20 to Printful's express and a second hoodie or sweatshirt
    // $6.50. Carried on, up to the 20 a line can hold, the shop's price stays above Printful's.
    assert.ok(EXPRESS_EXTRA_TEE_CENTS > 220);
    assert.ok(EXPRESS_EXTRA_HEAVY_CENTS > 650);
    for (let tees = 0; tees <= 20; tees++) {
      for (let heavy = 0; heavy <= 20; heavy++) {
        if (tees + heavy === 0) continue;
        const printful =
          (heavy > 0 ? 1249 + (heavy - 1) * 650 + tees * 220 : 999 + (tees - 1) * 220) + SURCHARGE;
        const ours = expressShippingCents([
          { productType: "T-Shirts", quantity: tees },
          { productType: "Hoodies", quantity: heavy },
        ]);
        assert.ok(ours >= printful, `${tees} tees, ${heavy} hoodies: ${ours} against ${printful}`);
      }
    }
  });

  it("states Printful's express door to door, 3-8 business days", () => {
    assert.deepEqual(EXPRESS_BUSINESS_DAYS, { fastest: 3, slowest: 8 });
  });

  it("counts the wait to place the order in the longest time", () => {
    assert.equal(expressLongestBusinessDays(), PLACING_BUSINESS_DAYS + 8);
    assert.equal(expressLongestBusinessDays(0), 8);
  });

  it("keeps every express order inside two weeks, even placed by hand", () => {
    // Ten business days span at most 14 calendar days; the owner's limit is two weeks.
    assert.ok(expressLongestBusinessDays() <= 10);
  });

  it("leaves out every embroidered product, and only the named blanks Printful quoted no express for", () => {
    const catalog = JSON.parse(readFileSync("product-catalog.json", "utf8")) as {
      products: { edges: Array<{ node: { handle: string; printful?: { placement?: string } } }> };
    };
    const embroidered = catalog.products.edges
      .map(({ node }) => node)
      .filter((product) => product.printful?.placement === "embroidery_front")
      .map((product) => product.handle);
    // Printful quoted no express for the Stanley/Stella Chaser hoodie, alone or with a tee (11 December 2026).
    const noExpressBlanks = [CHASER_HOODIE];
    // Fuzzy Spectrum has no usable print file: the owner places it by hand, so no express time holds for it.
    const placedByHand = ["a-ok-fuzzy-spectrum-sweatshirt"];
    // Printful's express for the Bella + Canvas 3501 long sleeve isn't public and wasn't quoted: standard only, so no express charge runs short.
    const unquotedExpress = catalog.products.edges
      .map(({ node }) => node)
      .filter((product) => (product as { productType?: string }).productType === "Long Sleeve T-Shirts")
      .map((product) => product.handle);
    assert.equal(unquotedExpress.length, 3, "the three long sleeves");
    assert.deepEqual(
      Array.from(NO_EXPRESS_HANDLES).sort(),
      [...embroidered, ...noExpressBlanks, ...placedByHand, ...unquotedExpress].sort(),
    );
    for (const handle of placedByHand) {
      const record = catalog.products.edges.find(({ node }) => node.handle === handle)?.node;
      assert.ok(record, `${handle} is in the catalog`);
      assert.equal(record.printful ?? null, null, `${handle} has no print file`);
    }
    assert.ok(NO_EXPRESS_HANDLES.has(CAP));
    assert.ok(embroidered.includes(CAP));
    // The Chaser hoodie is off sale until its art is redrawn; its record stays, and so does its no-express rule.
    for (const handle of noExpressBlanks) assert.ok(getProductByHandle(handle, { includeArchived: true }), `${handle} is in the catalog`);
  });

  it("is offered only for products with a Printful delivery time on record, never with the cap or the Chaser hoodie", () => {
    assert.equal(expressFor([TEE]), true);
    assert.equal(expressFor([CAP]), false);
    assert.equal(expressFor([TEE, CAP]), false);
    assert.equal(expressFor([CHASER_HOODIE]), false);
    assert.equal(expressFor([TEE, CHASER_HOODIE]), false);
    assert.equal(expressFor([HOODIE, SWEATSHIRT]), true);
    assert.equal(expressFor([]), false);
    assert.equal(expressFor([TEE, null]), false);
    for (const handle of Array.from(NO_DELIVERY_TIME)) assert.equal(expressFor([TEE, handle]), false, handle);
  });
});

describe("express in words", () => {
  it("names the price rule, US addresses only, the cart, the phone, and that it is charged even on free-shipping orders", () => {
    const words = expressCostLine();
    assert.match(words, /US addresses only/);
    assert.ok(
      words.includes("$12.99 for the first piece, plus $2.50 for each more tee and $6.99 for each more hoodie or sweatshirt"),
      words
    );
    assert.match(words, /a hoodie or sweatshirt counts as the first piece/);
    assert.match(words, /charged even on orders that ship free with standard shipping/);
    assert.match(words, /in your cart before checkout/);
    assert.match(words, /phone number/);
    // The Operator Turnaround hoodie, the other piece never shipped express, is off sale, so it isn't named.
    assert.match(words, /orders with the embroidered cap, which our print partner doesn't ship express/);
    // The three long sleeves never go express either (NO_EXPRESS_HANDLES), so the sentence names them.
    assert.match(words, /or with a long-sleeve tee, which ships by standard shipping only\.$/);
    assert.doesNotMatch(words, /Operator Turnaround/);
  });

  it("gives the time with the wait to place", () => {
    assert.equal(
      expressDeliveryTime(),
      `With express, we place your order with our print partner within 1-2 business days; from then, delivery takes about 3-8 business days. In all, allow up to ${
        PLACING_BUSINESS_DAYS + 8
      } business days.`
    );
    assert.equal(expressDeliveryTime(0), "With express, delivery takes about 3-8 business days.");
  });

  it("gives a short line for a product page, and the price, time and phone under the cart's choice", () => {
    assert.equal(expressShortLine(), "Express to US addresses: from $12.99, chosen in your cart. Allow up to 10 business days in all.");
    assert.equal(
      expressCartLine(),
      "$12.99 for the first piece, plus $2.50 for each more tee and $6.99 for each more hoodie or sweatshirt. " +
        "Allow up to 10 business days in all. Checkout then takes US addresses only and asks for a phone number."
    );
  });

  it("says nothing of Christmas, and nothing pushy", () => {
    for (const words of [expressCostLine(), expressDeliveryTime(), expressShortLine(), expressCartLine()]) {
      assert.doesNotMatch(words, /christmas|holiday|hurry|now|guarantee|fast/i);
    }
  });

  it("gives the express time alone above Stripe's Pay button on an express checkout", () => {
    assert.equal(checkoutDeliveryNote(undefined, undefined, false), checkoutDeliveryNote());
    assert.doesNotMatch(checkoutDeliveryNote(), /Express|express/);
    assert.equal(checkoutDeliveryNote(undefined, ["US"], true), `Made to order. ${expressDeliveryTime()}`);
  });
});

/* ------------------------------------------------------------------ Stripe Checkout */

describe("express at checkout", () => {
  it("is chosen in the cart: a checkout for US addresses only, with the express rate alone", async () => {
    const params = await sessionFor([line(TEE)], true);
    assert.deepEqual(params.shipping_address_collection?.allowed_countries, ["US"]);
    assert.deepEqual(rates(params), [
      {
        type: "fixed_amount",
        display_name: "Express (US addresses only)",
        fixed_amount: { amount: EXPRESS_SHIPPING_CENTS, currency: "usd" },
        delivery_estimate: {
          minimum: { unit: "business_day", value: 3 },
          maximum: { unit: "business_day", value: PLACING_BUSINESS_DAYS + 8 },
        },
        metadata: { [SHIPPING_SPEED_KEY]: EXPRESS_SPEED },
      },
    ]);
    assert.equal(submitNote(params), `Made to order. ${expressDeliveryTime()}`);
    assert.equal(addressNote(params), "Express ships to US addresses only. To send this order to Canada, go back to your cart and untick Express.");
  });

  it("is offered for the 2034 Prophecy hoodie and the Keystrokes tee, priced as a hoodie and a tee, as on their blanks", async () => {
    // Both were left out while their blank was unknown; #261 put them on the 18500 and the 3001.
    assert.equal(expressFor([PROPHECY_HOODIE]), true);
    assert.equal(expressFor([KEYSTROKES_TEE]), true);
    assert.equal(expressFor([PROPHECY_HOODIE, KEYSTROKES_TEE, HOODIE, TEE]), true);
    const cases: Array<[Array<[string, number]>, number]> = [
      [[[PROPHECY_HOODIE, 1]], 1299],
      [[[KEYSTROKES_TEE, 1]], 1299],
      [[[PROPHECY_HOODIE, 2]], 1299 + 699],
      [[[KEYSTROKES_TEE, 1], [PROPHECY_HOODIE, 1]], 1299 + 250],
      [[[KEYSTROKES_TEE, 2], [HOODIE, 1]], 1299 + 2 * 250],
    ];
    for (const [pieces, cents] of cases) {
      const params = await sessionFor(pieces.map(([handle, quantity]) => line(handle, quantity)), true);
      assert.deepEqual(params.shipping_address_collection?.allowed_countries, ["US"]);
      assert.equal(rates(params).length, 1);
      assert.equal(rates(params)[0].metadata?.[SHIPPING_SPEED_KEY], EXPRESS_SPEED);
      assert.equal(rates(params)[0].fixed_amount?.amount, cents, JSON.stringify(pieces));
      // The cart shows the same sum before checkout: it knows hoodies by handle (EXPRESS_HEAVY_HANDLES).
      assert.equal(expressCartCents(pieces.map(([handle, quantity]) => ({ handle, quantity }))), cents, JSON.stringify(pieces));
    }
  });

  it("asks for a phone number with Stripe's own field, which Stripe requires", async () => {
    const params = await sessionFor([line(TEE)], true);
    assert.deepEqual(params.phone_number_collection, { enabled: true });
    assert.deepEqual(params.custom_fields?.map((field) => field.key), ["giftnote"]);
  });

  it("prices express from the cart's pieces, also on an order that ships free with standard", async () => {
    const threeTees = await sessionFor([line(TEE, 3)], true);
    assert.equal(rates(threeTees)[0].fixed_amount?.amount, 1299 + 2 * 250);
    const teeAndHoodie = await sessionFor([line(TEE), line(HOODIE)], true);
    assert.equal(rates(teeAndHoodie)[0].fixed_amount?.amount, 1299 + 250);
    const twoHoodies = await sessionFor([line(HOODIE, 2)], true);
    assert.equal(rates(twoHoodies)[0].fixed_amount?.amount, 1299 + 699);
  });

  it("leaves out the Canada line on a cart that goes to the US only anyway", async () => {
    // The All Angles tee in Natural ships to the US only (app/lib/us-only.ts).
    const product = getProductByHandle("a-ok-all-angles-tee")!;
    const variant = product.variants.edges
      .map(({ node }) => node)
      .find((node) => node.availableForSale && node.selectedOptions?.some((o) => o.name.toLowerCase() === "color" && o.value === "Natural"))!;
    const natural: CartItemInput = { variantId: variant.id, quantity: 1, size: "M", color: "Natural" };
    const standard = await sessionFor([natural]);
    assert.deepEqual(standard.shipping_address_collection?.allowed_countries, ["US"]);
    const params = await sessionFor([natural], true);
    assert.equal(addressNote(params), "Express ships to US addresses only.");
  });

  it("is refused for a cart that can't go express, and no Stripe session is made", async () => {
    for (const items of [[line(CAP)], [line(TEE), line(CAP)]]) {
      assert.match(await refusal(items), /Express isn't offered for this order\. Untick Express in your cart/);
    }
  });

  it("refuses the Chaser hoodie, off sale until its art is redrawn, by name, express or not", async () => {
    const product = getProductByHandle(CHASER_HOODIE, { includeArchived: true })!;
    assert.ok(product.archived, `${CHASER_HOODIE} is archived`);
    const variant = product.variants.edges.find(({ node }) => node.availableForSale)!.node;
    const chaser: CartItemInput = { variantId: variant.id, quantity: 1, size: "M", color: "Khaki Green" };
    for (const express of [false, true]) {
      for (const items of [[chaser], [line(TEE), chaser]]) {
        const { stripe, created } = fakeStripe();
        const result = await createStoreCheckoutSession(stripe, items, { baseUrl: "https://a-ok.ai", giftMessage: true, express });
        assert.equal(created.length, 0, "no Stripe session");
        assert.deepEqual(result, { error: `${product.title} is no longer available. Remove it from your cart.` });
      }
    }
  });

  it("is never on a standard checkout: one standard rate, the US and Canada, and no phone box", async () => {
    for (const items of [[line(TEE)], [line(TEE, 3)], [line(CAP)], [line(TEE), line(CAP)]]) {
      const params = await sessionFor(items);
      assert.equal(rates(params).length, 1);
      assert.match(rates(params)[0].display_name ?? "", /^(Standard|Free) shipping$/);
      assert.equal(rates(params)[0].metadata, undefined);
      assert.equal("phone_number_collection" in params, false, "standard buyers aren't asked for a phone number");
      assert.equal(params.custom_fields?.some((field) => field.key === PHONE_FIELD_KEY), false);
      assert.doesNotMatch(submitNote(params), /Express/);
    }
    const params = await sessionFor([line(TEE)]);
    assert.deepEqual(params.shipping_address_collection?.allowed_countries, ["US", "CA"]);
    assert.deepEqual(rates(params)[0], {
      type: "fixed_amount",
      display_name: "Standard shipping",
      fixed_amount: { amount: FLAT_SHIPPING_CENTS, currency: "usd" },
    });
  });

  it("is priced only where it can be offered", () => {
    const capCart = priceStoreCart([line(TEE), line(CAP)]);
    assert.ok(!("error" in capCart));
    if (!("error" in capCart)) {
      assert.equal(capCart.express, false);
      assert.equal(capCart.expressCents, 0);
    }
    assert.equal(expressCentsFor([line(TEE)]), EXPRESS_SHIPPING_CENTS);
  });

  it("isn't offered on an order priced for a European country", () => {
    const priced = priceStoreCart([line(TEE)], [], "NO");
    if ("error" in priced) return; // This tee may not be open to Norway; then there is no such order.
    assert.equal(priced.express, false);
    assert.equal(priced.expressCents, 0);
  });

  it("is passed on by the store's checkout route only when the cart sends express: true", () => {
    const route = readFileSync("app/api/catalog/checkout/route.ts", "utf8");
    assert.match(route, /express: body\?\.express === true,/);
  });
});

/* ------------------------------------------------------------------ the paid order */

const ADDRESS = { line1: "1 Main St", line2: null, city: "Portland", state: "OR", postal_code: "97201", country: "US" };

function phoneField(value: string | null): Stripe.Checkout.Session.CustomField {
  return {
    key: PHONE_FIELD_KEY,
    label: { type: "custom", custom: "Phone number, needed for Express" },
    optional: true,
    type: "numeric",
    numeric: { value, default_value: null, maximum_length: 11, minimum_length: 10 },
  } as Stripe.Checkout.Session.CustomField;
}

function paidSession({
  express = false,
  phone = null as string | null,
  stripePhone = null as string | null,
  country = "US",
  rateAsId = false,
  created = 1765180800,
} = {}): Stripe.Checkout.Session {
  const rate = express
    ? { id: "shr_1", object: "shipping_rate", display_name: "Express (US addresses only)", metadata: { [SHIPPING_SPEED_KEY]: EXPRESS_SPEED } }
    : { id: "shr_2", object: "shipping_rate", display_name: "Standard shipping", metadata: {} };
  return {
    id: "cs_live_a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0",
    object: "checkout.session",
    created,
    livemode: true,
    status: "complete",
    payment_status: "paid",
    payment_intent: "pi_3QabcDEFghiJKLmnoPQRstu1",
    metadata: { source: "a-ok-shop-catalog" },
    customer_details: { name: "Ada Buyer", email: "ada@example.com", phone: stripePhone },
    collected_information: { shipping_details: { name: "Ada Buyer", address: { ...ADDRESS, country } } },
    custom_fields: phone === null ? [] : [phoneField(phone)],
    shipping_cost: { amount_total: express ? EXPRESS_SHIPPING_CENTS : 999, shipping_rate: rateAsId ? rate.id : rate },
    amount_subtotal: 3000,
    amount_total: 3000 + (express ? EXPRESS_SHIPPING_CENTS : 999),
    total_details: { amount_shipping: express ? EXPRESS_SHIPPING_CENTS : 999, amount_tax: 0 },
  } as unknown as Stripe.Checkout.Session;
}

function teeLineItem(): Stripe.LineItem {
  const product = getProductByHandle(TEE)!;
  const variant = product.variants.edges.find(({ node }) => node.title === "Red / M")!.node;
  return {
    id: "li_1",
    object: "item",
    description: `${product.title} - Red / M`,
    quantity: 1,
    amount_total: 3000,
    price: { product: { id: "prod_1", deleted: undefined, metadata: { size: "M", color: "Red", variantId: variant.id, sku: variant.sku ?? "" } } },
  } as unknown as Stripe.LineItem;
}

describe("an express order as the webhook reads it", () => {
  it("is marked express by the rate's metadata, and standard otherwise", () => {
    assert.equal(toOrder(paidSession({ express: true }), [teeLineItem()]).express, true);
    assert.equal(toOrder(paidSession(), [teeLineItem()]).express, false);
    // Not expanded: nothing to read, so not taken for express.
    assert.equal(pickedExpress(paidSession({ express: true, rateAsId: true })), false);
  });

  it("reads the webhook's expanded shipping rate", () => {
    assert.match(
      readFileSync("app/api/stripe/webhook/route.ts", "utf8"),
      /expand: \["payment_intent\.latest_charge", "shipping_cost\.shipping_rate"\]/
    );
  });

  it("takes the phone number from Stripe's own field, which express checkouts require", () => {
    assert.equal(toOrder(paidSession({ express: true, stripePhone: "+15035550123" }), [teeLineItem()]).customerPhone, "+15035550123");
  });

  it("still takes it from the older optional field, for a checkout opened before the change, digits only", () => {
    assert.equal(toOrder(paidSession({ phone: "5035550123" }), [teeLineItem()]).customerPhone, "5035550123");
    assert.equal(toOrder(paidSession({ phone: "15035550123" }), [teeLineItem()]).customerPhone, "15035550123");
    for (const bad of ["123", "25035550123", "", null]) {
      assert.equal(phoneFromSession(paidSession({ phone: bad })), "", String(bad));
    }
  });
});

describe("the owner's email for an express order", () => {
  const retryUntil = new Date("2026-12-12T00:00:00Z");
  const off = { status: "off", reason: "PRINTFUL_API_TOKEN isn't set" } as const;

  it("says EXPRESS first, in the subject and above everything else", () => {
    const email = ownerAlertEmail(toOrder(paidSession({ express: true, phone: "5035550123" }), [teeLineItem()]), off, retryUntil);
    assert.match(email.subject, /^EXPRESS: New A-OK order/);
    const price = `$${(EXPRESS_SHIPPING_CENTS / 100).toFixed(2)}`;
    assert.equal(
      email.text.split("\n")[0],
      `EXPRESS SHIPPING: the buyer paid ${price} for Express. Ship it with Printful's Express method, not standard.`
    );
    assert.match(email.html, /^\s*<div[^>]*>\s*<p[^>]*>EXPRESS SHIPPING: /);
    assert.match(email.text, /Phone: 5035550123/);
  });

  it("flags an express order to an address outside the US", () => {
    const email = ownerAlertEmail(toOrder(paidSession({ express: true, phone: "5035550123", country: "CA" }), [teeLineItem()]), off, retryUntil);
    assert.equal(
      email.text.split("\n")[1],
      "NOT A US ADDRESS: this express order goes to CA, but express is priced for US addresses. Check Printful's express price there before placing it."
    );
    assert.match(email.html, /NOT A US ADDRESS/);
    const us = ownerAlertEmail(toOrder(paidSession({ express: true, phone: "5035550123" }), [teeLineItem()]), off, retryUntil);
    assert.doesNotMatch(us.text, /NOT A US ADDRESS/);
    const standard = ownerAlertEmail(toOrder(paidSession({ country: "CA" }), [teeLineItem()]), off, retryUntil);
    assert.doesNotMatch(standard.text, /NOT A US ADDRESS/);
  });

  it("says when the buyer gave no phone number", () => {
    const email = ownerAlertEmail(toOrder(paidSession({ express: true }), [teeLineItem()]), off, retryUntil);
    assert.match(email.text.split("\n")[1], /gave no phone number, which Printful's Express needs/);
  });

  it("says nothing of express on a standard order", () => {
    const email = ownerAlertEmail(toOrder(paidSession(), [teeLineItem()]), off, retryUntil);
    assert.doesNotMatch(email.subject, /EXPRESS/);
    assert.doesNotMatch(email.text, /EXPRESS|Express/);
  });

  it("gives the day the buyer was told it arrives by, and the day to place it for Printful's express to make it", () => {
    // Paid Monday 8 December 2025 (03:00 in New York): place by Wednesday, arrive within 10 business days.
    const email = ownerAlertEmail(toOrder(paidSession({ express: true, phone: "5035550123" }), [teeLineItem()]), off, retryUntil);
    const lines = email.text.split("\n");
    assert.equal(
      lines[1],
      "ARRIVE BY Monday, December 22: checkout told the buyer to allow up to 10 business days. Place it with Printful by Wednesday, December 10, as Printful's Express takes up to 8 business days from then."
    );
    assert.equal(
      lines[2],
      "IF PRINTFUL OFFERS NO EXPRESS for this order, standard takes up to 10 business days and would arrive after Monday, December 22. Pick Printful's fastest rate that still arrives by then. If none does, the buyer paid for a time Printful can't meet: decide what to tell them before placing it."
    );
    assert.match(email.html, /<p[^>]*>EXPRESS SHIPPING: [^<]*<br\/>ARRIVE BY Monday, December 22[^<]*<br\/>IF PRINTFUL OFFERS NO EXPRESS/);
  });

  it("counts from the day paid in the shop's time zone, skipping weekends and public holidays", () => {
    // Saturday 01:00 UTC is Friday 20:00 in New York: paid Friday 6 November 2026. Veterans Day is the 11th.
    const created = Date.UTC(2026, 10, 7, 1) / 1000;
    const email = ownerAlertEmail(toOrder(paidSession({ express: true, phone: "5035550123", created }), [teeLineItem()]), off, retryUntil);
    assert.match(email.text, /ARRIVE BY Monday, November 23: .* Place it with Printful by Tuesday, November 10,/);
  });

  it("states the same longest time as the express rate Stripe shows at checkout", async () => {
    const shown = rates(await sessionFor([line(TEE)], true))[0].delivery_estimate?.maximum?.value;
    const email = ownerAlertEmail(toOrder(paidSession({ express: true, phone: "5035550123" }), [teeLineItem()]), off, retryUntil);
    assert.equal(shown, expressLongestBusinessDays());
    assert.match(email.text, new RegExp(`allow up to ${shown} business days`));
    assert.match(email.text, new RegExp(`standard takes up to ${SLOWEST_BUSINESS_DAYS.US} business days`));
    assert.ok(SLOWEST_BUSINESS_DAYS.US + PLACING_BUSINESS_DAYS > (shown ?? 0), "standard would be late: the warning matters");
  });

  it("heads the hand-off when Printful offers no Express rate with the day it must arrive by", async () => {
    const printful = fakePrintful([{ id: "STANDARD", name: "Flat Rate (Estimated delivery: 4-8 business days)", rate: "4.75" }]);
    const order = toOrder(paidSession({ express: true, phone: "5035550123" }), [teeLineItem()]);
    const result = await sendToPrintful(order, { settings: SETTINGS, fetch: printful.fetch });
    assert.equal(result.status, "by-hand");
    const email = ownerAlertEmail(order, result, retryUntil);
    assert.match(email.subject, /^EXPRESS: New A-OK order: place it by hand/);
    assert.match(email.text, /Printful offered no Express rate for this order/);
    assert.match(email.text, /IF PRINTFUL OFFERS NO EXPRESS for this order, standard takes up to 10 business days and would arrive after Monday, December 22\./);
    assert.match(email.html, /IF PRINTFUL OFFERS NO EXPRESS/);
  });
});

/* ------------------------------------------------------------------ Printful */

const SETTINGS: PrintfulSettings = {
  token: "test-printful-token",
  redis: true,
  autoConfirm: false,
  sendTestOrders: false,
  printFilesToken: "test-github-token",
  siteUrl: "https://a-ok.ai",
};

function fulfilmentOrder(options: Parameters<typeof paidSession>[0] = {}): FulfilmentOrder {
  return toOrder(paidSession(options), [teeLineItem()]);
}

/** A fake Printful: no order yet, these shipping rates, and every order it is sent kept. */
function fakePrintful(offered: Array<{ id: string; name?: string; rate?: string }>) {
  const calls: Array<{ method: string; path: string; body?: Record<string, unknown> }> = [];
  const fetch = async (url: string, init: RequestInit) => {
    const path = url.replace("https://api.printful.com", "");
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method: String(init.method), path, body });
    if (init.method === "GET") return new Response(JSON.stringify({ code: 404, result: "Not Found" }), { status: 404 });
    if (path === "/shipping/rates") return new Response(JSON.stringify({ code: 200, result: offered }), { status: 200 });
    return new Response(JSON.stringify({ code: 200, result: { id: 777, external_id: body.external_id, status: "draft" } }), { status: 200 });
  };
  return { fetch, calls, orders: () => calls.filter((call) => call.path.startsWith("/orders?")) };
}

describe("an express order at Printful", () => {
  it("plans an express order for a US address with a phone number", () => {
    const plan = planPrintfulOrder(fulfilmentOrder({ express: true, phone: "5035550123" }), SETTINGS);
    assert.equal(plan.kind, "order");
    if (plan.kind !== "order") return;
    assert.equal(plan.express, true);
    assert.equal(plan.request.recipient.phone, "5035550123");
  });

  it("hands it to the owner for an address outside the US, saying why", () => {
    const plan = planPrintfulOrder(fulfilmentOrder({ express: true, phone: "5035550123", country: "CA" }), SETTINGS);
    assert.equal(plan.kind, "by-hand");
    if (plan.kind === "by-hand") assert.match(plan.reasons.join(" "), /paid for Express, which is priced for US addresses, but the address is in CA/);
  });

  it("hands it to the owner without a phone number, saying why", () => {
    const plan = planPrintfulOrder(fulfilmentOrder({ express: true }), SETTINGS);
    assert.equal(plan.kind, "by-hand");
    if (plan.kind === "by-hand") assert.match(plan.reasons.join(" "), /gave no phone number, which Printful's Express needs/);
  });

  it("sends the rate Printful offers as Express, and says so to the owner", async () => {
    const printful = fakePrintful([
      { id: "STANDARD", name: "Flat Rate", rate: "4.95" },
      { id: "EXPRESS", name: "Express", rate: "14.20" },
    ]);
    const result = await sendToPrintful(fulfilmentOrder({ express: true, phone: "5035550123" }), {
      settings: SETTINGS,
      fetch: printful.fetch,
    });
    assert.equal(result.status, "sent");
    const rateCall = printful.calls.find((call) => call.path === "/shipping/rates")!;
    assert.deepEqual(rateCall.body?.recipient, {
      address1: "1 Main St",
      city: "Portland",
      country_code: "US",
      state_code: "OR",
      zip: "97201",
      phone: "5035550123",
    });
    assert.equal(printful.orders().length, 1);
    assert.equal(printful.orders()[0].body?.shipping, "EXPRESS");
    if (result.status === "sent") assert.equal(result.shippingMethod, "Express ($14.20)");
    const email = ownerAlertEmail(
      toOrder(paidSession({ express: true, phone: "5035550123" }), [teeLineItem()]),
      result,
      new Date("2026-12-12T00:00:00Z")
    );
    assert.match(email.text, /It ships by Printful's Express \(\$14\.20\)\./);
  });

  it("finds Express by name when Printful gives it another id", () => {
    assert.deepEqual(pickExpressRate([{ id: "STANDARD", name: "Flat Rate" }, { id: "PRINTFUL_FAST", name: "Express Shipping" }]), {
      id: "PRINTFUL_FAST",
      name: "Express Shipping",
    });
    assert.equal(pickExpressRate([{ id: "STANDARD", name: "Flat Rate" }]), null);
    assert.equal(pickExpressRate([]), null);
  });

  it("makes no order, and tells the owner, when Printful offers no Express rate", async () => {
    const printful = fakePrintful([{ id: "STANDARD", name: "Flat Rate", rate: "4.95" }]);
    const result = await sendToPrintful(fulfilmentOrder({ express: true, phone: "5035550123" }), {
      settings: SETTINGS,
      fetch: printful.fetch,
    });
    assert.equal(result.status, "by-hand");
    if (result.status === "by-hand") assert.match(result.reasons[0], /Printful offered no Express rate for this order \(it offered: Flat Rate \(\$4\.95\)\)/);
    assert.equal(printful.orders().length, 0);
  });

  it("sends a standard order as before, without asking for rates", async () => {
    const printful = fakePrintful([]);
    const result = await sendToPrintful(fulfilmentOrder(), { settings: SETTINGS, fetch: printful.fetch });
    assert.equal(result.status, "sent");
    assert.equal(printful.calls.some((call) => call.path === "/shipping/rates"), false);
    assert.equal(printful.orders()[0].body?.shipping, "STANDARD");
    if (result.status === "sent") assert.equal(result.shippingMethod, undefined);
  });
});

/* ------------------------------------------------------------------ the pages */

describe("express on the shop's pages", () => {
  const read = (file: string) => readFileSync(file, "utf8");

  it("the shipping page gives its price and time, from the code checkout charges by", () => {
    const page = read("app/shipping/page.tsx");
    assert.match(page, /<li>\{expressCostLine\(\)\}<\/li>/);
    // Always with the placing wait, as express checkout keeps it: Printful may offer no Express rate
    // when the order is sent, and the owner then places it by hand (app/lib/placing-days.ts).
    assert.match(page, /\{expressDeliveryTime\(EXPRESS_PLACING_BUSINESS_DAYS\)\}/);
    assert.match(page, /standard shipping is a flat \{formatCents\(FLAT_SHIPPING_CENTS\)\} per order/);
  });

  it("the Terms name it in the shipping section", () => {
    const terms = read("app/terms/page.tsx");
    const section = terms.slice(terms.indexOf("5. Shipping and Delivery"), terms.indexOf("6. "));
    assert.match(section, /\{expressCostLine\(\)\} \{expressDeliveryTime\(\)\}/);
  });

  it("the product page shows the short line, and the cart the Express choice, only where the cart can go express", () => {
    const productPage = read("app/products/[handle]/ProductPageClient.tsx");
    assert.match(productPage, /expressFor\(\[product\.handle\]\) && \(/);
    assert.match(productPage, /\{expressShortLine\(\)\}/);
    const cart = read("app/components/cart/CartDrawer.tsx");
    assert.match(cart, /const cartExpress = expressFor\(cart\.map\(\(item\) => cartLineHandle\(item\)\)\);/);
    assert.match(cart, /const offerExpress = cartExpress && !destination && !isMonthlyDeals;/);
    assert.match(cart, /const express = offerExpress && expressPicked;/);
    assert.match(cart, /\{offerExpress && \(\s*<label/);
    assert.match(cart, /type="checkbox"/);
    assert.match(cart, /\{expressCartLine\(\)\}/);
    // The request asks for express only when the box is ticked on a cart that can go express.
    assert.match(cart, /\.\.\.\(express \? \{ express: true \} : \{\}\),/);
  });

  it("no page types an express price or time of its own", () => {
    for (const file of ["app/shipping/page.tsx", "app/terms/page.tsx", "app/products/[handle]/ProductPageClient.tsx", "app/components/cart/CartDrawer.tsx"]) {
      assert.doesNotMatch(read(file), /\$1\d\.99|3-8 business days/, file);
    }
  });

  it("every product on sale that has a delivery time can show it, bar the cap", () => {
    const onSale = getAllProducts().filter((product) => !product.archived);
    const shown = onSale.filter((product) => expressFor([product.handle]));
    assert.ok(shown.length > 0);
    for (const product of onSale) {
      assert.equal(
        expressFor([product.handle]),
        !NO_DELIVERY_TIME.has(product.handle) && !NO_EXPRESS_HANDLES.has(product.handle),
        product.handle
      );
    }
  });
});
