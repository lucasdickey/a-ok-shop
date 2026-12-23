import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type Stripe from "stripe";
import { getProductByHandle } from "@/app/lib/catalog";
import { loadGiftCard } from "@/app/lib/gift-card";
import { answerOrderSummary } from "@/app/lib/order-summary";
import { SHIPPED_EMAIL_STEP, firstOpening, readOrderReceipt, receiptEmailStep, receiptMoney } from "@/app/lib/order-receipt";
import { fetchOrderDelivery } from "@/app/lib/order-ships-to";
import { PLACING_BUSINESS_DAYS } from "@/app/lib/placing";

/*
 * The thank-you page lists what was bought (app/lib/order-receipt.ts), so a buyer can look up the size
 * they picked. These checks follow an order from Stripe's record, through the lookup, to what the page
 * shows: the right color, size and amounts, nothing about the buyer, and no list rather than a wrong one.
 */

const REF = "cs_test_a1B2c3D4e5F6g7H8i9J0k1L2m3";
const PRIVATE = ["Maya Collins", "priya@example.com", "77 Garnet Ave", "Denver", "80205", "Happy birthday"];

/** A line as checkout writes it (app/lib/store-checkout.ts), for a product on sale. */
function line(handle: string, color: string, size: string, quantity: number, amountTotal: number) {
  const product = getProductByHandle(handle);
  const variant = product?.variants.edges.find((edge) => edge.node.selectedOptions?.some((option) => option.value === color))?.node;
  assert.ok(product && variant, `${handle} in ${color}`);
  return {
    description: `${product.title} - ${[color, size].filter(Boolean).join(" / ")}`,
    quantity,
    amount_total: amountTotal,
    price: { product: { id: "prod_x", metadata: { size, color, variantId: variant.id } } },
  };
}

const TEE = getProductByHandle("a-ok-sovereign-tee")?.title;
const CAP = getProductByHandle("a-ok-cap")?.title;

/** A Stripe client that holds one paid order. */
function stripeWith(lines: unknown[], session: Record<string, unknown>) {
  const paid = {
    id: REF,
    status: "complete",
    payment_status: "paid",
    currency: "usd",
    payment_intent: null,
    customer_details: { name: "Maya Collins", email: "priya@example.com" },
    collected_information: { shipping_details: { name: "Maya Collins", address: { line1: "77 Garnet Ave", city: "Denver", postal_code: "80205" } } },
    custom_fields: [{ key: "giftnote", type: "text", text: { value: "Happy birthday" } }],
    ...session,
  } as unknown as Stripe.Checkout.Session;
  return {
    checkout: {
      sessions: {
        retrieve: async () => paid,
        listLineItems: async () => ({ data: lines as Stripe.LineItem[], has_more: false }),
      },
    },
    paymentIntents: { retrieve: async () => assert.fail("a Checkout order has no agent payment") },
  };
}

/** The order, looked up as the thank-you page does. */
async function lookUp(lines: unknown[], session: Record<string, unknown>) {
  const stripe = stripeWith(lines, session);
  return fetchOrderDelivery(REF, async (_url, init) => {
    const answer = await answerOrderSummary(JSON.parse(String(init?.body)), new Headers(), { stripe, lookupAllowed: async () => true });
    return new Response(JSON.stringify(answer.body), { status: answer.status });
  });
}

test("each item shows its color, size, how many and price, then shipping and the total, and nobody's details", async () => {
  const found = await lookUp(
    [line("a-ok-sovereign-tee", "Red", "S", 1, 3000), line("a-ok-sovereign-tee", "Red", "M", 2, 6000), line("a-ok-cap", "Black", "", 1, 3200)],
    { amount_subtotal: 12200, amount_total: 13199, total_details: { amount_shipping: 999, amount_tax: 0, amount_discount: 0 } }
  );
  assert.deepEqual(found?.receipt, {
    lines: [
      { name: TEE, detail: "Red, size S", quantity: 1, amountTotal: 3000 },
      { name: TEE, detail: "Red, size M", quantity: 2, amountTotal: 6000 },
      { name: CAP, detail: "Black", quantity: 1, amountTotal: 3200 },
    ],
    shipping: 999,
    express: false,
    discount: 0,
    pairPrices: false,
    tax: 0,
    total: 13199,
  });
  const shown = JSON.stringify(found);
  for (const secret of PRIVATE) assert.ok(!shown.includes(secret), `the page would get ${secret}`);
});

test("a discount code's saving is named, and the lines and shipping still add up to the total", async () => {
  const found = await lookUp([line("a-ok-sovereign-tee", "Red", "M", 1, 2250)], {
    amount_subtotal: 3000,
    amount_total: 3249,
    total_details: { amount_shipping: 999, amount_tax: 0, amount_discount: 750 },
  });
  const receipt = found?.receipt;
  assert.ok(receipt);
  assert.equal(receipt.discount, 750);
  assert.equal(receipt.lines[0].amountTotal + receipt.shipping, receipt.total);
});

test("an express order is known as one, with the wait checkout counted", async () => {
  const express = await lookUp([line("a-ok-sovereign-tee", "Red", "M", 1, 3000)], {
    amount_subtotal: 3000,
    amount_total: 4299,
    total_details: { amount_shipping: 1299, amount_tax: 0, amount_discount: 0 },
    shipping_address_collection: { allowed_countries: ["US"] },
    shipping_cost: { shipping_rate: { display_name: "Express (US addresses only)", metadata: {} } },
  });
  assert.equal(express?.receipt?.express, true);
  assert.equal(express?.placingDays, PLACING_BUSINESS_DAYS);
});

test("tax, should it ever be switched on, is named and not counted twice", async () => {
  // Stripe's line total holds the line's tax.
  const found = await lookUp([line("a-ok-sovereign-tee", "Red", "M", 1, 3240)], {
    amount_subtotal: 3000,
    amount_total: 4239,
    total_details: { amount_shipping: 999, amount_tax: 240, amount_discount: 0 },
  });
  assert.equal(found?.receipt?.tax, 240);
  assert.equal((found?.receipt?.lines[0].amountTotal ?? 0) + 999, found?.receipt?.total);
});

test("an order a code made free lists its items, and its gift note opens like any other", async () => {
  const lines = [line("a-ok-sovereign-tee", "Red", "M", 1, 0)];
  const session = {
    payment_status: "no_payment_required",
    amount_subtotal: 3000,
    amount_total: 0,
    total_details: { amount_shipping: 0, amount_tax: 0, amount_discount: 3000 },
  };
  assert.equal((await lookUp(lines, session))?.receipt?.total, 0);
  assert.equal((await loadGiftCard(stripeWith(lines, session), REF))?.items.length, 1);
  assert.equal(await loadGiftCard(stripeWith(lines, { ...session, payment_status: "unpaid" }), REF), null);
});

test("an odd or incomplete answer gives no list, and the rest of the lookup still counts", async () => {
  const good = {
    lines: [{ name: "Tee", color: "Red", size: "M", quantity: 1, amountTotal: 3000 }],
    currency: "usd",
    amountShipping: 0,
    amountDiscount: 0,
    amountTax: 0,
    amountTotal: 3000,
  };
  assert.ok(readOrderReceipt(good));
  for (const [label, order] of Object.entries({
    nothing: undefined,
    "no lines": { ...good, lines: [] },
    "one bad line": { ...good, lines: [...good.lines, { name: "Tee", quantity: 1 }] },
    "no quantity": { ...good, lines: [{ ...good.lines[0], quantity: 0 }] },
    "another currency": { ...good, currency: "cad" },
    "no total": { ...good, amountTotal: undefined },
    "a total in text": { ...good, amountTotal: "3000" },
    "no shipping": { ...good, amountShipping: null },
  })) {
    assert.equal(readOrderReceipt(order), null, label);
  }
  const found = await fetchOrderDelivery(REF, async () => new Response(JSON.stringify({ order: { shipsTo: ["US"] } }), { status: 200 }));
  assert.equal(found?.receipt, null);
  assert.deepEqual(found?.shipsTo, ["US"]);
});

test("money reads as dollars and cents, and an order that cost nothing is promised no receipt", () => {
  assert.equal(receiptMoney(3000), "$30.00");
  assert.equal(receiptMoney(999), "$9.99");
  assert.match(receiptEmailStep(3999) ?? "", /^If you get a receipt from The APES ON KEYS Collective, that's us\./);
  assert.equal(receiptEmailStep(null), receiptEmailStep(3999), "an unknown total: most orders cost something");
  assert.equal(receiptEmailStep(0), null);
});

test("the cart is emptied once per order on a device, however the buyer goes back and forth", () => {
  const kept = new Map<string, string>();
  const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
  assert.deepEqual(["orderA", "orderA", "orderB", "orderA", "orderB"].map((id) => firstOpening(id, () => storage)), [true, false, true, false, false]);
  for (let i = 0; i < 30; i += 1) firstOpening(`order${i}`, () => storage);
  assert.equal(Array.from(kept.values())[0].split(" ").length, 20, "only the latest are kept");
});

test("both thank-you pages promise only the emails that are sent, and tick nothing that hasn't happened", () => {
  assert.match(SHIPPED_EMAIL_STEP, /When it ships, we email you/);
  for (const file of ["app/checkout/success/page.tsx", "app/monthly-deals/success/page.tsx"]) {
    const page = readFileSync(file, "utf8");
    assert.ok(page.includes("receiptEmailStep(") && page.includes("SHIPPED_EMAIL_STEP"), file);
    // The order email (app/lib/order-email.ts, tests/order-email.test.ts), which an order of downloads alone doesn't get.
    assert.ok(page.includes("ORDER_EMAIL_STEP"), file);
    assert.doesNotMatch(page, /email confirmation shortly/, file);
    assert.doesNotMatch(page, /✓ (You&apos;ll|\{)/, file);
  }
  const page = readFileSync("app/checkout/success/page.tsx", "utf8");
  assert.ok(page.indexOf("if (downloadsOnly) {") < page.indexOf("    ORDER_EMAIL_STEP,"));
  assert.match(page, /no order number needed/);
  assert.match(page, /can&apos;t change or cancel an order once it&apos;s paid/);
  // The list reaches the page (tests can't draw it), and an express order reads the express time.
  assert.ok(page.includes("setReceipt(found.receipt)"));
  assert.ok(page.includes("{receipt && <Receipt receipt={receipt} downloadsOnly={downloadsOnly} />}"));
  assert.match(page, /receipt\?\.express\s*\? \[expressDeliveryTime\(\)\]/);
});

test("both thank-you pages empty the saved cart and the one on the page, the first time an order is opened", () => {
  for (const file of ["app/checkout/success/page.tsx", "app/monthly-deals/success/page.tsx"]) {
    const page = readFileSync(file, "utf8");
    assert.match(page, /if \(firstOpening\([^{]*\{[^}]*forgetSavedCart\(\(\) => window\.localStorage\);\s*clearCart\(\)/, file);
  }
});
