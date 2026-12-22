import { test } from "node:test";
import assert from "node:assert/strict";
import { getAgentProducts, getAllProducts } from "@/app/lib/catalog";
import { EXPRESS_BUSINESS_DAYS, FASTEST_BUSINESS_DAYS, expressFor } from "@/app/lib/delivery-time";
import {
  EXPRESS_HEAVY_HANDLES,
  FREE_SHIPPING_THRESHOLD_CENTS,
  expressCartCents,
  expressShippingCents,
} from "@/app/lib/shipping";
import { expressCartShippingLine } from "@/app/lib/free-shipping";
import {
  CHRISTMAS_RULES,
  EXPRESS_FASTEST_DAYS,
  EXPRESS_SLOWEST_BUSINESS_DAYS,
  FASTEST_DAYS,
  christmasGiftCardLine,
  christmasLateFrom,
  christmasOrderBy,
  christmasOrderByLine,
} from "@/app/lib/christmas-delivery";

// With Express ticked, the cart says what express costs and goes by express for Christmas
// (app/components/cart/CartDrawer.tsx); unticked, it reads as before.

// Everything checkout sells, agent-only products included: archived ones are refused.
const onSale = new Map([...getAllProducts(), ...getAgentProducts()].map((product) => [product.handle, product]));
const expressProducts = Array.from(onSale.values()).filter((product) => expressFor([product.handle]));

test("the cart's list of express hoodies and sweatshirts is every product checkout prices as one", () => {
  const heavy = expressProducts.filter((product) => product.productType !== "T-Shirts").map((product) => product.handle);
  assert.deepEqual(Array.from(EXPRESS_HEAVY_HANDLES).sort(), heavy.sort());
  assert.ok(expressProducts.some((product) => product.productType === "T-Shirts"), "a tee can go express");
});

test("the cart's express figure is what checkout charges, for every product alone and every pair", () => {
  const piece = (product: (typeof expressProducts)[number], quantity: number) => ({
    handle: product.handle,
    productType: product.productType,
    quantity,
  });
  for (const a of expressProducts) {
    for (const quantity of [1, 2, 3]) {
      const lines = [piece(a, quantity)];
      assert.equal(expressCartCents(lines), expressShippingCents(lines), `${a.handle} x${quantity}`);
    }
    for (const b of expressProducts) {
      const lines = [piece(a, 1), piece(b, 2)];
      assert.equal(expressCartCents(lines), expressShippingCents(lines), `${a.handle} + 2 ${b.handle}`);
    }
  }
});

test("express prices from the rule: $12.99 a piece, $15.49 for a tee and a hoodie", () => {
  const tee = expressProducts.find((product) => product.productType === "T-Shirts")!;
  const hoodie = expressProducts.find((product) => EXPRESS_HEAVY_HANDLES.has(product.handle))!;
  assert.equal(expressCartCents([{ handle: tee.handle, quantity: 1 }]), 1299);
  assert.equal(expressCartCents([{ handle: hoodie.handle, quantity: 1 }]), 1299);
  assert.equal(
    expressCartCents([
      { handle: tee.handle, quantity: 1 },
      { handle: hoodie.handle, quantity: 1 },
    ]),
    1549
  );
  assert.equal(expressCartCents([]), 0);
});

test("with Express ticked the cart never says it ships free, and says express is charged over the mark", () => {
  const under = expressCartShippingLine(1299, FREE_SHIPPING_THRESHOLD_CENTS - 1);
  const over = expressCartShippingLine(1549, FREE_SHIPPING_THRESHOLD_CENTS);
  assert.equal(under, "Express shipping for this cart: $12.99.");
  assert.equal(over, "Express shipping for this cart: $15.49. It is charged even though standard shipping would be free.");
  for (const line of [under, over]) assert.doesNotMatch(line, /ships free|from free shipping/i);
});

test("the Christmas rule's fastest and slowest times are the ones the shop states", () => {
  assert.deepEqual(FASTEST_DAYS, FASTEST_BUSINESS_DAYS);
  assert.deepEqual(EXPRESS_FASTEST_DAYS, { US: EXPRESS_BUSINESS_DAYS.fastest });
  assert.equal(EXPRESS_SLOWEST_BUSINESS_DAYS.US, EXPRESS_BUSINESS_DAYS.slowest);
  assert.equal(EXPRESS_SLOWEST_BUSINESS_DAYS.CA, undefined);
  assert.equal(CHRISTMAS_RULES[2026].printfulExpressDeadline?.US, "2026-12-15");
});

test("express Christmas dates: the worst case, never past Printful's 15 December", () => {
  const rule = CHRISTMAS_RULES[2026];
  // Placed by hand within 2 business days, then up to 8: 10 December is the last day that lands by the 24th.
  assert.equal(christmasOrderBy("US", rule, 2, true), "2026-12-10");
  assert.equal(christmasLateFrom("US", rule, 2, true), "2026-12-11");
  // Once orders reach Printful as they are paid: up to 8 business days, so 14 December.
  assert.equal(christmasOrderBy("US", rule, 0, true), "2026-12-14");
  // A slow-enough wait is held by Printful's own deadline instead.
  assert.equal(
    christmasOrderBy("US", { ...rule, deliverBy: "2026-12-31" }, 0, true),
    "2026-12-15"
  );
  // No express to Canada, and no express date without Printful's.
  assert.equal(christmasOrderBy("CA", rule, 2, true), null);
  assert.equal(christmasOrderBy("US", { deliverBy: "2026-12-24", printfulDeadline: { US: "2026-12-09" } }, 2, true), null);
  // Standard is unchanged.
  assert.equal(christmasOrderBy("US", rule, 2), "2026-12-07");
});

// Noon Eastern on a day.
const at = (day: string) => new Date(`${day}T17:00:00Z`);

test("the cart's Christmas line with Express ticked says express, and unticked reads as before", () => {
  const tee = expressProducts.find((product) => product.productType === "T-Shirts")!;
  const lines = [{ handle: tee.handle, color: null }];
  assert.equal(
    christmasOrderByLine(lines, at("2026-12-09"), { placingDays: 2, express: true }),
    "With express, order by 10 December for delivery by Christmas in the US."
  );
  assert.equal(
    christmasOrderByLine(lines, at("2026-12-11"), { placingDays: 2, express: true }),
    "Even with express, ordered now this may not arrive by Christmas."
  );
  assert.ok(christmasGiftCardLine(lines, at("2026-12-11"), { placingDays: 2, express: true }));
  assert.equal(christmasOrderByLine(lines, at("2026-12-26"), { placingDays: 2, express: true }), null);
  // Orders reaching Printful as they are paid would give a later express date.
  assert.equal(
    christmasOrderByLine(lines, at("2026-12-11"), { placingDays: 0, express: true }),
    "With express, order by 14 December for delivery by Christmas in the US."
  );
  // Unticked, today's standard line.
  assert.equal(
    christmasOrderByLine(lines, at("2026-12-11"), { placingDays: 2 }),
    "Ordered now, this may not arrive by Christmas."
  );
});
