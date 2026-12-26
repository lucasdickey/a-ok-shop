import { test } from "node:test";
import assert from "node:assert/strict";
import type Stripe from "stripe";
import { getProductByHandle } from "@/app/lib/catalog";
import { CAP_OFFER_HANDLE } from "@/app/lib/cap-offer";
import { cartTotal, formatCents, standardShippingCents, toCents } from "@/app/lib/free-shipping";
import { FLAT_SHIPPING_CENTS, FREE_SHIPPING_THRESHOLD_CENTS, expressCartCents } from "@/app/lib/shipping";
import { createStoreCheckoutSession, quoteStoreCheckout, type CartItemInput } from "@/app/lib/store-checkout";
import { setSaving } from "@/app/lib/sets";
import { setKindsByHandle } from "@/app/lib/sets-server";

// The cart shows a shipping line and a total (app/components/cart/CartDrawer.tsx, and the agent tool's cart
// answer in app/components/WebMcpTools.tsx). These tests hold that total to what checkout charges for the
// same cart: the dry run's total, and the line prices plus the one shipping rate sent to Stripe.

type Line = { handle: string; variantId: string; size?: string; color?: string; price: number; quantity: number };

/** A cart line as the browser keeps it: the catalog's price in dollars. */
function line(handle: string, quantity = 1): Line {
  const product = getProductByHandle(handle);
  assert.ok(product, `${handle} is in the catalog`);
  const variant = product.variants.edges.map((edge) => edge.node).find((node) => node.availableForSale);
  assert.ok(variant, `${handle} has a variant for sale`);
  const option = (name: string) => variant.selectedOptions?.find((entry) => entry.name.toLowerCase() === name)?.value;
  return {
    handle,
    variantId: variant.id,
    size: option("size"),
    color: option("color"),
    price: parseFloat(variant.price.amount),
    quantity,
  };
}

const setKinds = setKindsByHandle();

/** The cart's total, worked out as the drawer does: CartProvider's subtotal (less what sets take off), then cartTotal. */
function cartSide(lines: Line[], express: boolean) {
  const listCents = lines.reduce((sum, item) => sum + Math.round(item.price * 100) * item.quantity, 0);
  const saving = setSaving(lines.map((item) => ({ kind: setKinds[item.handle], unitCents: Math.round(item.price * 100), quantity: item.quantity })));
  const subtotal = (listCents - saving.cents) / 100;
  return cartTotal(toCents(subtotal), express ? expressCartCents(lines) : undefined);
}

const items = (lines: Line[]): CartItemInput[] =>
  lines.map(({ variantId, quantity, size, color }) => ({ variantId, quantity, ...(size && { size }), ...(color && { color }) }));

/** Stands in for Stripe and keeps what checkout would have sent it. */
function fakeStripe() {
  const created: Stripe.Checkout.SessionCreateParams[] = [];
  const stripe = {
    checkout: {
      sessions: {
        create: async (params: Stripe.Checkout.SessionCreateParams) => {
          created.push(params);
          const now = Math.floor(Date.now() / 1000);
          return {
            id: `cs_test_${created.length}`,
            url: `https://checkout.stripe.com/c/pay/cs_test_${created.length}`,
            status: "open",
            created: now,
            expires_at: now + 24 * 60 * 60,
            metadata: params.metadata,
          } as unknown as Stripe.Checkout.Session;
        },
        list: async () => ({ data: [] }),
      },
    },
  } as unknown as Stripe;
  return { stripe, created };
}

/** What the Stripe session charges before any promotion code: its lines plus its one shipping rate. */
async function checkoutSide(lines: Line[], express: boolean) {
  const fake = fakeStripe();
  const result = await createStoreCheckoutSession(fake.stripe, items(lines), { baseUrl: "https://a-ok.ai", express });
  assert.ok(!("error" in result), "error" in result ? result.error : "");
  const params = fake.created[0];
  const linesCents = (params.line_items ?? []).reduce(
    (sum, item) => sum + (item.price_data?.unit_amount ?? 0) * (item.quantity ?? 0),
    0
  );
  assert.equal(params.shipping_options?.length, 1, "checkout offers one shipping rate");
  const shippingCents = params.shipping_options?.[0].shipping_rate_data?.fixed_amount?.amount ?? NaN;
  return { subtotalCents: linesCents, shippingCents, totalCents: linesCents + shippingCents };
}

const TEE = "a-ok-world-model-tee";
const HOODIE = "a-ok-escape-key-hoodie";

const standardCarts: Array<[string, Line[]]> = [
  ["one tee", [line(TEE)]],
  ["two tees", [line(TEE, 2)]],
  ["a tee and the cap", [line(TEE), line(CAP_OFFER_HANDLE)]],
];

for (const [name, lines] of standardCarts) {
  test(`the cart's total is what checkout charges: ${name}`, async () => {
    const cart = cartSide(lines, false);
    const quote = quoteStoreCheckout(items(lines), { country: "US" });
    assert.ok(!("error" in quote));
    assert.equal(cart.subtotalCents, quote.subtotal_cents);
    assert.equal(cart.shippingCents, quote.shipping_cents);
    assert.equal(cart.totalCents, quote.total_before_tax_cents);
    assert.deepEqual(cart, await checkoutSide(lines, false));
  });
}

const expressCarts: Array<[string, Line[]]> = [
  ["one tee", [line(TEE)]],
  ["two tees", [line(TEE, 2)]],
  ["a tee and a hoodie", [line(TEE), line(HOODIE)]],
];

for (const [name, lines] of expressCarts) {
  test(`with Express ticked, the cart's total is what checkout charges: ${name}`, async () => {
    assert.deepEqual(cartSide(lines, true), await checkoutSide(lines, true));
  });
}

test("the four carts' totals, in dollars", () => {
  // One tee is under the free-shipping mark and pays the flat rate; two tees, or a tee and the cap, ship free.
  assert.equal(formatCents(cartSide([line(TEE)], false).totalCents), "$39.99");
  assert.equal(formatCents(cartSide([line(TEE, 2)], false).totalCents), "$54.00");
  assert.equal(formatCents(cartSide([line(TEE), line(CAP_OFFER_HANDLE)], false).totalCents), "$55.80");
  // Express is charged even where standard shipping would be free.
  assert.equal(formatCents(cartSide([line(TEE)], true).totalCents), "$42.99");
  assert.equal(formatCents(cartSide([line(TEE, 2)], true).totalCents), "$69.49");
});

test("standard shipping: the flat rate under the mark, free from it", () => {
  assert.equal(standardShippingCents(FREE_SHIPPING_THRESHOLD_CENTS - 1), FLAT_SHIPPING_CENTS);
  assert.equal(standardShippingCents(FREE_SHIPPING_THRESHOLD_CENTS), 0);
});
