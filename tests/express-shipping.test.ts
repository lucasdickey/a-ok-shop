import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type Stripe from "stripe";
import { getAllProducts, getProductByHandle } from "@/app/lib/catalog";
import {
  NO_EXPRESS_HANDLES,
  EXPRESS_BUSINESS_DAYS,
  checkoutDeliveryNote,
  expressCostLine,
  expressDeliveryTime,
  expressFor,
  expressLongestBusinessDays,
  expressShortLine,
} from "@/app/lib/delivery-time";
import { NO_DELIVERY_TIME, PLACING_BUSINESS_DAYS } from "@/app/lib/christmas-delivery";
import {
  EXPRESS_SHIPPING_CENTS,
  EXPRESS_SPEED,
  FLAT_SHIPPING_CENTS,
  PHONE_FIELD_KEY,
  PHONE_FIELD_LABEL,
  SHIPPING_SPEED_KEY,
  expressPhoneField,
  phoneFromSession,
} from "@/app/lib/shipping";
import { createStoreCheckoutSession, priceStoreCart, type CartItemInput } from "@/app/lib/store-checkout";
import { ownerAlertEmail, pickedExpress, toOrder } from "@/app/lib/paid-orders";
import {
  pickExpressRate,
  planPrintfulOrder,
  sendToPrintful,
  type FulfilmentOrder,
  type PrintfulSettings,
} from "@/app/lib/printful";

/*
 * Paid express shipping: offered at checkout beside standard for US addresses, with the buyer's
 * phone number asked for in an optional field; marked on the paid order; sent to Printful with its
 * Express rate, or handed to the owner saying why; and named, with its price and time, on the
 * shipping page, the Terms, the product page and the cart.
 */

/* ------------------------------------------------------------------ helpers */

function fakeStripe() {
  const created: Stripe.Checkout.SessionCreateParams[] = [];
  const stripe = {
    checkout: {
      sessions: {
        create: async (params: Stripe.Checkout.SessionCreateParams) => {
          created.push(params);
          return { id: `cs_test_${created.length}`, url: "https://checkout.stripe.com/c/pay/x", status: "open" } as Stripe.Checkout.Session;
        },
        list: async () => ({ data: [] }),
      },
    },
  } as unknown as Stripe;
  return { stripe, created };
}

function line(handle: string, quantity = 1): CartItemInput {
  const product = getProductByHandle(handle)!;
  const variant = product.variants.edges.find(({ node }) => node.availableForSale)!.node;
  const option = (name: string) => variant.selectedOptions?.find((o) => o.name.toLowerCase() === name)?.value;
  return { variantId: variant.id, quantity, size: option("size") ?? "M", color: option("color") };
}

async function sessionFor(items: CartItemInput[]): Promise<Stripe.Checkout.SessionCreateParams> {
  const { stripe, created } = fakeStripe();
  const result = await createStoreCheckoutSession(stripe, items, { baseUrl: "https://a-ok.ai", giftMessage: true });
  assert.ok(!("error" in result), JSON.stringify(result));
  return created[0];
}

type RateData = Stripe.Checkout.SessionCreateParams.ShippingOption.ShippingRateData;
const rates = (params: Stripe.Checkout.SessionCreateParams): RateData[] =>
  (params.shipping_options ?? []).map((option) => option.shipping_rate_data!);
const submitNote = (params: Stripe.Checkout.SessionCreateParams) =>
  (params.custom_text?.submit as { message?: string } | undefined)?.message ?? "";

const TEE = "a-ok-key-rotation-tee";
const CAP = "a-ok-cap";

/* ------------------------------------------------------------------ the price and times */

describe("express price and times", () => {
  it("is $12.99 flat, ending in .99, above standard's flat rate", () => {
    assert.equal(EXPRESS_SHIPPING_CENTS, 1299);
    assert.equal(EXPRESS_SHIPPING_CENTS % 100, 99);
    assert.ok(EXPRESS_SHIPPING_CENTS > FLAT_SHIPPING_CENTS);
  });

  it("covers Printful's express on one or two items, with its holiday surcharge", () => {
    // Printful's quotes, 11 December 2026: one tee $9.99, one hoodie or crewneck $12.49, two tees
    // $12.19, plus $0.40 per order.
    for (const printfulCents of [999, 1249, 1219]) assert.ok(EXPRESS_SHIPPING_CENTS >= printfulCents + 40, String(printfulCents));
  });

  it("states Printful's express door to door, 3-8 business days", () => {
    assert.deepEqual(EXPRESS_BUSINESS_DAYS, { fastest: 3, slowest: 8 });
  });

  it("counts the wait to place the order in the longest time", () => {
    assert.equal(expressLongestBusinessDays(), PLACING_BUSINESS_DAYS + 8);
    assert.equal(expressLongestBusinessDays(0), 8);
  });

  it("keeps every express order inside two weeks, even placed by hand", () => {
    // Ten business days span at most 14 calendar days; the owner's limit is two weeks.
    assert.ok(expressLongestBusinessDays() <= 10);
  });

  it("leaves out exactly the embroidered products, which Printful won't ship express", () => {
    const catalog = JSON.parse(readFileSync("product-catalog.json", "utf8")) as {
      products: { edges: Array<{ node: { handle: string; printful?: { placement?: string } } }> };
    };
    const embroidered = catalog.products.edges
      .map(({ node }) => node)
      .filter((product) => product.printful?.placement === "embroidery_front")
      .map((product) => product.handle)
      .sort();
    assert.deepEqual(Array.from(NO_EXPRESS_HANDLES).sort(), embroidered);
    assert.ok(NO_EXPRESS_HANDLES.has(CAP));
  });

  it("is offered only for products with a Printful delivery time on record, and never with the cap", () => {
    assert.equal(expressFor([TEE]), true);
    assert.equal(expressFor([CAP]), false);
    assert.equal(expressFor([TEE, CAP]), false);
    assert.equal(expressFor([]), false);
    assert.equal(expressFor([TEE, null]), false);
    for (const handle of Array.from(NO_DELIVERY_TIME)) assert.equal(expressFor([TEE, handle]), false, handle);
  });
});

describe("express in words", () => {
  it("names the price, US addresses only, and that it is charged even on free-shipping orders", () => {
    const words = expressCostLine();
    assert.match(words, /US addresses only/);
    assert.ok(words.includes(`$${(EXPRESS_SHIPPING_CENTS / 100).toFixed(2)} per order`));
    assert.match(words, /including orders that ship free with standard shipping/);
    assert.match(words, /except on orders with the embroidered cap/);
  });

  it("gives the time with the wait to place", () => {
    assert.equal(
      expressDeliveryTime(),
      `With express, we place your order with our print partner within 1-2 business days; from then, delivery takes about 3-8 business days. In all, allow up to ${
        PLACING_BUSINESS_DAYS + 8
      } business days.`
    );
    assert.equal(expressDeliveryTime(0), "With express, delivery takes about 3-8 business days.");
  });

  it("gives a short line for a product page or the cart", () => {
    assert.equal(expressShortLine(), "Express to US addresses: $12.99 at checkout. Allow up to 10 business days in all.");
  });

  it("says nothing of Christmas, and nothing pushy", () => {
    for (const words of [expressCostLine(), expressDeliveryTime(), expressShortLine()]) {
      assert.doesNotMatch(words, /christmas|holiday|hurry|now|guarantee|fast/i);
    }
  });

  it("adds the express time to the note above Stripe's Pay button only when express is offered", () => {
    assert.equal(checkoutDeliveryNote(undefined, undefined, false), checkoutDeliveryNote());
    assert.equal(
      checkoutDeliveryNote(undefined, undefined, true),
      `${checkoutDeliveryNote()} Express, US addresses only: allow up to 10 business days in all.`
    );
  });
});

/* ------------------------------------------------------------------ Stripe Checkout */

describe("express at checkout", () => {
  it("is a second, paid rate beside standard, which is unchanged", async () => {
    const params = await sessionFor([line(TEE)]);
    const [standard, express] = rates(params);
    assert.equal(rates(params).length, 2);
    assert.deepEqual(standard, {
      type: "fixed_amount",
      display_name: "Standard shipping",
      fixed_amount: { amount: FLAT_SHIPPING_CENTS, currency: "usd" },
    });
    assert.deepEqual(express, {
      type: "fixed_amount",
      display_name: "Express (US addresses only)",
      fixed_amount: { amount: EXPRESS_SHIPPING_CENTS, currency: "usd" },
      delivery_estimate: {
        minimum: { unit: "business_day", value: 3 },
        maximum: { unit: "business_day", value: PLACING_BUSINESS_DAYS + 8 },
      },
      metadata: { [SHIPPING_SPEED_KEY]: EXPRESS_SPEED },
    });
    assert.ok(express.display_name!.length <= 100);
  });

  it("is still charged on an order that ships free with standard", async () => {
    const params = await sessionFor([line(TEE, 3)]);
    const [standard, express] = rates(params);
    assert.equal(standard.display_name, "Free shipping");
    assert.equal(standard.fixed_amount?.amount, 0);
    assert.equal(express.fixed_amount?.amount, EXPRESS_SHIPPING_CENTS);
  });

  it("isn't offered on a checkout whose cart holds the cap, alone or with other items", async () => {
    for (const items of [[line(CAP)], [line(TEE), line(CAP)], [line(TEE, 3), line(CAP)]]) {
      const params = await sessionFor(items);
      assert.equal(rates(params).length, 1);
      assert.equal(rates(params)[0].display_name === "Standard shipping" || rates(params)[0].display_name === "Free shipping", true);
      assert.equal(params.custom_fields?.some((field) => field.key === PHONE_FIELD_KEY), false);
      assert.doesNotMatch(submitNote(params), /Express/);
    }
    const priced = priceStoreCart([line(TEE), line(CAP)]);
    assert.ok(!("error" in priced));
    if (!("error" in priced)) assert.equal(priced.express, false);
  });

  it("asks for the phone number in an optional field, beside the gift note", async () => {
    const params = await sessionFor([line(TEE)]);
    assert.deepEqual(
      params.custom_fields?.map((field) => field.key),
      [PHONE_FIELD_KEY, "giftnote"]
    );
    assert.deepEqual(params.custom_fields?.[0], expressPhoneField());
    const field = expressPhoneField();
    assert.equal(field.optional, true, "standard buyers can leave it empty");
    assert.equal(field.type, "numeric");
    assert.ok(PHONE_FIELD_LABEL.length <= 50, "Stripe's label limit is 50 characters");
    assert.match(PHONE_FIELD_KEY, /^[A-Za-z0-9]+$/);
    assert.equal("phone_number_collection" in params, false, "Stripe's own phone field would be required of everyone");
    assert.ok((params.custom_fields?.length ?? 0) <= 3, "Stripe takes at most three fields");
  });

  it("leaves where a cart can ship unchanged: the US and Canada, or the US alone", async () => {
    const params = await sessionFor([line(TEE)]);
    assert.deepEqual(params.shipping_address_collection?.allowed_countries, ["US", "CA"]);
  });

  it("isn't offered for a product with no delivery time on record, nor asks for a phone", async () => {
    const params = await sessionFor([line(TEE), line("a-ok-the-typewriter")]);
    assert.equal(rates(params).length, 1);
    assert.equal(params.custom_fields?.some((field) => field.key === PHONE_FIELD_KEY), false);
    assert.doesNotMatch(submitNote(params), /Express/);
  });

  it("isn't offered on an order priced for a European country", () => {
    const priced = priceStoreCart([line(TEE)], [], "NO");
    if ("error" in priced) return; // This tee may not be open to Norway; then there is no such order.
    assert.equal(priced.express, false);
  });
});

/* ------------------------------------------------------------------ the paid order */

const ADDRESS = { line1: "1 Main St", line2: null, city: "Portland", state: "OR", postal_code: "97201", country: "US" };

function phoneField(value: string | null): Stripe.Checkout.Session.CustomField {
  return {
    key: PHONE_FIELD_KEY,
    label: { type: "custom", custom: PHONE_FIELD_LABEL },
    optional: true,
    type: "numeric",
    numeric: { value, default_value: null, maximum_length: 11, minimum_length: 10 },
  } as Stripe.Checkout.Session.CustomField;
}

function paidSession({
  express = false,
  phone = null as string | null,
  country = "US",
  rateAsId = false,
} = {}): Stripe.Checkout.Session {
  const rate = express
    ? { id: "shr_1", object: "shipping_rate", display_name: "Express (US addresses only)", metadata: { [SHIPPING_SPEED_KEY]: EXPRESS_SPEED } }
    : { id: "shr_2", object: "shipping_rate", display_name: "Standard shipping", metadata: {} };
  return {
    id: "cs_live_a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0",
    object: "checkout.session",
    created: 1765180800,
    livemode: true,
    status: "complete",
    payment_status: "paid",
    payment_intent: "pi_3QabcDEFghiJKLmnoPQRstu1",
    metadata: { source: "a-ok-shop-catalog" },
    customer_details: { name: "Ada Buyer", email: "ada@example.com", phone: null },
    collected_information: { shipping_details: { name: "Ada Buyer", address: { ...ADDRESS, country } } },
    custom_fields: phone === null ? [] : [phoneField(phone)],
    shipping_cost: { amount_total: express ? EXPRESS_SHIPPING_CENTS : 999, shipping_rate: rateAsId ? rate.id : rate },
    amount_subtotal: 3000,
    amount_total: 3000 + (express ? EXPRESS_SHIPPING_CENTS : 999),
    total_details: { amount_shipping: express ? EXPRESS_SHIPPING_CENTS : 999, amount_tax: 0 },
  } as unknown as Stripe.Checkout.Session;
}

function teeLineItem(): Stripe.LineItem {
  const product = getProductByHandle(TEE)!;
  const variant = product.variants.edges.find(({ node }) => node.title === "Red / M")!.node;
  return {
    id: "li_1",
    object: "item",
    description: `${product.title} - Red / M`,
    quantity: 1,
    amount_total: 3000,
    price: { product: { id: "prod_1", deleted: undefined, metadata: { size: "M", color: "Red", variantId: variant.id, sku: variant.sku ?? "" } } },
  } as unknown as Stripe.LineItem;
}

describe("an express order as the webhook reads it", () => {
  it("is marked express by the rate's metadata, and standard otherwise", () => {
    assert.equal(toOrder(paidSession({ express: true }), [teeLineItem()]).express, true);
    assert.equal(toOrder(paidSession(), [teeLineItem()]).express, false);
    // Not expanded: nothing to read, so not taken for express.
    assert.equal(pickedExpress(paidSession({ express: true, rateAsId: true })), false);
  });

  it("reads the webhook's expanded shipping rate", () => {
    assert.match(
      readFileSync("app/api/stripe/webhook/route.ts", "utf8"),
      /expand: \["payment_intent\.latest_charge", "shipping_cost\.shipping_rate"\]/
    );
  });

  it("takes the phone number from the optional field, digits only", () => {
    assert.equal(toOrder(paidSession({ phone: "5035550123" }), [teeLineItem()]).customerPhone, "5035550123");
    assert.equal(toOrder(paidSession({ phone: "15035550123" }), [teeLineItem()]).customerPhone, "15035550123");
    for (const bad of ["123", "25035550123", "", null]) {
      assert.equal(phoneFromSession(paidSession({ phone: bad })), "", String(bad));
    }
  });
});

describe("the owner's email for an express order", () => {
  const retryUntil = new Date("2026-12-12T00:00:00Z");
  const off = { status: "off", reason: "PRINTFUL_API_TOKEN isn't set" } as const;

  it("says EXPRESS first, in the subject and above everything else", () => {
    const email = ownerAlertEmail(toOrder(paidSession({ express: true, phone: "5035550123" }), [teeLineItem()]), off, retryUntil);
    assert.match(email.subject, /^EXPRESS: New A-OK order/);
    const price = `$${(EXPRESS_SHIPPING_CENTS / 100).toFixed(2)}`;
    assert.equal(
      email.text.split("\n")[0],
      `EXPRESS SHIPPING: the buyer paid ${price} for Express. Ship it with Printful's Express method, not standard.`
    );
    assert.match(email.html, /^\s*<div[^>]*>\s*<p[^>]*>EXPRESS SHIPPING: /);
    assert.match(email.text, /Phone: 5035550123/);
  });

  it("says when the buyer gave no phone number", () => {
    const email = ownerAlertEmail(toOrder(paidSession({ express: true }), [teeLineItem()]), off, retryUntil);
    assert.match(email.text.split("\n")[1], /gave no phone number, which Printful's Express needs/);
  });

  it("says nothing of express on a standard order", () => {
    const email = ownerAlertEmail(toOrder(paidSession(), [teeLineItem()]), off, retryUntil);
    assert.doesNotMatch(email.subject, /EXPRESS/);
    assert.doesNotMatch(email.text, /EXPRESS|Express/);
  });
});

/* ------------------------------------------------------------------ Printful */

const SETTINGS: PrintfulSettings = {
  token: "test-printful-token",
  redis: true,
  autoConfirm: false,
  sendTestOrders: false,
  printFilesToken: "test-github-token",
  siteUrl: "https://a-ok.ai",
};

function fulfilmentOrder(options: Parameters<typeof paidSession>[0] = {}): FulfilmentOrder {
  return toOrder(paidSession(options), [teeLineItem()]);
}

/** A fake Printful: no order yet, these shipping rates, and every order it is sent kept. */
function fakePrintful(offered: Array<{ id: string; name?: string; rate?: string }>) {
  const calls: Array<{ method: string; path: string; body?: Record<string, unknown> }> = [];
  const fetch = async (url: string, init: RequestInit) => {
    const path = url.replace("https://api.printful.com", "");
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method: String(init.method), path, body });
    if (init.method === "GET") return new Response(JSON.stringify({ code: 404, result: "Not Found" }), { status: 404 });
    if (path === "/shipping/rates") return new Response(JSON.stringify({ code: 200, result: offered }), { status: 200 });
    return new Response(JSON.stringify({ code: 200, result: { id: 777, external_id: body.external_id, status: "draft" } }), { status: 200 });
  };
  return { fetch, calls, orders: () => calls.filter((call) => call.path.startsWith("/orders?")) };
}

describe("an express order at Printful", () => {
  it("plans an express order for a US address with a phone number", () => {
    const plan = planPrintfulOrder(fulfilmentOrder({ express: true, phone: "5035550123" }), SETTINGS);
    assert.equal(plan.kind, "order");
    if (plan.kind !== "order") return;
    assert.equal(plan.express, true);
    assert.equal(plan.request.recipient.phone, "5035550123");
  });

  it("hands it to the owner for an address outside the US, saying why", () => {
    const plan = planPrintfulOrder(fulfilmentOrder({ express: true, phone: "5035550123", country: "CA" }), SETTINGS);
    assert.equal(plan.kind, "by-hand");
    if (plan.kind === "by-hand") assert.match(plan.reasons.join(" "), /paid for Express, which is priced for US addresses, but the address is in CA/);
  });

  it("hands it to the owner without a phone number, saying why", () => {
    const plan = planPrintfulOrder(fulfilmentOrder({ express: true }), SETTINGS);
    assert.equal(plan.kind, "by-hand");
    if (plan.kind === "by-hand") assert.match(plan.reasons.join(" "), /gave no phone number, which Printful's Express needs/);
  });

  it("sends the rate Printful offers as Express, and says so to the owner", async () => {
    const printful = fakePrintful([
      { id: "STANDARD", name: "Flat Rate", rate: "4.95" },
      { id: "EXPRESS", name: "Express", rate: "14.20" },
    ]);
    const result = await sendToPrintful(fulfilmentOrder({ express: true, phone: "5035550123" }), {
      settings: SETTINGS,
      fetch: printful.fetch,
    });
    assert.equal(result.status, "sent");
    const rateCall = printful.calls.find((call) => call.path === "/shipping/rates")!;
    assert.deepEqual(rateCall.body?.recipient, {
      address1: "1 Main St",
      city: "Portland",
      country_code: "US",
      state_code: "OR",
      zip: "97201",
      phone: "5035550123",
    });
    assert.equal(printful.orders().length, 1);
    assert.equal(printful.orders()[0].body?.shipping, "EXPRESS");
    if (result.status === "sent") assert.equal(result.shippingMethod, "Express ($14.20)");
    const email = ownerAlertEmail(
      toOrder(paidSession({ express: true, phone: "5035550123" }), [teeLineItem()]),
      result,
      new Date("2026-12-12T00:00:00Z")
    );
    assert.match(email.text, /It ships by Printful's Express \(\$14\.20\)\./);
  });

  it("finds Express by name when Printful gives it another id", () => {
    assert.deepEqual(pickExpressRate([{ id: "STANDARD", name: "Flat Rate" }, { id: "PRINTFUL_FAST", name: "Express Shipping" }]), {
      id: "PRINTFUL_FAST",
      name: "Express Shipping",
    });
    assert.equal(pickExpressRate([{ id: "STANDARD", name: "Flat Rate" }]), null);
    assert.equal(pickExpressRate([]), null);
  });

  it("makes no order, and tells the owner, when Printful offers no Express rate", async () => {
    const printful = fakePrintful([{ id: "STANDARD", name: "Flat Rate", rate: "4.95" }]);
    const result = await sendToPrintful(fulfilmentOrder({ express: true, phone: "5035550123" }), {
      settings: SETTINGS,
      fetch: printful.fetch,
    });
    assert.equal(result.status, "by-hand");
    if (result.status === "by-hand") assert.match(result.reasons[0], /Printful offered no Express rate for this order \(it offered: Flat Rate \(\$4\.95\)\)/);
    assert.equal(printful.orders().length, 0);
  });

  it("sends a standard order as before, without asking for rates", async () => {
    const printful = fakePrintful([]);
    const result = await sendToPrintful(fulfilmentOrder(), { settings: SETTINGS, fetch: printful.fetch });
    assert.equal(result.status, "sent");
    assert.equal(printful.calls.some((call) => call.path === "/shipping/rates"), false);
    assert.equal(printful.orders()[0].body?.shipping, "STANDARD");
    if (result.status === "sent") assert.equal(result.shippingMethod, undefined);
  });
});

/* ------------------------------------------------------------------ the pages */

describe("express on the shop's pages", () => {
  const read = (file: string) => readFileSync(file, "utf8");

  it("the shipping page gives its price and time, from the code checkout charges by", () => {
    const page = read("app/shipping/page.tsx");
    assert.match(page, /<li>\{expressCostLine\(\)\}<\/li>/);
    assert.match(page, /\{expressDeliveryTime\(\)\}/);
    assert.match(page, /standard shipping is a flat \{formatCents\(FLAT_SHIPPING_CENTS\)\} per order/);
  });

  it("the Terms name it in the shipping section", () => {
    const terms = read("app/terms/page.tsx");
    const section = terms.slice(terms.indexOf("5. Shipping and Delivery"), terms.indexOf("6. "));
    assert.match(section, /\{expressCostLine\(\)\} \{expressDeliveryTime\(\)\}/);
  });

  it("the product page and the cart show the short line only where checkout offers express", () => {
    const productPage = read("app/products/[handle]/ProductPageClient.tsx");
    assert.match(productPage, /expressFor\(\[product\.handle\]\) && \(/);
    assert.match(productPage, /\{expressShortLine\(\)\}/);
    const cart = read("app/components/cart/CartDrawer.tsx");
    assert.match(cart, /const cartExpress = expressFor\(cart\.map\(\(item\) => cartLineHandle\(item\)\)\);/);
    assert.match(cart, /\{cartExpress && <p className="mt-1 text-xs text-dark-light">\{expressShortLine\(\)\}<\/p>\}/);
  });

  it("no page types an express price or time of its own", () => {
    for (const file of ["app/shipping/page.tsx", "app/terms/page.tsx", "app/products/[handle]/ProductPageClient.tsx", "app/components/cart/CartDrawer.tsx"]) {
      assert.doesNotMatch(read(file), /\$1\d\.99|3-8 business days/, file);
    }
  });

  it("every product on sale that has a delivery time can show it, bar the cap", () => {
    const onSale = getAllProducts().filter((product) => !product.archived);
    const shown = onSale.filter((product) => expressFor([product.handle]));
    assert.ok(shown.length > 0);
    for (const product of onSale) {
      assert.equal(
        expressFor([product.handle]),
        !NO_DELIVERY_TIME.has(product.handle) && !NO_EXPRESS_HANDLES.has(product.handle),
        product.handle
      );
    }
  });
});
