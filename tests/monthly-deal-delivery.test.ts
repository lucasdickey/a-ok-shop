import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { christmasExpressReachLine, christmasOrderByLine } from "@/app/lib/christmas-delivery";
import { checkoutDeliveryNote, expressFor, standardShortLine } from "@/app/lib/delivery-time";
import { formatCents, productShippingLine, toCents } from "@/app/lib/free-shipping";
import { MONTHLY_DEAL, MONTHLY_DEAL_HANDLE, monthlyDealVariantId } from "@/app/lib/monthly-deal";
import { priceMonthlyDealLines } from "@/app/lib/monthly-deal-checkout";
import { priceStoreCart } from "@/app/lib/store-checkout";

/*
 * The deal page once said only "Ships to the US only": no shipping cost, delivery time, Christmas line or
 * return rule before the shopper added the hoodie. It now shows a catalog product page's own lines, from the
 * same functions. These checks hold each line to what the deal's checkout does.
 */

const read = (path: string) => readFileSync(path, "utf8");
const DEAL_PAGE = "app/monthly-deals/page.tsx";
const PRODUCT_PAGE = "app/products/[handle]/ProductPageClient.tsx";

/** One deal hoodie, priced as the deal's own checkout prices it. */
function checkout(color: string) {
  const deal = priceMonthlyDealLines([{ variantId: monthlyDealVariantId("M", color), quantity: 1, size: "M", color }]);
  assert.ok(!("error" in deal));
  const priced = priceStoreCart(deal.catalogItems, deal.dealLines);
  assert.ok(!("error" in priced));
  return priced;
}

const dealLine = (day: string, color: string | null = null) =>
  christmasOrderByLine([{ handle: MONTHLY_DEAL_HANDLE, color }], new Date(`${day}T17:00:00Z`), { countries: ["US"] });

const MAY_NOT = "Ordered now, this may not arrive by Christmas.";
const AFTER = "Ordered now, this will arrive after Christmas.";

test("the deal page shows the product page's delivery and return lines, from the same functions, before Add to Cart", () => {
  const page = read(DEAL_PAGE);
  const product = read(PRODUCT_PAGE);
  const shared = [
    "<ShippingNotice",
    "productShippingLine(",
    "{standardShortLine(",
    "{expressShortLine()}",
    "<ChristmasOrderBy",
    'data-testid="returns-line"',
  ];
  const places = shared.map((piece) => {
    assert.ok(product.includes(piece), `the product page has ${piece}`);
    return page.indexOf(piece);
  });
  assert.ok(places.every((place) => place > 0), String(places));
  assert.deepEqual([...places].sort((a, b) => a - b), places, "in the product page's order");
  assert.ok(places[places.length - 1] < page.indexOf("onClick={handleAddToCart}"), "above the button");

  assert.match(page, /\{productShippingLine\(toCents\(MONTHLY_DEAL\.price\)\)\}/);
  assert.match(page, /\{standardShortLine\(countries\)\}/);
  assert.match(page, /const offersExpress = expressFor\(\[MONTHLY_DEAL_HANDLE\]\);/);
  assert.match(page, /\{offersExpress && <p[^>]*>\{expressShortLine\(\)\}<\/p>\}/);
  assert.match(page, /const DEAL_RETURNS = returnsLines\(\{ sized: true, chart: Boolean\(DEAL_SIZE_CHART\) \}\);/);
  assert.match(page, /\{DEAL_RETURNS\.rule\}<\/span> \{DEAL_RETURNS\.refund\}/);
});

test("the deal page types no delivery time, shipping price, Christmas line or return rule of its own", () => {
  assert.doesNotMatch(
    read(DEAL_PAGE).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ""),
    /business days|\$\d|ships free|free shipping|free on orders|by Christmas|after Christmas|returns or exchanges|refund it/i
  );
});

test("the shipping line is what the deal's checkout charges for one hoodie", () => {
  const line = productShippingLine(toCents(MONTHLY_DEAL.price));
  for (const color of MONTHLY_DEAL.colors) {
    const { shippingCents, subtotalCents } = checkout(color);
    assert.equal(subtotalCents, toCents(MONTHLY_DEAL.price), color);
    if (shippingCents === 0) assert.match(line, /^Ships free/, color);
    else assert.ok(line.startsWith(`Shipping ${formatCents(shippingCents)}`), `${color}: ${line}`);
  }
});

test("the delivery line gives the US alone, with the longest time the checkout's own note gives", () => {
  const line = standardShortLine(["US"]);
  assert.doesNotMatch(line, /Canada/);
  assert.ok(checkoutDeliveryNote(undefined, ["US"]).endsWith(line.slice(line.indexOf("allow"))), line);
  for (const color of MONTHLY_DEAL.colors) assert.deepEqual(checkout(color).shippingCountries, ["US"], color);
});

test("no express is named on the deal page, as its checkout offers none", () => {
  const offered = expressFor([MONTHLY_DEAL_HANDLE]);
  assert.equal(offered, false);
  for (const color of MONTHLY_DEAL.colors) assert.equal(checkout(color).express, offered, color);
  const reach = christmasExpressReachLine([{ handle: MONTHLY_DEAL_HANDLE }], new Date("2026-12-12T17:00:00Z"), {
    expressOffered: offered,
    countries: ["US"],
  });
  assert.equal(reach, null);
});

test("before Christmas the deal says when it may be late, then that it will be; from 26 December nothing", () => {
  assert.equal(dealLine("2026-12-01"), null, "no order-by date is given for the deal");
  assert.equal(dealLine("2026-12-08"), MAY_NOT);
  assert.equal(dealLine("2026-12-15"), MAY_NOT);
  // Printful's fastest to the US is 7 business days: from Wednesday 16 December that ends after the 24th.
  for (const day of ["2026-12-16", "2026-12-23", "2026-12-25"]) {
    for (const color of [null, ...MONTHLY_DEAL.colors]) assert.equal(dealLine(day, color), AFTER, `${day} ${color}`);
  }
  for (const day of ["2026-12-26", "2027-01-05"]) assert.equal(dealLine(day), null, day);
});

test("the deal says it on the same days as the regular hoodie it is printed as, in the cart too", () => {
  const regular = { handle: "same-vibes-but-more", color: "Black" };
  const deal = { handle: MONTHLY_DEAL_HANDLE, color: "Black" };
  for (let date = 8; date <= 31; date += 1) {
    const now = new Date(`2026-12-${String(date).padStart(2, "0")}T17:00:00Z`);
    const expected = christmasOrderByLine([regular], now, { countries: ["US"] });
    assert.equal(christmasOrderByLine([deal], now, { countries: ["US"] }), expected, now.toISOString());
    assert.equal(christmasOrderByLine([deal, regular], now), expected, `both, ${now.toISOString()}`);
  }
  // An item whose time nobody has on record still can't be that sure.
  const now = new Date("2026-12-23T17:00:00Z");
  assert.equal(christmasOrderByLine([deal, { color: "Black" }], now), MAY_NOT);
  assert.equal(christmasOrderByLine([deal, { handle: "a-ok-machine-payable-sticker" }], now), MAY_NOT);
});
