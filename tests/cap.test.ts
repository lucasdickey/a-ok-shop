import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findCatalogVariant, getProductByHandle } from "@/app/lib/catalog";
import { CAP_OFFER_HANDLE, CAP_OFFER_TAG, cartOfferTag, showsCapOffer } from "@/app/lib/cap-offer";
import { getCapOffer } from "@/app/lib/cap-offer-server";
import { buildCheckoutLabels } from "@/app/lib/checkout-labels";
import {
  PRINTFUL_THREAD_COLORS,
  planPrintfulOrder,
  printfulThreadColors,
  type FulfilmentOrder,
  type PrintfulSettings,
} from "@/app/lib/printful";
import { priceStoreCart, quoteStoreCheckout } from "@/app/lib/store-checkout";
import { isUsOnly } from "@/app/lib/us-only";
import { FREE_SHIPPING_THRESHOLD_CENTS } from "@/app/lib/shipping";
import { setUnitCents } from "@/app/lib/sets";
import { isClothing, showsOneSize } from "@/app/lib/sizes";

/*
 * The embroidered A-OK cap: Comfort Colors Coastal Washed Cap CCWC0 (Printful product 1686), "A-OK" in
 * thread 1839 Red on the front, $32, US only (9-11 business days to Canada). A paid order must reach
 * Printful as exactly the cap colour bought, with its embroidery file, front placement and thread, or
 * go to the owner by hand. And the cart's offer: one line, for US carts the cap takes to free shipping.
 */

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const FILE = "merch/2026-12-09-cap/a-ok-cap-front-embroidery.png";
// Printful catalog variants of product 1686, read from Printful's product page on 9 December 2026.
const VARIANTS: Record<string, number> = { Ivory: 53146, Black: 53139, Granite: 53144 };
const TEE = "a-ok-auto-compact-tee"; // a $30 tee that ships to Canada too
const PAGE = path.join(root, "app/products/[handle]/ProductPageClient.tsx");
// The product page's "Size / One size" line, shown by showsOneSize alone (app/lib/sizes.ts).
const ONE_SIZE_LINE = /\{showsOneSize\(product, variants\) && \(\s*<p[^>]*>Size \/ One size<\/p>\s*\)\}/;

const SETTINGS: PrintfulSettings = {
  token: "test-token",
  redis: true,
  autoConfirm: false,
  sendTestOrders: false,
  printFilesToken: "test-files-token",
  siteUrl: "https://a-ok.ai",
};

function variantOf(handle: string, color: string) {
  const product = getProductByHandle(handle);
  assert.ok(product, handle);
  const variant = product.variants.edges
    .map((edge) => edge.node)
    .find((node) => node.selectedOptions?.some((option) => option.name === "Color" && option.value === color));
  assert.ok(variant, `${handle} in ${color}`);
  return variant;
}

function capOrder(color: string, country = "US"): FulfilmentOrder {
  const variant = variantOf(CAP_OFFER_HANDLE, color);
  return {
    sessionId: "cs_live_cap",
    paymentIntentId: "pi_3CapTestPayment00000001",
    livemode: true,
    customerName: "Ada Buyer",
    customerEmail: "ada@example.com",
    customerPhone: "+15035550100",
    shippingName: "Ada Buyer",
    shippingAddress: { line1: "1 Main St", city: "Portland", state: "OR", postal_code: "97201", country },
    items: [
      { name: `A-OK Cap - ${color}`, quantity: 1, size: "", color, variantId: variant.id, sku: variant.sku ?? "", amountTotal: 3200 },
    ],
  };
}

describe("the A-OK cap in the catalog", () => {
  it("sells at $32 in Ivory, Black and Granite, each on its Printful variant, with no size", () => {
    const product = getProductByHandle(CAP_OFFER_HANDLE);
    assert.ok(product?.availableForSale);
    assert.equal(product.priceRange.minVariantPrice.amount, "32.0");
    assert.deepEqual(product.options?.map((option) => option.name), ["Color"]);
    for (const [color, printful] of Object.entries(VARIANTS)) {
      const variant = variantOf(CAP_OFFER_HANDLE, color);
      assert.equal(variant.sku, `printful-${printful}`, color);
      assert.equal(variant.price.amount, "32.0", color);
      assert.ok(variant.availableForSale, color);
    }
    assert.equal(product.variants.edges.length, 3);
  });

  it("embroiders the archive's cap file on the front of every colour, in Printful's 1839 Red", () => {
    for (const color of Object.keys(VARIANTS)) {
      const found = findCatalogVariant(variantOf(CAP_OFFER_HANDLE, color).id);
      assert.equal(found?.product.printful?.placement, "embroidery_front");
      assert.equal(found?.product.printful?.files[color], FILE, color);
      assert.deepEqual(found?.product.printful?.threadColors, ["#CC3333"]);
    }
  });

  it("shows a picture per colour, each marked as drawn, and the pictures exist", () => {
    const product = getProductByHandle(CAP_OFFER_HANDLE)!;
    const images = product.images.edges.map((edge) => edge.node);
    assert.deepEqual(images.map((image) => image.color), Object.keys(VARIANTS));
    for (const image of images) {
      assert.match(image.altText, /^Drawn mockup of the \w+ A-OK Cap, not a photo$/);
      assert.ok(existsSync(path.join(root, "public", image.url)), image.url);
    }
  });

  it("says One size on its page, where a garment's size picker would be", () => {
    const cap = getProductByHandle(CAP_OFFER_HANDLE)!;
    assert.equal(showsOneSize(cap, cap.variants.edges.map((edge) => edge.node)), true);
    // The page draws the line exactly when the rule says so, with no other condition beside it.
    assert.match(readFileSync(PAGE, "utf8"), ONE_SIZE_LINE);
  });

  it("leaves the One size line off the digital sticker, a download with no size, and off clothing", () => {
    const sticker = getProductByHandle("a-ok-machine-payable-sticker");
    assert.ok(sticker, "the digital sticker is in the catalog");
    // It isn't clothing and names no size, so only its "digital" tag keeps the line off.
    assert.equal(isClothing(sticker.productType, sticker.tags), false);
    for (const { node } of sticker.variants.edges) {
      assert.ok(!node.selectedOptions?.some((o) => o.name.toLowerCase() === "size"), node.id);
    }
    assert.equal(showsOneSize(sticker, sticker.variants.edges.map((edge) => edge.node)), false);
    const notDigital = { ...sticker, tags: sticker.tags.filter((tag) => tag.toLowerCase() !== "digital") };
    assert.equal(showsOneSize(notDigital, sticker.variants.edges.map((edge) => edge.node)), true);

    const tee = getProductByHandle(TEE)!;
    assert.equal(showsOneSize(tee, tee.variants.edges.map((edge) => edge.node)), false);
  });

  it("ships to the US only, in every colour", () => {
    for (const color of Object.keys(VARIANTS)) assert.ok(isUsOnly(CAP_OFFER_HANDLE, color), color);
    const cart = priceStoreCart([{ variantId: variantOf(TEE, "Black").id, quantity: 1, size: "M", color: "Black" }, { variantId: variantOf(CAP_OFFER_HANDLE, "Black").id, quantity: 1, color: "Black" }]);
    assert.ok(!("error" in cart));
    assert.deepEqual(cart.shippingCountries, ["US"]);
    assert.deepEqual(cart.usOnlyItems, [{ name: "A-OK Cap in Black", offer: false }]);
  });

  it("ships free with a $30 tee, as the tee alone does, and makes a set with it", () => {
    const tee = { variantId: variantOf(TEE, "Black").id, quantity: 1, size: "M", color: "Black" };
    const alone = quoteStoreCheckout([tee], { country: "US" });
    const withCap = quoteStoreCheckout([tee, { variantId: variantOf(CAP_OFFER_HANDLE, "Ivory").id, quantity: 1, color: "Ivory" }], { country: "US" });
    assert.ok(!("error" in alone) && !("error" in withCap));
    assert.equal(alone.shipping_cents, 0);
    // A tee and the cap are a set (app/lib/sets.ts): $30 and $32, each 10% off.
    assert.equal(withCap.subtotal_cents, setUnitCents(3000) + setUnitCents(3200));
    assert.equal(withCap.subtotal_cents, 5580);
    assert.equal(withCap.shipping_cents, 0);
    assert.equal(withCap.line_items[1].name, "A-OK Cap - Ivory");
  });
});

describe("sending a cap order to Printful", () => {
  it("names the cap variant, the front embroidery file, flat embroidery and its thread colour", () => {
    for (const [color, printful] of Object.entries(VARIANTS)) {
      const plan = planPrintfulOrder(capOrder(color), SETTINGS);
      assert.equal(plan.kind, "order", color);
      if (plan.kind !== "order") continue;
      const [item] = plan.request.items;
      assert.equal(item.variant_id, printful);
      assert.equal(item.quantity, 1);
      assert.equal(item.retail_price, "32.00");
      assert.equal(item.files?.length, 1);
      assert.equal(item.files![0].type, "embroidery_front");
      const file = item.files![0];
      assert.ok("url" in file, "expected a print file link, got a library file");
      assert.ok(file.url.includes(encodeURIComponent(FILE)), file.url);
      assert.deepEqual(item.options, [
        { id: "embroidery_type", value: "flat" },
        { id: "thread_colors", value: ["#CC3333"] },
      ]);
    }
  });

  it("keeps printed garments as they were: a front file and no options", () => {
    const tee = variantOf(TEE, "Black");
    const order = capOrder("Black");
    order.items = [{ name: "Tee", quantity: 1, size: "XS", color: "Black", variantId: tee.id, sku: tee.sku ?? "", amountTotal: 3000 }];
    const plan = planPrintfulOrder(order, SETTINGS);
    assert.equal(plan.kind, "order");
    if (plan.kind === "order") {
      assert.equal(plan.request.items[0].files?.[0].type, "front");
      assert.equal(plan.request.items[0].options, undefined);
    }
  });

  it("goes to the owner by hand when the order can't name a thread from Printful's list", () => {
    assert.deepEqual(printfulThreadColors(["#cc3333"]), ["#CC3333"]);
    assert.equal(printfulThreadColors([]), null);
    assert.equal(printfulThreadColors(undefined), null);
    assert.equal(printfulThreadColors(["#CC3334"]), null);
    assert.equal(printfulThreadColors(PRINTFUL_THREAD_COLORS.slice(0, 7)), null, "at most six threads");
    assert.ok(PRINTFUL_THREAD_COLORS.includes("#CC3333"));

    const found = findCatalogVariant(variantOf(CAP_OFFER_HANDLE, "Ivory").id)!;
    const design = found.product.printful!;
    const saved = design.threadColors;
    try {
      design.threadColors = undefined;
      const plan = planPrintfulOrder(capOrder("Ivory"), SETTINGS);
      assert.equal(plan.kind, "by-hand");
      if (plan.kind === "by-hand") assert.match(plan.reasons[0], /no thread colours from Printful's standard list/);
    } finally {
      design.threadColors = saved;
    }
  });

  it("goes by hand, not as some other cap, when the order's colour doesn't match the variant", () => {
    const order = capOrder("Ivory");
    order.items[0].color = "Black";
    const plan = planPrintfulOrder(order, SETTINGS);
    assert.equal(plan.kind, "by-hand");
  });
});

describe("the cart's cap offer", () => {
  // The rule, on a cart under the free-shipping line. No garment on sale costs less than the $30
  // line, so a real cart with a tee in it is already past it and sees no offer (the last test here).
  const tee = [{ handle: TEE }];
  const under = FREE_SHIPPING_THRESHOLD_CENTS - 500;
  const base = { country: "US", subtotalCents: under, lines: tee, capPriceCents: 3200 };

  it("shows for a US cart under the free-shipping line that the cap takes past it", () => {
    assert.equal(showsCapOffer(base), true);
    assert.equal(showsCapOffer({ ...base, country: "us" }), true);
    assert.equal(showsCapOffer({ ...base, subtotalCents: FREE_SHIPPING_THRESHOLD_CENTS - 1 }), true);
    assert.equal(showsCapOffer({ ...base, capPriceCents: 500 }), true, "exactly reaches the line");
  });

  it("shows nothing to Canada, elsewhere, or while the country is unknown", () => {
    assert.equal(showsCapOffer({ ...base, country: "CA" }), false);
    assert.equal(showsCapOffer({ ...base, country: "GB" }), false);
    assert.equal(showsCapOffer({ ...base, country: null }), false);
  });

  it("shows nothing to a cart already at the line, one the cap wouldn't take there, an empty cart or one with a cap", () => {
    assert.equal(showsCapOffer({ ...base, subtotalCents: FREE_SHIPPING_THRESHOLD_CENTS }), false);
    assert.equal(showsCapOffer({ ...base, subtotalCents: 3000 }), false, "a lone $30 tee already ships free");
    assert.equal(showsCapOffer({ ...base, capPriceCents: 499 }), false);
    assert.equal(showsCapOffer({ ...base, lines: [], subtotalCents: 0 }), false);
    assert.equal(showsCapOffer({ ...base, lines: [...tee, { handle: CAP_OFFER_HANDLE }] }), false);
    assert.equal(showsCapOffer({ ...base, lines: [{ handle: undefined }] }), false, "a line not yet known");
  });

  it("offers the catalog's cap: its price and every colour with its picture", () => {
    const offer = getCapOffer();
    assert.ok(offer);
    assert.equal(offer.handle, CAP_OFFER_HANDLE);
    assert.equal(offer.priceCents, 3200);
    assert.deepEqual(offer.variants.map((variant) => variant.color), Object.keys(VARIANTS));
    for (const variant of offer.variants) {
      assert.equal(variant.id, variantOf(CAP_OFFER_HANDLE, variant.color).id);
      assert.match(variant.image, new RegExp(`a-ok-cap-${variant.color.toLowerCase()}\\.webp$`));
    }
  });

  it("tags a checkout only when the offer was taken and the cart holds the cap", () => {
    assert.equal(cartOfferTag(CAP_OFFER_TAG, [TEE, CAP_OFFER_HANDLE]), "cap");
    assert.equal(cartOfferTag(CAP_OFFER_TAG, [TEE]), null, "cap removed after taking the offer");
    assert.equal(cartOfferTag(undefined, [TEE, CAP_OFFER_HANDLE]), null, "cap added from its own page");
    assert.equal(cartOfferTag("hat", [CAP_OFFER_HANDLE]), null);
    assert.equal(buildCheckoutLabels({ channel: "site", country: "US", cartOffer: "cap" }).cart_offer, "cap");
    assert.equal("cart_offer" in buildCheckoutLabels({ channel: "site", country: "US" }), false);
  });
});
