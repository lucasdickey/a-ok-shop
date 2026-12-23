import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getAllProducts, getProductByHandle } from "@/app/lib/catalog";
import { isFairMade } from "@/app/lib/fair-made";
import { planPrintfulOrder, type FulfilmentOrder, type PrintfulSettings } from "@/app/lib/printful";
import { setKindOf } from "@/app/lib/sets-server";
import { getClothingSizes, sizesOnSale } from "@/app/lib/sizes";
import { priceStoreCart, quoteStoreCheckout } from "@/app/lib/store-checkout";
import { isUsOnly } from "@/app/lib/us-only";

/*
 * The January drop (drawn 9 December 2026): the Cron Job and Ape in the Middle tees. A paid order must
 * reach Printful as exactly the blank, colour and size the buyer picked, with that design's print file,
 * to the US and to Canada, and two of these tees, or one with another set tee, cost 10% less each.
 */

const root = path.resolve(fileURLToPath(import.meta.url), "../..");

// Printful catalog variant ids on the Bella + Canvas 3001 (Printful product 71): the same ids the
// shop's other products already sell for White and Yellow.
const PRINTFUL: Record<string, Record<string, number>> = {
  White: { XS: 9526, S: 4011, M: 4012, L: 4013, XL: 4014, "2XL": 4015 },
  Yellow: { XS: 9560, S: 4181, M: 4182, L: 4183, XL: 4184, "2XL": 4185 },
};

// XS is off sale in both colours, as on every other product: Printful is out of 3001 White XS, and
// 3001 Yellow XS takes 9-11 business days even to the US (tests/slow-3001-colors-off-sale.test.ts).
const OFF_SALE = new Set(["White XS", "Yellow XS"]);

const SIZES = ["XS", "S", "M", "L", "XL", "2XL"];

const DROP = [
  {
    handle: "a-ok-cron-job-tee",
    file: "merch/tees-12x16/a-ok-cron-job-tee-print-12x16.png",
    colors: ["White", "Yellow"],
  },
  {
    handle: "a-ok-ape-in-the-middle-tee",
    file: "merch/tees-12x16/a-ok-ape-in-the-middle-tee-print-12x16.png",
    colors: ["White"],
  },
] as const;

// The 12 x 16 inch print files fill the front print area by themselves (app/lib/tee-print.ts).
const FILLS_THE_FRONT = { area_width: 1800, area_height: 2400, width: 1800, height: 2400, top: 0, left: 0, limit_to_print_area: true };

const SETTINGS: PrintfulSettings = {
  token: "test-printful-token",
  redis: true,
  autoConfirm: false,
  sendTestOrders: false,
  printFilesToken: "test-github-token",
  siteUrl: "https://a-ok.ai",
};

const ADDRESSES = {
  US: { line1: "1 Main St", city: "Portland", state: "OR", postal_code: "97201", country: "US" },
  CA: { line1: "1 King St W", city: "Toronto", state: "ON", postal_code: "M5H 1A1", country: "CA" },
};

type Variant = { id: string; availableForSale: boolean; selectedOptions?: Array<{ name: string; value: string }> };

const option = (node: { selectedOptions?: Array<{ name: string; value: string }> }, name: string) =>
  node.selectedOptions?.find((o) => o.name === name)?.value;

/** The id the product page sends for a colour: one of that colour's variants that is on sale. */
const onSaleIn = (variants: readonly Variant[], color: string) =>
  variants.find((v) => option(v, "Color") === color && v.availableForSale)!;

/** A paid order for one cart line, built from what checkout records on the line (as the webhook reads it). */
function paidOrder(variantId: string, size: string, color: string, country: "US" | "CA"): FulfilmentOrder {
  const priced = priceStoreCart([{ variantId, quantity: 1, size, color }]);
  assert.ok(!("error" in priced), `checkout refused ${variantId} ${color} ${size}`);
  const data = priced.lineItems[0].price_data!;
  const notes = data.product_data!.metadata as Record<string, string>;
  return {
    sessionId: "cs_live_januarydrop",
    paymentIntentId: "pi_januarydrop_1",
    livemode: true,
    customerName: "Ada Buyer",
    customerEmail: "ada@example.com",
    customerPhone: "",
    shippingName: "Ada Buyer",
    shippingAddress: ADDRESSES[country],
    items: [{
      name: data.product_data!.name,
      quantity: 1,
      size: notes.size,
      color: notes.color,
      variantId: notes.variantId,
      sku: notes.sku,
      amountTotal: data.unit_amount!,
    }],
  };
}

describe("January drop: Cron Job and Ape in the Middle tees", () => {
  for (const item of DROP) {
    describe(item.handle, () => {
      const product = getProductByHandle(item.handle);

      it("is on sale in its colours at $30, in S to 2XL, with XS off sale", () => {
        assert.ok(product, `${item.handle} is in the catalog`);
        assert.deepEqual(product.options?.find((o) => o.name === "Color")?.values, [...item.colors]);
        assert.deepEqual([...getClothingSizes(product)], SIZES);
        assert.deepEqual(sizesOnSale(product), ["S", "M", "L", "XL", "2XL"]);
        assert.equal(product.variants.edges.length, item.colors.length * SIZES.length);
        for (const { node } of product.variants.edges) {
          const key = `${option(node, "Color")} ${option(node, "Size")}`;
          assert.equal(node.price.amount, "30.0", key);
          assert.equal(node.availableForSale, !OFF_SALE.has(key), key);
        }
      });

      it("is a fair-made Bella + Canvas 3001 tee that goes in a set", () => {
        assert.ok(isFairMade(product!));
        assert.equal(setKindOf(product!), "tee");
      });

      it("orders the right Printful variant for every colour and size", () => {
        for (const color of item.colors) {
          for (const size of SIZES) {
            const variant = product!.variants.edges
              .map((e) => e.node)
              .find((v) => option(v, "Color") === color && option(v, "Size") === size);
            assert.ok(variant, `${color} / ${size}`);
            assert.equal(variant.sku, `printful-${PRINTFUL[color][size]}`, `${color} / ${size}`);
          }
        }
      });

      it("sends every paid colour and size to Printful with its print file, to the US and Canada", () => {
        const nodes = product!.variants.edges.map((e) => e.node);
        for (const color of item.colors) {
          const variant = onSaleIn(nodes, color);
          for (const size of SIZES) {
            if (OFF_SALE.has(`${color} ${size}`)) {
              const priced = priceStoreCart([{ variantId: variant.id, quantity: 1, size, color }]);
              assert.ok("error" in priced, `${color} / ${size} is off sale, so checkout refuses it`);
              continue;
            }
            for (const country of ["US", "CA"] as const) {
              const plan = planPrintfulOrder(paidOrder(variant.id, size, color, country), SETTINGS);
              assert.equal(plan.kind, "order", `${color} / ${size} to ${country}: ${JSON.stringify(plan)}`);
              if (plan.kind !== "order") continue;
              assert.equal(plan.request.items.length, 1);
              const sent = plan.request.items[0];
              assert.equal(sent.variant_id, PRINTFUL[color][size]);
              assert.equal(sent.retail_price, "30.00");
              const file = sent.files![0];
              assert.ok("url" in file, `${color} / ${size} sends its print file as a link`);
              assert.equal(file.type, "front");
              assert.equal(new URL(file.url).searchParams.get("path"), item.file);
              assert.deepEqual(file.position, FILLS_THE_FRONT);
              assert.equal(plan.request.recipient.country_code, country);
            }
          }
        }
      });

      it("ships every colour to the US and Canada", () => {
        for (const color of item.colors) {
          assert.equal(isUsOnly(item.handle, color), false, color);
          const variant = onSaleIn(product!.variants.edges.map((e) => e.node), color);
          const quote = quoteStoreCheckout([{ variantId: variant.id, quantity: 1, size: "M", color }], { country: "CA" });
          assert.ok(!("error" in quote));
          assert.deepEqual(quote.shipping_countries, ["US", "CA"], color);
        }
      });

      it("shows a picture of every colour, marked as a drawn mockup", () => {
        assert.deepEqual(product!.images.edges.map((e) => e.node.color), [...item.colors]);
        for (const { node } of product!.images.edges) {
          assert.ok(existsSync(path.join(root, "public", node.url)), node.url);
          assert.match(node.altText ?? "", /^Drawn mockup of the .+, not a photo$/);
          const bytes = readFileSync(path.join(root, "public", node.url));
          assert.equal(bytes.toString("ascii", 8, 12), "WEBP");
        }
      });
    });
  }

  it("prices two of the drop's tees at 10% off each, as a set", () => {
    const cron = getProductByHandle("a-ok-cron-job-tee")!;
    const middle = getProductByHandle("a-ok-ape-in-the-middle-tee")!;
    const priced = priceStoreCart([
      { variantId: onSaleIn(cron.variants.edges.map((e) => e.node), "Yellow").id, quantity: 1, size: "M", color: "Yellow" },
      { variantId: onSaleIn(middle.variants.edges.map((e) => e.node), "White").id, quantity: 1, size: "L", color: "White" },
    ]);
    assert.ok(!("error" in priced));
    assert.deepEqual(priced.lineItems.map((line) => line.price_data?.unit_amount), [2700, 2700]);
  });

  it("uses each Printful id the way the shop's other products do", () => {
    const handles = new Set<string>(DROP.map((d) => d.handle));
    const seen = new Map<string, string>();
    for (const product of getAllProducts()) {
      if (handles.has(product.handle)) continue;
      for (const { node } of product.variants.edges) {
        if (node.sku?.startsWith("printful-")) seen.set(node.sku, `${option(node, "Color")} ${option(node, "Size")}`);
      }
    }
    for (const [color, row] of Object.entries(PRINTFUL)) {
      for (const [size, id] of Object.entries(row)) {
        assert.equal(seen.get(`printful-${id}`), `${color} ${size}`, `printful-${id}`);
      }
    }
  });
});
