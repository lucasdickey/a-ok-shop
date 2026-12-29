import { getAgentProducts, getProductByHandle } from "@/app/lib/catalog";
import { EUROPE } from "@/app/lib/europe";
import { FLAT_SHIPPING_CENTS, FREE_SHIPPING_THRESHOLD_CENTS } from "@/app/lib/shipping";
import { SITE_URL } from "@/app/lib/site";
import { CLOTHING_SIZES } from "@/app/lib/sizes";
import { MAX_AGENT_ORDER_LINES } from "@/app/lib/mpp-items-metadata";
import { machinePaymentSetLine } from "@/app/lib/sets-server";

// /openapi.json: the agent purchase route (Machine Payments Protocol), described for discovery
// registers such as MPPScan (OpenAPI 3.1, with `x-payment-info` and a 402 on the paid operation).
// The 402 payment request itself is what counts: this only says where to find it.
// The ACP checkout has its own description, at /.well-known/openapi.json.
export const dynamic = "force-static";

const SAMPLE_HANDLE = "a-ok-machine-payable-sticker";

/** The most of one line, as the purchase route takes it. */
const MAX_QUANTITY = 20;

/**
 * The most one order can be charged, in cents: the dearest variant on sale, at the most of each
 * line on every line the route takes, plus the largest shipping fee any order pays ($9.99 in the
 * US and Canada, or a European country's flat fee). A ceiling no order passes, not a cap: the
 * route refuses no order for its total.
 */
function highestPriceCents(): number {
  const prices = getAgentProducts().flatMap((product) =>
    product.variants.edges
      .filter((edge) => edge.node.availableForSale)
      .map((edge) => Math.round(parseFloat(edge.node.price.amount) * 100))
  );
  const shipping = Math.max(FLAT_SHIPPING_CENTS, ...Object.values(EUROPE).map((rule) => rule.flatShippingCents));
  return Math.max(0, ...prices) * MAX_QUANTITY * MAX_AGENT_ORDER_LINES + shipping;
}

const text = { type: "string" } as const;

const itemSchema = {
  type: "object",
  required: ["handle", "variantId", "quantity"],
  additionalProperties: false,
  properties: {
    handle: { ...text, description: "The product's handle, from /api/mpp/products." },
    variantId: { ...text, description: "The variant's id, from /api/mpp/products." },
    quantity: { type: "integer", minimum: 1, maximum: MAX_QUANTITY },
    size: { type: "string", enum: [...CLOTHING_SIZES], description: "Required for tees, hoodies and sweatshirts." },
    color: { ...text, description: "Optional. If given, it must be the variant's color." },
  },
};

const shippingSchema = {
  type: "object",
  required: ["name", "address"],
  additionalProperties: false,
  properties: {
    name: text,
    address: {
      type: "object",
      required: ["line1", "city", "postal_code", "country"],
      additionalProperties: false,
      properties: {
        line1: text,
        line2: text,
        city: text,
        state: { ...text, description: "Two-letter code of the state or province, like TX or ON. Required for the US and Canada." },
        postal_code: text,
        country: { ...text, description: "Two-letter country code: US or CA." },
      },
    },
  },
};

const orderSchema = {
  type: "object",
  required: ["items"],
  additionalProperties: false,
  properties: {
    items: { type: "array", minItems: 1, maxItems: MAX_AGENT_ORDER_LINES, items: itemSchema },
    email: { ...text, format: "email", description: "Where the order confirmation goes." },
    shipping: { ...shippingSchema, description: "Required unless every item is a download." },
    agentId: text,
    currency: { type: "string", enum: ["USD"] },
    dry_run: { type: "boolean", default: false, description: "Price the order and check a credential's form, without paying." },
  },
};

const confirmationSchema = {
  type: "object",
  required: ["orderId", "status", "amount", "currency", "paymentId", "items"],
  properties: {
    orderId: text,
    status: { type: "string", enum: ["completed"] },
    amount: { type: "number", description: "In US dollars." },
    currency: { type: "string", enum: ["USD"] },
    paymentMethod: text,
    paymentId: { ...text, description: "The Stripe PaymentIntent." },
    items: { type: "array", items: itemSchema },
    message: text,
    repeat: { type: "boolean", description: "True when this repeats an order already paid: nothing new was charged." },
    downloads: {
      type: "array",
      description: "Present when the order holds a download, such as the machine-payable sticker: the file to fetch, one per product. The message names the same links.",
      items: {
        type: "object",
        required: ["handle", "title", "url"],
        properties: { handle: text, title: text, url: { ...text, format: "uri" } },
      },
    },
  },
};

const errorSchema = { type: "object", required: ["error"], properties: { error: text } };

function buildDocument() {
  const sticker = getProductByHandle(SAMPLE_HANDLE)?.variants.edges[0]?.node;
  const example = sticker ? { items: [{ handle: SAMPLE_HANDLE, variantId: sticker.id, quantity: 1 }], email: "buyer@example.com" } : undefined;

  return {
    openapi: "3.1.0",
    info: {
      title: "A-OK Shop: machine payments",
      version: "1.0.0",
      description: [
        "Buy A-OK merchandise (AI-themed tees, hoodies, caps and a machine-payable sticker) with the Machine Payments Protocol, paid by card through a Stripe shared payment token. Garments are printed to order and ship to the US and Canada.",
        machinePaymentSetLine(),
      ]
        .filter(Boolean)
        .join(" "),
      "x-guidance": `1. List products: GET ${SITE_URL}/api/mpp/products. 2. POST your order to /api/mpp/purchase with no Authorization header: the answer is 402 with a WWW-Authenticate: Payment challenge (method stripe, intent charge) for the shop's own price, shipping included. 3. Get a shared payment token for that challenge from your wallet, and POST the same order again with Authorization: Payment <base64url JSON {challenge: <the challenge, echoed whole>, payload: {spt}}>. The answer is 200 with the order and a Payment-Receipt header. Add "dry_run": true to price an order without paying. An empty POST, or an order naming no product of the shop, gets a sample challenge for one sticker, whose detail says what was wrong.`,
      contact: { email: "info@a-ok.ai" },
    },
    servers: [{ url: SITE_URL }],
    "x-service-info": {
      categories: ["shopping", "merchandise"],
      docs: { homepage: SITE_URL, apiReference: `${SITE_URL}/openapi.json`, llms: `${SITE_URL}/llms.txt` },
    },
    paths: {
      "/api/mpp/purchase": {
        post: {
          operationId: "purchase",
          summary: "Buy merchandise",
          description:
            "Places an order. Without payment it answers 402 with a payment request for the order's total; with a Payment credential for that request it charges the card and answers 200 with the order. Tees, hoodies and sweatshirts need a size. Retrying is safe without an Idempotency-Key header, which this route ignores: the same order sent again with the same payment request (its id echoed in the credential's challenge) is charged once, and the repeat answers 200 with `repeat: true`, or 409 while the first try is still being charged.",
          "x-payment-info": {
            price: { mode: "dynamic", currency: "USD", min: "0.50", max: (highestPriceCents() / 100).toFixed(2) },
            protocols: [{ mpp: { method: "stripe", intent: "charge", currency: "USD" } }],
            offers: [
              {
                intent: "charge",
                method: "stripe",
                amount: null,
                currency: "usd",
                description: `The order's total: its items, plus $${(FLAT_SHIPPING_CENTS / 100).toFixed(2)} shipping on physical orders under $${FREE_SHIPPING_THRESHOLD_CENTS / 100}.`,
              },
            ],
          },
          requestBody: {
            required: true,
            content: { "application/json": { schema: orderSchema, ...(example ? { example } : {}) } },
          },
          responses: {
            "200": {
              description: "Paid: the order.",
              headers: { "Payment-Receipt": { description: "base64url JSON: method, reference, status, timestamp.", schema: text } },
              content: { "application/json": { schema: confirmationSchema } },
            },
            "400": { description: "The order can't be filled as sent. Nothing was charged.", content: { "application/json": { schema: errorSchema } } },
            "401": { description: "The payment failed, as for a declined card. Nothing was charged: get a new payment request to try again.", content: { "application/json": { schema: errorSchema } } },
            "402": {
              description: "Payment Required",
              headers: { "WWW-Authenticate": { description: "Payment challenge: id, realm, method, intent, request, expires.", schema: text } },
              content: { "application/problem+json": { schema: { type: "object" } } },
            },
            "404": { description: "No such product or variant. Nothing was charged. Sent without a Payment credential or dry_run, an order naming no product of the shop gets the sample 402 instead, naming the same refusal.", content: { "application/json": { schema: errorSchema } } },
            "409": { description: "This order is already being charged, or its payment request was used with other payment details.", content: { "application/json": { schema: errorSchema } } },
            "429": {
              description: "Too many checkouts were tried from your address in the last minute. This request charged nothing: wait the seconds given in Retry-After, then send the same request again, unchanged. Dry runs aren't counted.",
              headers: { "Retry-After": { description: "Seconds to wait.", schema: { type: "integer" } } },
              content: { "application/json": { schema: errorSchema } },
            },
            "503": {
              description: "The shop couldn't confirm with Stripe whether this order is paid. Don't pay again: wait the seconds given in Retry-After, then send the same request again, unchanged.",
              headers: { "Retry-After": { description: "Seconds to wait.", schema: { type: "integer" } } },
              content: { "application/json": { schema: errorSchema } },
            },
          },
        },
      },
    },
  };
}

export function GET() {
  return new Response(JSON.stringify(buildDocument(), null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=300",
      "Access-Control-Allow-Origin": "*",
    },
  });
}
