// A cart saved before a price changed shows the price checkout asks for (app/lib/cart-prices.ts), and checkout stops
// a cart that still shows another one. No catalog price is changed here: the saved lines carry the other price.
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import type { CartItem } from "@/app/components/cart/CartProvider";
import { getAllProducts, getProductByHandle } from "@/app/lib/catalog";
import { priceChangeLine, withLinesNow } from "@/app/lib/cart-prices";
import { linesNow, priceChange } from "@/app/lib/cart-prices-server";
import { checkoutProblem } from "@/app/lib/checkout-message";
import { MONTHLY_DEAL, MONTHLY_DEAL_HANDLE, monthlyDealVariantId } from "@/app/lib/monthly-deal";
import { priceStoreCart } from "@/app/lib/store-checkout";

const mockModule = (mock as unknown as { module: (specifier: string, options: { namedExports: Record<string, unknown> }) => void }).module.bind(mock);
/** What each checkout asked Stripe for. */
const asked: Array<{ line_items: Array<{ quantity: number; price_data: { unit_amount: number } }> }> = [];
mockModule("@/app/lib/stripe-client", {
  namedExports: {
    getStripeClient: () => ({
      checkout: {
        sessions: {
          create: async (params: (typeof asked)[number]) => {
            asked.push(params);
            return { id: "cs_test_1", status: "open", url: "https://checkout.stripe.com/c/pay/cs_test_1", expires_at: 1 };
          },
          list: async () => ({ data: [] }),
        },
      },
    }),
  },
});
const catalogCheckout = import("@/app/api/catalog/checkout/route");
const dealCheckout = import("@/app/api/monthly-deals/create-checkout-session/route");
const cartPrices = import("@/app/api/cart-prices/route");

const HANDLE = "a-ok-sharded-tee";
const product = getProductByHandle(HANDLE);
const variant = product?.variants.edges.map(({ node }) => node).find((node) => node.availableForSale);
assert.ok(product && variant, "the tee is on sale");
const option = (name: string) => variant.selectedOptions?.find((o) => o.name.toLowerCase() === name)?.value;
const TODAY = Number(variant.price.amount);
const teeAt = (price: number): CartItem => ({
  id: "tee", title: product.title, price, quantity: 2, image: "/tee.webp", variantId: variant.id, handle: HANDLE,
  size: option("size") ?? "M", color: option("color"),
});
const dealAt = (price: number): CartItem => ({
  id: "deal", title: MONTHLY_DEAL.title, price, quantity: 1, image: MONTHLY_DEAL.images[0],
  variantId: monthlyDealVariantId("M", "Navy"), handle: MONTHLY_DEAL_HANDLE, size: "M", color: "Navy",
});
const post = (path: string, body: unknown) =>
  new NextRequest(`https://a-ok.ai${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("a saved line takes today's price, up or down, and says what it was; an unchanged cart is left exactly as it was", () => {
  for (const [line, today] of [[teeAt(TODAY - 5), TODAY], [teeAt(TODAY + 5), TODAY], [dealAt(MONTHLY_DEAL.price - 5), MONTHLY_DEAL.price], [dealAt(MONTHLY_DEAL.price + 5), MONTHLY_DEAL.price]] as const) {
    const cart = [line];
    const [now] = withLinesNow(cart, cart, linesNow(cart));
    assert.deepEqual(now, { ...line, price: today, addedPrice: line.price });
    assert.equal(priceChangeLine(now), `Price was $${line.price.toFixed(2)} when you added it.`);
    // Asked again, nothing more changes; back at its first price, the line says nothing.
    assert.equal(withLinesNow([now], [now], linesNow([now]))[0], now);
    assert.deepEqual(withLinesNow([now], [now], [{ price: line.price, handle: line.handle! }]), [line]);
  }
  const cart = [teeAt(TODAY), dealAt(MONTHLY_DEAL.price)];
  assert.equal(withLinesNow(cart, cart, linesNow(cart)), cart);
  assert.equal(priceChangeLine(cart[0]), null);
});

test("a second change still names the price the shopper added it at", () => {
  const cart = [{ ...teeAt(TODAY - 1), addedPrice: TODAY - 5 }];
  assert.equal(withLinesNow(cart, cart, linesNow(cart))[0].addedPrice, TODAY - 5);
});

test("a line without a product name gets it, one saved with no price gets one, and one added since is left alone", () => {
  const { handle: _handle, ...nameless } = teeAt(TODAY);
  assert.deepEqual(withLinesNow([nameless], [nameless], linesNow([nameless])), [teeAt(TODAY)]);
  const priceless = { ...teeAt(TODAY), price: null as unknown as number };
  assert.equal(withLinesNow([priceless], [priceless], linesNow([priceless]))[0].price, TODAY);
  const later = { ...teeAt(1), id: "later" };
  assert.equal(withLinesNow([later], [teeAt(1)], linesNow([teeAt(1)]))[0], later);
});

test("a line checkout wouldn't sell keeps its price and stops no other line", async () => {
  const cart: CartItem[] = [
    { ...teeAt(12), id: "gone", variantId: "gid://a-ok/ProductVariant/1" },
    { ...teeAt(12), id: "size", size: "3XL" },
    { ...dealAt(12), id: "deal-size", size: "XS" },
    { ...teeAt(12), id: "many", quantity: 99 },
    teeAt(12),
  ];
  const response = await (await cartPrices).POST(post("/api/cart-prices", { items: cart }));
  assert.equal(response.headers.get("cache-control"), "no-store");
  const { lines } = await response.json();
  assert.deepEqual(lines, [null, null, null, { price: TODAY, handle: HANDLE }, { price: TODAY, handle: HANDLE }]);
  assert.deepEqual(withLinesNow(cart, cart, lines).map((line) => line.price), [12, 12, 12, TODAY, TODAY]);
  for (const bad of [null, {}, { items: "no" }, { items: [null, 7, {}] }]) {
    const answer = await (await (await cartPrices).POST(post("/api/cart-prices", bad))).json();
    assert.ok(answer.lines.every((line: unknown) => line === null), JSON.stringify(bad));
  }
});

test("every product's price here is the one checkout charges", () => {
  for (const item of getAllProducts()) {
    for (const { node } of item.variants.edges) {
      const value = (name: string) => node.selectedOptions?.find((o) => o.name.toLowerCase() === name)?.value;
      const line = { variantId: node.id, size: value("size"), color: value("color"), quantity: 1 };
      const charged = priceStoreCart([line]);
      const [now] = linesNow([line]);
      assert.equal(now && now.price * 100, "error" in charged ? null : charged.subtotalCents, `${item.handle} ${node.title}`);
    }
  }
});

test("both of the cart's checkouts stop a cart that shows another price, before Stripe, with today's prices", async () => {
  const routes = [
    { POST: (await catalogCheckout).POST, path: "/api/catalog/checkout", lines: (by: number) => [teeAt(TODAY + by)], change: linesNow([teeAt(1)]) },
    { POST: (await dealCheckout).POST, path: "/api/monthly-deals/create-checkout-session", lines: (by: number) => [dealAt(MONTHLY_DEAL.price + by), teeAt(TODAY)], change: linesNow([dealAt(1), teeAt(1)]) },
  ];
  for (const { POST, path, lines, change } of routes) {
    for (const by of [-5, 5]) {
      asked.length = 0;
      const refused = await POST(post(path, { items: lines(by) }));
      assert.equal(refused.status, 409, path);
      const body = await refused.json();
      assert.deepEqual(body.lines, change);
      // The shopper reads the reason whole, with nothing added.
      assert.equal(checkoutProblem(new Error(body.error)), body.error);
      assert.equal(asked.length, 0);
      // With the cart put right, the same press goes through, at the price shown.
      const right = withLinesNow(lines(by), lines(by), body.lines);
      assert.equal((await POST(post(path, { items: right }))).status, 200);
      assert.equal(asked.length, 1);
    }
  }
});

test("checkout never charges the browser's price, and takes a cart that sends none", async () => {
  const { price: _price, ...line } = teeAt(1);
  asked.length = 0;
  const { POST } = await catalogCheckout;
  assert.equal((await POST(post("/api/catalog/checkout", { items: [{ ...line, quantity: 1 }] }))).status, 200);
  assert.equal(asked[0].line_items[0].price_data.unit_amount, Math.round(TODAY * 100));
  // A dry run opens nothing and gives today's prices itself.
  assert.equal((await POST(post("/api/catalog/checkout", { items: [teeAt(1)], dry_run: true }))).status, 200);
  assert.equal(priceChange([teeAt(TODAY)]), null);
  assert.equal(priceChange(undefined), null);
});

test("a tee saved under an off-sale size's variant sells in a size that is on sale", () => {
  // Yellow Mixture of Apes tees were saved under one variant for every size, now the off-sale XS.
  const saved = { variantId: "gid://a-ok/ProductVariant/46793035055323", quantity: 1, color: "Yellow" };
  const priced = priceStoreCart([{ ...saved, size: "L" }]);
  assert.ok(!("error" in priced), "L is on sale");
  const { metadata } = priced.lineItems[0].price_data!.product_data!;
  assert.equal(metadata!.size, "L");
  assert.notEqual(metadata!.variantId, saved.variantId);
  assert.ok("error" in priceStoreCart([{ ...saved, size: "XS" }]), "XS stays off sale");
});

test("the cart asks for today's prices and shows a change, and its photo note names only the photo it is about", () => {
  const read = (path: string) => readFileSync(new URL(`../app/components/${path}`, import.meta.url), "utf8");
  assert.match(read("cart/CartProvider.tsx"), /loadLinesNow\(asked\)\.then\(\(now\) => takeLinesNow\(asked, now\)/);
  assert.match(read("cart/CartDrawer.tsx"), /takeLinesNow\(cart, lines\)/);
  assert.match(read("cart/CartDrawer.tsx"), /\{priceChangeLine\(item\)\}/);
  assert.match(read("cart/CartDrawer.tsx"), /item\.image === MONTHLY_DEAL\.images\[0\]/);
  assert.match(read("WebMcpTools.tsx"), /takeLinesNow\(cart, data\.lines\)/);
});
