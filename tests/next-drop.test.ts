import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getAllProducts, getProductByHandle } from "@/app/lib/catalog";
import { SLOWEST_BUSINESS_DAYS } from "@/app/lib/christmas-delivery";
import { googleFeedItems } from "@/app/lib/google-feed";
import { planPrintfulOrder, type FulfilmentOrder, type PrintfulSettings } from "@/app/lib/printful";
import { getClothingSizes } from "@/app/lib/sizes";
import { priceStoreCart, quoteStoreCheckout } from "@/app/lib/store-checkout";
import { teePrint } from "@/app/lib/tee-print";
import { isUsOnly } from "@/app/lib/us-only";

/*
 * The next drop (December 2026): Refusal, Distilled and Backprop tees and the Bubble hoodie. A paid
 * order must reach Printful as exactly the blank, colour and size the buyer picked, with that design's
 * print file, and a colour that takes over 10 business days to Canada must ship to the US only.
 */

const root = path.resolve(fileURLToPath(import.meta.url), "../..");

// Printful catalog variant ids by blank, Printful colour and size: Bella + Canvas 3001 (Printful
// product 71) and Gildan 18500 (product 146). The same ids the shop's other products sell on these
// blanks; Gildan Sand is recorded from Printful's public catalog in the print-files archive, and
// 3001 Heather Natural was read from Printful's public catalog (product 71) on 8 Dec 2026.
const PRINTFUL: Record<string, Record<string, number>> = {
  "3001 Kelly": { XS: 9541, S: 4086, M: 4087, L: 4088, XL: 4089, "2XL": 4090 },
  "3001 Red": { XS: 9552, S: 4141, M: 4142, L: 4143, XL: 4144, "2XL": 4145 },
  "3001 Black": { XS: 9527, S: 4016, M: 4017, L: 4018, XL: 4019, "2XL": 4020 },
  "3001 Navy": { XS: 9546, S: 4111, M: 4112, L: 4113, XL: 4114, "2XL": 4115 },
  "3001 White": { XS: 9526, S: 4011, M: 4012, L: 4013, XL: 4014, "2XL": 4015 },
  "3001 Heather Natural": { XS: 24365, S: 24366, M: 24367, L: 24368, XL: 24369, "2XL": 24370 },
  "18500 White": { S: 5522, M: 5523, L: 5524, XL: 5525, "2XL": 5526 },
  "18500 Sand": { S: 12997, M: 12998, L: 12999, XL: 13000, "2XL": 13001 },
};

// Slowest business days to Canada in most sizes, making included: read colour by colour on Printful, 8 Dec 2026 (Heather
// Natural and Sand) and 28 Dec 2026 (the rest; the few slower sizes are in tests/slow-tee-sizes.test.ts).
const CANADA_DAYS: Record<string, number> = {
  "3001 Kelly": 10, "3001 Red": 10, "3001 Black": 10, "3001 Navy": 10, "3001 White": 10,
  "3001 Heather Natural": 18, "18500 White": 10, "18500 Sand": 12,
};

// Printful is out of the 3001 in White XS (variant 9526), so that size is off sale in White, as on
// every other product (tests/off-sale-sizes.test.ts). Checkout refuses it; every other size sells.
const OFF_SALE = new Set(["3001 White XS"]);

// Colours off sale in every size: the Backprop tee's Bone (3001 Heather Natural) takes 9-11 business
// days even to the US (read 14 December 2026; tests/slow-3001-colors-off-sale.test.ts). Its variants
// stay in the catalog, marked off sale, and it leaves the colour list and the photos until it returns.
const COLOR_OFF_SALE = new Set(["3001 Heather Natural"]);
const colorOnSale = (blank: string, printfulColor: string) => !COLOR_OFF_SALE.has(`${blank} ${printfulColor}`);
const isOffSale = (blank: string, printfulColor: string, size: string) =>
  !colorOnSale(blank, printfulColor) || OFF_SALE.has(`${blank} ${printfulColor} ${size}`);
/** The drop's shop colours still on sale. */
const colorsOnSale = (item: (typeof DROP)[number]) =>
  Object.entries(item.colors).filter(([, printfulColor]) => colorOnSale(item.blank, printfulColor)).map(([shop]) => shop);

/**
 * Colours shown in a realistic picture of the garment on its own, with the print file's own art on it. The others keep
 * their drawn mockups.
 */
const REALISTIC_PICTURES = new Set([
  "a-ok-refusal-tee Green",
  "a-ok-distilled-tee Red",
  "a-ok-distilled-tee Green",
  "a-ok-distilled-tee White",
  "a-ok-backprop-tee White",
  "a-ok-bubble-hoodie Bone",
  "a-ok-bubble-hoodie White",
]);
const TEE = ["XS", "S", "M", "L", "XL", "2XL"];
const HOODIE = ["S", "M", "L", "XL", "2XL"];

const DROP = [
  {
    handle: "a-ok-refusal-tee", blank: "3001", price: "30.0", sizes: TEE,
    file: "merch/2026-10-27-apparel-13/a-ok-refusal-tee-print.png",
    colors: { Green: "Kelly", Red: "Red", Black: "Black", Navy: "Navy" },
  },
  {
    handle: "a-ok-distilled-tee", blank: "3001", price: "30.0", sizes: TEE,
    file: "merch/2026-11-10-ipo-6/a-ok-distilled-tee-print.png",
    colors: { Red: "Red", Green: "Kelly", White: "White" },
  },
  {
    handle: "a-ok-backprop-tee", blank: "3001", price: "30.0", sizes: TEE,
    file: "merch/2026-12-01-4/a-ok-backprop-tee-print.png",
    colors: { White: "White", Bone: "Heather Natural" },
  },
  {
    handle: "a-ok-bubble-hoodie", blank: "18500", price: "60.0", sizes: HOODIE,
    file: "merch/2026-11-25-6/a-ok-bubble-hoodie-print.png",
    colors: { Bone: "Sand", White: "White" },
  },
] as const;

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

const option = (node: { selectedOptions?: Array<{ name: string; value: string }> }, name: string) =>
  node.selectedOptions?.find((o) => o.name === name)?.value;

type Variant = { id: string; availableForSale: boolean; selectedOptions?: Array<{ name: string; value: string }> };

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
    sessionId: "cs_live_nextdrop",
    paymentIntentId: "pi_nextdrop_1",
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

describe("next drop: Refusal, Distilled, Backprop and Bubble", () => {
  for (const item of DROP) {
    describe(item.handle, () => {
      const product = getProductByHandle(item.handle);

      it("is on sale in the plan's colours and the blank's sizes, at the shop's price", () => {
        assert.ok(product, `${item.handle} is in the catalog`);
        assert.deepEqual(product.options?.find((o) => o.name === "Color")?.values, colorsOnSale(item));
        assert.deepEqual([...getClothingSizes(product)], [...item.sizes]);
        for (const { node } of product.variants.edges) {
          assert.equal(node.price.amount, item.price);
          const printfulColor = item.colors[option(node, "Color") as keyof typeof item.colors];
          const offSale = isOffSale(item.blank, printfulColor, option(node, "Size")!);
          assert.equal(node.availableForSale, !offSale, `${option(node, "Color")} / ${option(node, "Size")}`);
        }
        assert.equal(product.variants.edges.length, Object.keys(item.colors).length * item.sizes.length);
      });

      it("orders the right Printful variant for every colour and size", () => {
        for (const [shopColor, printfulColor] of Object.entries(item.colors)) {
          for (const size of item.sizes) {
            const variant = product!.variants.edges
              .map((e) => e.node)
              .find((v) => option(v, "Color") === shopColor && option(v, "Size") === size);
            assert.ok(variant, `${shopColor} / ${size}`);
            assert.equal(variant.sku, `printful-${PRINTFUL[`${item.blank} ${printfulColor}`][size]}`, `${shopColor} / ${size}`);
          }
        }
      });

      it("sends every paid colour and size to Printful with its print file, to the US and Canada", () => {
        for (const [shopColor, printfulColor] of Object.entries(item.colors)) {
          for (const size of item.sizes) {
            const nodes = product!.variants.edges.map((e) => e.node);
            const variant = onSaleIn(nodes, shopColor) ?? nodes.find((v) => option(v, "Color") === shopColor)!;
            if (isOffSale(item.blank, printfulColor, size)) {
              const priced = priceStoreCart([{ variantId: variant.id, quantity: 1, size, color: shopColor }]);
              assert.ok("error" in priced, `${shopColor} / ${size} is off sale, so checkout refuses it`);
              continue;
            }
            const countries: Array<"US" | "CA"> = isUsOnly(item.handle, shopColor) ? ["US"] : ["US", "CA"];
            for (const country of countries) {
              // The product page's variant id is one per colour; checkout picks the size's variant.
              const plan = planPrintfulOrder(paidOrder(variant.id, size, shopColor, country), SETTINGS);
              assert.equal(plan.kind, "order", `${shopColor} / ${size} to ${country}: ${JSON.stringify(plan)}`);
              if (plan.kind !== "order") continue;
              assert.equal(plan.request.items.length, 1);
              const sent = plan.request.items[0];
              assert.equal(sent.variant_id, PRINTFUL[`${item.blank} ${printfulColor}`][size]);
              assert.equal(sent.retail_price, Number(item.price).toFixed(2));
              const file = sent.files![0];
              // The drop's print files are fetched from a link, not taken from Printful's file library.
              assert.ok("url" in file, `${shopColor} / ${size} sends its print file as a link`);
              const url = new URL(file.url);
              assert.equal(file.type, "front");
              // A tee is sent as its 12 x 16 inch copy (app/lib/tee-print.ts).
              assert.equal(url.searchParams.get("path"), teePrint(item.file)?.path ?? item.file);
              assert.equal(plan.request.recipient.country_code, country);
            }
          }
        }
      });

      it("refuses a size the blank doesn't come in", () => {
        if (item.sizes.includes("XS")) return;
        const variant = product!.variants.edges[0].node;
        const priced = priceStoreCart([{ variantId: variant.id, quantity: 1, size: "XS", color: option(variant, "Color") }]);
        assert.ok("error" in priced);
      });

      it("ships a colour to the US only exactly when Printful takes over 10 business days to Canada", () => {
        for (const [shopColor, printfulColor] of Object.entries(item.colors)) {
          const slow = CANADA_DAYS[`${item.blank} ${printfulColor}`] > SLOWEST_BUSINESS_DAYS.CA;
          assert.equal(isUsOnly(item.handle, shopColor), slow, `${shopColor} (${printfulColor})`);
          if (!colorOnSale(item.blank, printfulColor)) continue;
          const variant = onSaleIn(product!.variants.edges.map((e) => e.node), shopColor);
          const quote = quoteStoreCheckout([{ variantId: variant.id, quantity: 1, size: "M", color: shopColor }], { country: "CA" });
          assert.ok(!("error" in quote));
          assert.deepEqual(quote.shipping_countries, slow ? ["US"] : ["US", "CA"], shopColor);
        }
      });

      it("shows a picture of every colour on sale: a realistic one where there is one, else a drawn mockup", () => {
        const colors = colorsOnSale(item);
        assert.deepEqual(product!.images.edges.map((e) => e.node.color), colors);
        for (const { node } of product!.images.edges) {
          assert.ok(existsSync(path.join(root, "public", node.url)), node.url);
          const expected = REALISTIC_PICTURES.has(`${item.handle} ${node.color}`)
            ? new RegExp(`^${node.color} ${product!.title}, on its own$`)
            : /^Drawn mockup of the .+, not a photo$/;
          assert.match(node.altText ?? "", expected);
          const bytes = readFileSync(path.join(root, "public", node.url));
          assert.equal(bytes.toString("ascii", 8, 12), "WEBP");
        }
      });

      it("is in Google's feed in every size on sale of each colour shown in a realistic picture, and no other colour", () => {
        const realistic = (color?: string) => REALISTIC_PICTURES.has(`${item.handle} ${color}`);
        const expected = googleFeedItems([product!], { drawnMockups: true }).filter((feedItem) => realistic(feedItem.color));
        const listed = googleFeedItems([product!]);
        assert.deepEqual(listed, expected);
        for (const feedItem of listed) {
          assert.ok(feedItem.imageLink.endsWith(`/images/products/${item.handle}-${feedItem.color!.toLowerCase()}-alone.webp`), feedItem.id);
        }
      });
    });
  }

  it("uses each Printful id the way the shop's other products on the same blank do", () => {
    const handles = new Set<string>(DROP.map((d) => d.handle));
    const seen = new Map<string, string>();
    for (const product of getAllProducts()) {
      if (handles.has(product.handle)) continue;
      for (const { node } of product.variants.edges) {
        if (node.sku?.startsWith("printful-")) seen.set(node.sku, `${product.handle} ${option(node, "Color")} ${option(node, "Size")}`);
      }
    }
    // Every id in the table that another product sells is sold there in the same size.
    for (const row of Object.values(PRINTFUL)) {
      for (const [size, id] of Object.entries(row)) {
        const other = seen.get(`printful-${id}`);
        if (other) assert.ok(other.endsWith(` ${size}`), `printful-${id} is ${other}, not ${size}`);
      }
    }
  });
});
