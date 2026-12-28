import { test } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { describeProduct } from "@/app/lib/agent-docs";
import { getAllProducts, getProductByHandle, type SimpleProduct } from "@/app/lib/catalog";
import { SLOWEST_BUSINESS_DAYS } from "@/app/lib/christmas-delivery";
import { quoteStoreCheckout, type CartItemInput } from "@/app/lib/store-checkout";
import {
  canadaSizesNote,
  cartShippingCountries,
  isUsOnly,
  NOT_THE_3001_TEE,
  SLOW_TEE_SIZES,
  usOnlyItem,
  usOnlyLineName,
  usOnlyNote,
} from "@/app/lib/us-only";
import { POST as mppPurchase } from "@/app/api/mpp/purchase/route";

/*
 * Four Bella + Canvas 3001 tees are too slow to Canada for now (SLOW_TEE_SIZES, app/lib/us-only.ts): Printful's
 * times, read 28 December 2026, are 10-12 business days there for Black, True Royal and Yellow in L and Navy in XL.
 * The first two tests tie the list to the catalog by Printful variant id, not by name, and hold whatever is on it.
 * The rest show these four as a buyer meets them: change or drop them with the list.
 */

/** Printful's variant for each color and size the list may name, as the shop names the color. */
const VARIANT: Readonly<Record<string, string>> = {
  "Black L": "printful-4018",
  "Blue L": "printful-4173",
  "Yellow L": "printful-4183",
  "Navy XL": "printful-4114",
};

const listed = Object.entries(SLOW_TEE_SIZES).flatMap(([size, colors]) => colors.map((color) => ({ color, size })));

type Variant = SimpleProduct["variants"]["edges"][number]["node"];
const optionOf = (variant: Variant, name: string) =>
  variant.selectedOptions?.find((option) => option.name.toLowerCase() === name)?.value;

/** Every variant in the catalog, on sale or not, that Printful makes. */
const made = getAllProducts().flatMap((product) =>
  product.variants.edges
    .map(({ node }) => ({ handle: product.handle, sku: node.sku ?? "", color: optionOf(node, "color"), size: optionOf(node, "size") }))
    .filter(({ sku }) => sku.startsWith("printful-"))
);

test("every product on a slow 3001 variant keeps it to the US, whatever the product and its name for the color", () => {
  for (const { color, size } of listed) {
    const sku = VARIANT[`${color} ${size}`];
    assert.ok(sku, `add the Printful variant of the 3001 in ${color}, ${size} to VARIANT`);
    const on = made.filter((variant) => variant.sku === sku);
    assert.ok(on.length > 0, `${sku} is in the catalog`);
    for (const variant of on) {
      assert.equal(isUsOnly(variant.handle, variant.color, variant.size), true, `${variant.handle} ${variant.color} ${variant.size}`);
    }
  }
});

test("the products left alone are exactly those that sell the same color and size on another blank", () => {
  const fourWords = (variant: (typeof made)[number]) => VARIANT[`${variant.color} ${variant.size}`];
  const elsewhere = made.filter((variant) => fourWords(variant) && fourWords(variant) !== variant.sku);
  assert.deepEqual(Array.from(new Set(elsewhere.map(({ handle }) => handle))).sort(), Array.from(NOT_THE_3001_TEE).sort());
  const tees = new Set(made.filter(({ sku }) => Object.values(VARIANT).includes(sku)).map(({ handle }) => handle));
  for (const handle of Array.from(NOT_THE_3001_TEE)) assert.ok(!tees.has(handle), `${handle} is on the 3001`);
});

const TEE = "a-ok-local-minimum-tee"; // on the 3001 in Red, Yellow, Blue, Green, Black, White and Navy
const HOODIE = "a-ok-escape-key-hoodie"; // on the Gildan 18500 in Black and Navy, among others

function line(handle: string, color: string, size: string, variantSize = size): CartItemInput {
  const variant = getProductByHandle(handle)
    ?.variants.edges.map(({ node }) => node)
    .find((node) => optionOf(node, "color") === color && optionOf(node, "size") === variantSize);
  assert.ok(variant, `${handle} has ${color} in ${variantSize}`);
  return { variantId: variant.id, quantity: 1, size, color };
}

function countries(...items: CartItemInput[]): string[] {
  const quote = quoteStoreCheckout(items, { country: "CA" });
  assert.ok(!("error" in quote), "error" in quote ? quote.error : "");
  return quote.shipping_countries;
}

const FOUR = [["Black", "L"], ["Blue", "L"], ["Yellow", "L"], ["Navy", "XL"]] as const;

test("only the four are closed: their other sizes, the size's other colors, and the hoodies still go to Canada", () => {
  assert.deepEqual(listed.map(({ color, size }) => [color, size]), FOUR.map((pair) => [...pair]));
  assert.equal(SLOWEST_BUSINESS_DAYS.CA, 10);
  for (const color of ["Red", "Yellow", "Blue", "Green", "Black", "White", "Navy"]) {
    for (const size of ["S", "M", "L", "XL", "2XL"]) {
      const slow = FOUR.some(([c, s]) => c === color && s === size);
      assert.deepEqual(countries(line(TEE, color, size)), slow ? ["US"] : ["US", "CA"], `${color} ${size}`);
    }
    assert.equal(isUsOnly(TEE, color), false, `${color} as a whole still reaches Canada`);
  }
  assert.deepEqual(countries(line(HOODIE, "Black", "L")), ["US", "CA"]);
  assert.deepEqual(countries(line(HOODIE, "Navy", "XL")), ["US", "CA"]);
});

test("any case, the size printed rather than the variant's, and an unknown color or product count as slow", () => {
  assert.equal(isUsOnly(TEE, "black", " l "), true);
  assert.equal(isUsOnly(TEE, undefined, "L"), true);
  assert.equal(isUsOnly(undefined, "Black", "L"), true);
  assert.deepEqual(countries(line(TEE, "Black", "L", "M")), ["US"]);
});

test("one of the four keeps a mixed cart to the US, and the note names that line alone", () => {
  assert.deepEqual(countries(line(TEE, "Black", "M"), line(HOODIE, "Black", "L")), ["US", "CA"]);
  const quote = quoteStoreCheckout([line(TEE, "Black", "M"), line(TEE, "Black", "L"), line(HOODIE, "Black", "L")], { country: "CA" });
  assert.ok(!("error" in quote));
  assert.deepEqual(quote.shipping_countries, ["US"]);
  assert.deepEqual(quote.us_only_items, ["A-OK Local Minimum Tee in Black, size L"]);
  assert.deepEqual(cartShippingCountries([{ handle: TEE, color: "Black", size: "L" }]), ["US"]);
  assert.equal(usOnlyLineName("Tee - L - Black", TEE, "Black", "L"), "Tee in Black, size L");
  assert.equal(
    usOnlyNote([usOnlyItem("Tee", TEE, "Black", "L")]),
    "We can't yet promise delivery to Canada within two weeks for Tee in Black, size L, so this order ships to US addresses only."
  );
});

const soldSizes = (handle: string) => ({ handle, sizesByColor: describeProduct(getProductByHandle(handle)!).sizesByColor });

test("the note beside the size menu names the size and color that don't go, not the product", () => {
  assert.equal(
    canadaSizesNote([soldSizes(TEE)]),
    "Size XS ships to Canada in Black only. Size L doesn't ship to Canada in Black, Blue or Yellow. Size XL doesn't ship to Canada in Navy."
  );
  assert.equal(canadaSizesNote([soldSizes(HOODIE)]), "");
  assert.equal(canadaSizesNote([{ handle: TEE, sizesByColor: { Black: ["M", "L"] } }]), "Size L ships to the US only.");
  // Beside a hoodie that goes in Black L, the shop's own pages say it is the tees that don't.
  assert.equal(
    canadaSizesNote([TEE, HOODIE].map(soldSizes)),
    "Size XS ships to Canada in Black only. Tees in size L don't ship to Canada in Black, Blue or Yellow. Tees in size XL don't ship to Canada in Navy."
  );
});

test("the machine-payments purchase refuses a Canadian address for Black L, and not for Black M", async () => {
  const saved = process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_SECRET_KEY;
  try {
    const buy = (size: string) =>
      mppPurchase(
        new NextRequest("https://a-ok.ai/api/mpp/purchase", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            items: [{ handle: TEE, ...line(TEE, "Black", size) }],
            shipping: {
              name: "Test Buyer",
              address: { line1: "1 Test St", city: "Toronto", state: "ON", postal_code: "M5V 1A1", country: "CA" },
            },
          }),
        })
      );
    const refused = await buy("L");
    assert.equal(refused.status, 400);
    assert.match((await refused.json()).error, /Local Minimum Tee in Black, size L, so this order ships to US addresses only/);
    // Black M gets past the shipping check, to the payment step, which needs Stripe.
    assert.notEqual((await buy("M")).status, 400);
  } finally {
    if (saved !== undefined) process.env.STRIPE_SECRET_KEY = saved;
  }
});
