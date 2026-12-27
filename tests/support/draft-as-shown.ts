import type { PrintfulOrderRequest } from "@/app/lib/printful";

/** A made-up answer of Printful's, as loose as JSON, for a test to spoil. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Shown = Record<string, any>;

/**
 * A draft as Printful gives it when it is read back: the shop's own order with the fields of the sample in
 * Printful's v1 docs ("Get order data", read 27 December 2026), once its pictures are processed. The sample
 * shows no `position`, so neither does this. Every garment is the shop's tee (Printful's product 71) unless
 * `productId` says otherwise, and every picture a 12 x 16 inch one at 300 pixels an inch.
 */
export function draftAsShown(request: PrintfulOrderRequest, id: number, status = "draft", productId = 71): Shown {
  return {
    id,
    external_id: request.external_id,
    store: 1,
    status,
    shipping: request.shipping,
    shipping_service_name: "Flat Rate (3-4 business days after fulfillment)",
    recipient: { company: null, address2: null, ...request.recipient, state_name: "Oregon", country_name: "United States", tax_number: null },
    items: request.items.map((item, i) => ({
      id: i + 1,
      external_id: null,
      variant_id: item.variant_id,
      sync_variant_id: null,
      product_template_id: item.product_template_id ?? null,
      quantity: item.quantity,
      price: "11.92",
      retail_price: item.retail_price,
      name: item.name,
      product: { variant_id: item.variant_id, product_id: productId, image: "https://files.cdn.printful.com/x.jpg", name: "Tee" },
      files: [
        ...(item.files ?? []).map((file, n) => ({
          type: file.type === "front" ? "default" : file.type,
          id: "id" in file ? file.id : 500 + n,
          url: "url" in file ? file.url : null,
          status: "ok",
          width: 3600,
          height: 4800,
          dpi: 300,
          visible: true,
        })),
        { type: "preview", id: 900 + i, url: null, status: "ok", width: 1000, height: 1000, dpi: null, visible: false },
      ],
      options: item.options ?? [],
      sku: null,
      discontinued: false,
      out_of_stock: false,
    })),
    incomplete_items: [],
    costs: { currency: "USD", subtotal: "11.92", discount: "0.00", shipping: "4.75", digitization: "0.00", additional_fee: "0.00", fulfillment_fee: "0.00", tax: "1.20", vat: "0.00", total: "17.87" },
    packing_slip: request.packing_slip ?? null,
  };
}
