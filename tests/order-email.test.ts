// The buyer's order email (app/lib/order-email.ts) and how the Stripe webhook sends it
// (app/api/stripe/webhook/route.ts): once per paid order however often Stripe delivers the event, after
// Printful, to the buyer alone, with the same items and amounts as the thank-you page. Orders and people are
// made up. Stripe, Redis, Printful and Resend are stand-ins; everything between them is the shop's own code.
import { beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import type Stripe from "stripe";
import { NextRequest } from "next/server";
import catalogData from "../product-catalog.json";
import { findCatalogVariant, getProductByHandle } from "@/app/lib/catalog";
import { MONTHLY_DEAL, monthlyDealVariantId } from "@/app/lib/monthly-deal";
import { DENVER, TORONTO, download, line, orderEmailFor, paidOrder, payment } from "./support/order-email-samples";

// @types/node 20 doesn't describe mock.module yet (Node 22.3+, --experimental-test-module-mocks).
const mockModule = (mock as unknown as {
  module: (specifier: string, options: { namedExports?: Record<string, unknown>; defaultExport?: unknown }) => void;
}).module.bind(mock);

const redis = new Map<string, string>();
class FakeRedis {
  async set(key: string, value: string, ...args: Array<string | number>) {
    if (args.includes("NX") && redis.has(key)) return null;
    redis.set(key, value);
    return "OK";
  }
  async get(key: string) {
    return redis.get(key) ?? null;
  }
  async del(key: string) {
    return redis.delete(key) ? 1 : 0;
  }
}
mockModule("ioredis", { defaultExport: FakeRedis });

let order: { session: Stripe.Checkout.Session; lines: Stripe.LineItem[] };
/** The payment when the shop reads it again, if it has changed since the checkout was read; an Error when Stripe doesn't answer. */
let paymentNow: Stripe.PaymentIntent | Error | null;
mockModule("@/app/lib/stripe-client", {
  namedExports: {
    getStripeClient: () => ({
      webhooks: { constructEvent: (body: string) => JSON.parse(body) },
      checkout: {
        sessions: {
          retrieve: async () => order.session,
          listLineItems: async () => ({ data: order.lines, has_more: false }),
        },
      },
      paymentIntents: {
        retrieve: async () => {
          calls.push("stripe payment");
          if (paymentNow instanceof Error) throw paymentNow;
          return paymentNow ?? order.session.payment_intent;
        },
      },
    }),
  },
});
const route = import("@/app/api/stripe/webhook/route");

/* ------------------------------------------------------------------ made-up orders */

const DOWNLOAD_VARIANT = "gid://a-ok/ProductVariant/990000000001";
// No download is on sale yet, so this adds one to the in-memory catalog.
(catalogData.products.edges as unknown[]).push({
  node: {
    ...structuredClone(getProductByHandle("a-ok-world-model-tee")),
    id: "gid://a-ok/Product/990000000000",
    handle: "test-desk-download",
    title: "Test Desk Download",
    productType: "Digital",
    tags: ["digital"],
    download: "downloads/test-kit/test-kit-v1.zip",
    printful: undefined,
    variants: { edges: [{ node: { id: DOWNLOAD_VARIANT, title: "Digital", sku: "x", price: { amount: "10.00", currencyCode: "USD" }, availableForSale: true, selectedOptions: [] } }] },
  },
});

const tee = () => line("a-ok-world-model-tee", "Red", "M", 1, 3000);

/** The charge of an order whose money went back, or may. */
const MONEY_BACK = {
  "refunded in full": { refunded: true, amount_refunded: 3999 },
  "refunded in part": { amount_refunded: 1000 },
  disputed: { disputed: true },
};

/* ------------------------------------------------------------------ the outside world */

type Sent = { key: string; to: unknown; reply_to?: string; from: string; subject: string; text: string; html: string };
let sent: Sent[];
/** Every call in order: "stripe payment", "printful GET", "printful POST", "resend <key>". */
let calls: string[];
/** Answers instead of a sent email, for keys that start with the name. */
let refuse: { start: string; answer: () => Response | Promise<Response>; times: number } | null;
let printfulOrder: { id: number; status: string } | null;
let printfulDown: boolean;

globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
  const address = String(url);
  if (address === "https://api.resend.com/emails") {
    const key = (init?.headers as Record<string, string>)["Idempotency-Key"];
    calls.push(`resend ${key}`);
    if (refuse && refuse.times > 0 && key.startsWith(refuse.start)) {
      refuse.times -= 1;
      return refuse.answer();
    }
    // Resend sends a repeat of a key once.
    if (!sent.some((email) => email.key === key)) sent.push({ key, ...JSON.parse(String(init?.body)) });
    return new Response("{}", { status: 200 });
  }
  assert.ok(address.startsWith("https://api.printful.com/"), `unexpected call to ${address}`);
  const method = init?.method ?? "GET";
  calls.push(`printful ${method}`);
  if (printfulDown) return new Response("{}", { status: 503 });
  if (method === "POST") printfulOrder = { id: 77, status: "draft" };
  if (!printfulOrder) return new Response(JSON.stringify({ code: 404, result: "Not found" }), { status: 404 });
  return new Response(JSON.stringify({ code: 200, result: { ...printfulOrder, external_id: "x" } }), { status: 200 });
}) as typeof fetch;

const buyerEmails = () => sent.filter((email) => email.key.startsWith("order-email-cs_"));
const ownerAlerts = () => sent.filter((email) => email.key.startsWith("order-alert-"));
const ownerToldNotSent = () => sent.filter((email) => email.key.startsWith("order-email-failed-"));
/** The emails tried, in order, by kind. */
const emailCalls = () => calls.filter((call) => call.startsWith("resend ")).map((call) => call.replace(/^resend |-cs_.*/g, ""));

/** Stripe delivers the paid event, `hoursAgo` after payment; gives the webhook's status and its log. */
async function deliver(options: { hoursAgo?: number; type?: string } = {}) {
  const log: string[] = [];
  const quiet = (["log", "warn", "error"] as const).map((method) => mock.method(console, method, (...args: unknown[]) => void log.push(args.join(" "))));
  try {
    const response = await (await route).POST(
      new NextRequest("https://a-ok.ai/api/stripe/webhook", {
        method: "POST",
        headers: { "stripe-signature": "t=1,v1=test" },
        body: JSON.stringify({
          id: "evt_test",
          type: options.type ?? "checkout.session.completed",
          created: Math.floor(Date.now() / 1000) - (options.hoursAgo ?? 0) * 3600,
          data: { object: { id: order.session.id, payment_status: order.session.payment_status } },
        }),
      })
    );
    return { status: response.status, log: log.join("\n") };
  } finally {
    quiet.forEach((method) => method.mock.restore());
  }
}

beforeEach(() => {
  redis.clear();
  paymentNow = null;
  sent = [];
  calls = [];
  refuse = null;
  printfulOrder = null;
  printfulDown = false;
  order = paidOrder([tee()]);
  Object.assign(process.env, {
    STRIPE_WEBHOOK_SECRET: "whsec_test",
    RESEND_API_KEY: "re_test",
    ORDER_NOTIFICATION_EMAIL: "owner@example.com",
    REDIS_URL: "redis://test",
    PRINTFUL_API_TOKEN: "printful_test",
    PRINTFUL_FILE_BASE_URL: "https://files.example.com",
  });
  for (const name of ["ORDER_EMAIL_FROM", "PRINT_FILES_GITHUB_TOKEN", "PRINTFUL_AUTO_CONFIRM", "PRINTFUL_STORE_ID"]) delete process.env[name];
});

/* ------------------------------------------------------------------ sending it */

test("a paid order emails the buyer once, after Printful has it and the owner has their alert", async () => {
  const { status, log } = await deliver();
  assert.equal(status, 200, log);
  assert.deepEqual(calls.map((call) => call.replace(/-cs_.*/, "")), [
    ...["printful GET", "stripe payment", "printful POST", "stripe payment", "resend order-alert"],
    ...["stripe payment", "resend order-email"],
  ]);
  const [email] = buyerEmails();
  assert.deepEqual(email.to, ["priya@example.com"]);
  assert.equal(email.from, "A-OK <orders@a-ok.ai>");
  assert.equal(email.reply_to, "info@a-ok.ai", "orders@a-ok.ai is only a sender");
  assert.match(email.text, /77 Garnet Ave/);
  assert.equal(ownerToldNotSent().length, 0);
});

test("the same event again, days later or beside the other paid event, sends nothing more", async () => {
  await deliver();
  await deliver();
  await deliver({ hoursAgo: 60 });
  await deliver({ type: "checkout.session.async_payment_succeeded" });
  assert.equal(calls.filter((call) => call.startsWith("resend order-email")).length, 1);
  assert.equal(ownerAlerts().length, 1);
});

test("two deliveries at the same moment send one email", async () => {
  await Promise.all([deliver(), deliver()]);
  await deliver();
  assert.equal(calls.filter((call) => call.startsWith("resend order-email")).length, 1);
  assert.equal(ownerAlerts().length, 1);
  assert.equal(ownerToldNotSent().length, 0);
});

test("a delivery that arrives while the email is being sent waits for Stripe's retry, and sends nothing itself", async () => {
  let second: number | undefined;
  refuse = {
    start: "order-email",
    times: 1,
    answer: async () => {
      second = (await deliver()).status;
      return new Response("busy", { status: 429 });
    },
  };
  assert.equal((await deliver()).status, 200);
  assert.equal(second, 500);
  await deliver();
  assert.equal(calls.filter((call) => call.startsWith("resend order-email")).length, 2, "the first run's two tries");
  assert.equal(buyerEmails().length, 1);
  assert.equal(ownerAlerts().length, 1);
});

test("an event resent by hand long after sends no email, and the owner hears of it unless it went out before", async () => {
  await deliver({ hoursAgo: 24 * 4 });
  assert.equal(buyerEmails().length, 0);
  assert.match(ownerToldNotSent()[0].text, /Why: the payment is more than 3 days old, and the shop has no record of having sent it\./);

  redis.clear();
  await deliver();
  sent = [];
  await deliver({ hoursAgo: 24 * 4 });
  assert.equal(buyerEmails().length, 0);
  assert.equal(ownerToldNotSent().length, 0);
});

test("while Printful is down and Stripe retries, the buyer still gets one email", async () => {
  printfulDown = true;
  assert.equal((await deliver()).status, 500);
  assert.equal((await deliver({ hoursAgo: 1 })).status, 500);
  printfulDown = false;
  assert.equal((await deliver({ hoursAgo: 2 })).status, 200);
  assert.equal(buyerEmails().length, 1);
  assert.equal(calls.filter((call) => call.startsWith("resend order-email")).length, 1);
});

test("a hiccup at the email service is tried again at once, with the same key", async () => {
  refuse = { start: "order-email", answer: () => new Response("busy", { status: 429 }), times: 1 };
  assert.equal((await deliver()).status, 200);
  const key = `resend order-email-${order.session.id}`;
  assert.deepEqual(calls.filter((call) => call.startsWith("resend order-email")), [key, key]);
  assert.equal(buyerEmails().length, 1);
  assert.equal(ownerToldNotSent().length, 0);
});

test("a repeat that the email service has already sent counts as sent; one it is still busy with doesn't", async () => {
  const conflict = (name: string) => () => new Response(JSON.stringify({ statusCode: 409, name, message: "x" }), { status: 409 });
  refuse = { start: "order-email", answer: conflict("invalid_idempotent_request"), times: 9 };
  await deliver();
  assert.equal(calls.filter((call) => call.startsWith("resend order-email")).length, 1);
  assert.equal(ownerToldNotSent().length, 0);

  redis.clear();
  sent = [];
  refuse = { start: "order-email", answer: conflict("concurrent_idempotent_requests"), times: 9 };
  const { status, log } = await deliver();
  assert.equal(status, 500);
  assert.match(log, /Resend was still busy with the first try, so the email may or may not have gone out/);
});

test("the email service gets a limited time to answer, and silence is told as such", async () => {
  const limit = mock.method(AbortSignal, "timeout");
  refuse = { start: "order-email", answer: () => { throw new DOMException("The operation was aborted due to timeout", "TimeoutError"); }, times: 2 };
  const { log } = await deliver();
  assert.ok(limit.mock.calls.filter((call) => call.arguments[0] === 8000).length >= 2);
  limit.mock.restore();
  assert.match(log, /Resend didn't answer \(.*timeout\), so the email may or may not have gone out/);
});

test("an email that can't be sent costs the owner nothing, is tried again on Stripe's retries, and then the owner is told once", async () => {
  refuse = { start: "order-email-cs", answer: () => new Response("Invalid `to` field: priya@example.com", { status: 422 }), times: 99 };
  const { status, log } = await deliver();
  assert.equal(status, 500, "so Stripe delivers the event again");
  assert.deepEqual(printfulOrder, { id: 77, status: "draft" });
  assert.equal(ownerAlerts().length, 1);
  assert.match(log, /Order email for cs_test_\w+ not sent: .*Resend answered 422/);
  assert.equal((await deliver({ hoursAgo: 5 })).status, 500);
  assert.equal(ownerToldNotSent().length, 0, "not while it is still being tried");

  assert.equal((await deliver({ hoursAgo: 10 })).status, 200);
  const [told] = ownerToldNotSent();
  assert.deepEqual(told.to, ["owner@example.com"]);
  for (const body of [told.text, told.html.replace(/&#39;/g, "'")]) {
    assert.match(body, /couldn't send .* the email that lists their order\. Why: Resend answered 422\./);
    assert.match(body, /Check the address they gave: priya@example\.com/);
  }
  // The owner was told it won't be tried again, so it isn't, even when it could be sent now.
  refuse = null;
  await deliver({ hoursAgo: 20 });
  assert.equal(buyerEmails().length, 0);
  assert.equal(ownerToldNotSent().length, 1);
  assert.equal(ownerAlerts().length, 1);
});

test("an email that fails once goes out on Stripe's next delivery, and the owner's emails aren't repeated", async () => {
  refuse = { start: "order-email", answer: () => new Response("busy", { status: 503 }), times: 2 };
  assert.equal((await deliver()).status, 500);
  assert.equal((await deliver({ hoursAgo: 1 })).status, 200);
  assert.equal(buyerEmails().length, 1);
  assert.equal(ownerAlerts().length, 1);
  assert.equal(ownerToldNotSent().length, 0);
});

test("a run repeated for the buyer's email leaves Printful and the owner alone, so a refunded order isn't made again", async () => {
  refuse = { start: "order-email-cs", answer: () => new Response("busy", { status: 503 }), times: 4 };
  assert.equal((await deliver()).status, 500);
  // The owner deletes the order at Printful; it isn't asked again, and the buyer's email is still tried.
  printfulOrder = null;
  calls = [];
  assert.equal((await deliver({ hoursAgo: 1 })).status, 500);
  assert.deepEqual(calls.map((call) => call.replace(/-cs_.*/, "")), ["stripe payment", "resend order-email", "resend order-email"]);
  // Stripe now shows the refund: nothing at all goes out, and Stripe is done.
  order = paidOrder([tee()], { payment_intent: payment(MONEY_BACK["refunded in full"]) });
  calls = [];
  assert.equal((await deliver({ hoursAgo: 2 })).status, 200);
  assert.deepEqual(calls, ["stripe payment"]);
  assert.equal(printfulOrder, null);
  assert.equal(ownerAlerts().length, 1);
  assert.equal(buyerEmails().length, 0);
});

test("an order Printful didn't get is still retried when the buyer's email went out, and when it failed too", async () => {
  for (const times of [0, 2]) {
    redis.clear();
    sent = [];
    printfulOrder = null;
    printfulDown = true;
    refuse = { start: "order-email-cs", answer: () => new Response("busy", { status: 503 }), times };
    assert.equal((await deliver()).status, 500);
    assert.equal(printfulOrder, null);
    printfulDown = false;
    assert.equal((await deliver({ hoursAgo: 1 })).status, 200);
    assert.deepEqual(printfulOrder, { id: 77, status: "draft" });
    assert.equal(buyerEmails().length, 1);
    assert.equal(sent.filter((email) => email.key.startsWith("printful-recovered")).length, 1, "and the owner hears it got through");
  }
});

test("every email to the owner is sent before the buyer's is tried, whatever happened with Printful", async () => {
  printfulDown = true;
  await deliver();
  assert.deepEqual(emailCalls(), ["order-alert", "order-email"], "Printful is being retried");
  redis.delete(`once:order-email:${order.session.id}`);
  calls = [];
  await deliver({ hoursAgo: 7 });
  assert.deepEqual(emailCalls(), ["printful-gave-up", "order-email"], "Printful never took it");
});

test("with the email service down altogether, Stripe retries and both emails go out once it is back", async () => {
  refuse = { start: "order-", answer: () => { throw new TypeError("fetch failed"); }, times: 3 };
  assert.equal((await deliver()).status, 500);
  assert.deepEqual(printfulOrder, { id: 77, status: "draft" });
  assert.equal(sent.length, 0);
  assert.equal((await deliver({ hoursAgo: 1 })).status, 200);
  assert.equal(buyerEmails().length, 1);
  assert.equal(ownerAlerts().length, 1);
  assert.equal(ownerToldNotSent().length, 0);
  assert.equal(calls.filter((call) => call === "printful POST").length, 1, "and Printful got the order once");
});

test("an order whose amounts can't be read gets no email rather than a wrong one, and the owner is told", async () => {
  order = paidOrder([tee()], { currency: "cad" });
  assert.equal((await deliver({ hoursAgo: 6 })).status, 200);
  assert.equal(buyerEmails().length, 0);
  assert.match(ownerToldNotSent()[0].text, /Why: the shop couldn't read the order's items and amounts\./);
});

test("no email for an order that is unpaid, refunded, cancelled or not the shop's own", async () => {
  for (const [label, session] of Object.entries({
    unpaid: { payment_status: "unpaid" },
    "refunded in full": { payment_intent: payment(MONEY_BACK["refunded in full"]) },
    "refunded in part": { payment_intent: payment(MONEY_BACK["refunded in part"]) },
    disputed: { payment_intent: payment(MONEY_BACK.disputed) },
    cancelled: { payment_intent: { ...payment(), status: "canceled" } },
    "a payment link of the owner's": { metadata: {} },
  })) {
    redis.clear();
    order = paidOrder([tee()], session);
    await deliver();
    assert.equal(buyerEmails().length, 0, label);
    assert.equal(ownerToldNotSent().length, 0, label);
  }
  order = paidOrder([tee()]);
  redis.clear();
  await deliver();
  assert.equal(buyerEmails().length, 1, "the same order, paid");

  // A code brought this one to $0: there is no payment to refund.
  order = paidOrder([tee()], { payment_status: "no_payment_required", payment_intent: null });
  redis.clear();
  sent = [];
  await deliver();
  assert.equal(buyerEmails().length, 1, "a free order");
});

test("no email once the money went back, or may, after the checkout was read, whether Printful has the order or not", async () => {
  for (const [label, charge] of Object.entries(MONEY_BACK)) {
    // Before Printful is asked: the shop stops the order, and its email to the owner says so.
    redis.clear();
    sent = [];
    printfulOrder = null;
    paymentNow = payment(charge);
    assert.equal((await deliver()).status, 200, label);
    assert.equal(printfulOrder, null, label);
    assert.equal(ownerAlerts().length, 1, label);
    assert.equal(buyerEmails().length, 0, label);

    // Between the owner's email and the buyer's, with the order at Printful.
    redis.clear();
    sent = [];
    paymentNow = null;
    refuse = {
      start: "order-alert",
      times: 1,
      answer: () => {
        paymentNow = payment(charge);
        return new Response("{}", { status: 200 });
      },
    };
    assert.equal((await deliver()).status, 200, label);
    assert.deepEqual(printfulOrder, { id: 77, status: "draft" }, label);
    assert.equal(buyerEmails().length, 0, label);

    // It stays unsent if the bank then undoes it and the event comes again: the order is the owner's by now.
    paymentNow = null;
    assert.equal((await deliver({ hoursAgo: 1 })).status, 200, label);
    assert.equal(buyerEmails().length, 0, label);
    assert.equal(ownerToldNotSent().length, 0, label);
  }
});

test("no email when the money goes back while only the buyer's email is being retried", async () => {
  for (const [label, charge] of Object.entries(MONEY_BACK)) {
    redis.clear();
    sent = [];
    paymentNow = null;
    refuse = { start: "order-email-cs", answer: () => new Response("busy", { status: 503 }), times: 2 };
    assert.equal((await deliver()).status, 500, label);
    order = paidOrder([tee()], { payment_intent: payment(charge) });
    assert.equal((await deliver({ hoursAgo: 1 })).status, 200, label);
    assert.equal(buyerEmails().length, 0, label);
    assert.equal(ownerAlerts().length, 1, label);
    assert.equal(ownerToldNotSent().length, 0, label);
    order = paidOrder([tee()]);
  }
});

test("while Stripe can't say whether the payment was refunded, the email waits; after 6 hours the owner is told why", async () => {
  const silence = new Error("Request timed out, sk_live_secret");
  // Stripe goes quiet once the order is at Printful and the owner has their email.
  const quietAfterAlert = () => ({ start: "order-alert", times: 1, answer: () => ((paymentNow = silence), new Response("{}", { status: 200 })) });
  refuse = quietAfterAlert();
  assert.equal((await deliver()).status, 500);
  assert.deepEqual(printfulOrder, { id: 77, status: "draft" });
  assert.equal(emailCalls().join(), "order-alert", "the owner's email went out, and the buyer's wasn't tried");
  paymentNow = null;
  assert.equal((await deliver({ hoursAgo: 1 })).status, 200);
  assert.equal(emailCalls().join(), "order-alert,order-email");

  redis.clear();
  sent = [];
  refuse = quietAfterAlert();
  assert.equal((await deliver()).status, 500);
  assert.equal((await deliver({ hoursAgo: 7 })).status, 200);
  assert.equal(buyerEmails().length, 0);
  assert.equal(ownerToldNotSent().length, 1);
  assert.match(ownerToldNotSent()[0].text, /Why: Stripe didn't answer when the shop asked whether this payment had been refunded/);
  assert.doesNotMatch(ownerToldNotSent()[0].text, /sk_live/);
});

test("the logs name the order and never the buyer, sent or not", async () => {
  for (const times of [0, 2]) {
    redis.clear();
    refuse = { start: "order-email", answer: () => new Response("Invalid `to` field: priya@example.com", { status: 422 }), times };
    order = paidOrder([tee()], {}, { giftNote: "Happy birthday Maya!" });
    const { log } = await deliver();
    assert.match(log, /Order email/);
    for (const secret of ["priya", "Priya", "Maya", "Garnet", "80205", "birthday"]) assert.ok(!log.includes(secret), `the log holds ${secret}`);
  }
});

test("an order of downloads alone gets one email, the download's, with what was paid; a mixed order gets both", async () => {
  process.env.PRINT_FILES_GITHUB_TOKEN = "archive_test";
  // The webhook's look at the key asks GitHub; any answer will do.
  const outside = globalThis.fetch;
  const restore = mock.method(globalThis, "fetch", async (url: string | URL, init?: RequestInit) =>
    String(url).startsWith("https://api.github.com/") ? new Response("{}", { status: 200 }) : outside(url, init)
  );
  try {
    order = paidOrder([download(DOWNLOAD_VARIANT)], { collected_information: null, total_details: { amount_shipping: 0, amount_tax: 0, amount_discount: 0 }, amount_total: 1000 });
    await deliver();
    assert.equal(buyerEmails().length, 0);
    const [email] = sent.filter((item) => item.key.startsWith("download-email-"));
    for (const body of [email.text, email.html]) {
      assert.match(body, /1 × Test Desk Download: \$10\.00/);
      assert.match(body, /Total, in US dollars: \$10\.00/);
    }

    redis.clear();
    sent = [];
    order = paidOrder([tee(), download(DOWNLOAD_VARIANT)]);
    await deliver();
    assert.match(sent.find((item) => item.key.startsWith("download-email-"))?.text ?? "", /The rest of your order is printed for you, and has its own email/);
    assert.match(buyerEmails()[0].text, /Your download, Test Desk Download, comes in its own email\./);

    // Refunded before Stripe's retry: neither email.
    redis.clear();
    sent = [];
    order = paidOrder([tee(), download(DOWNLOAD_VARIANT)], { payment_intent: payment(MONEY_BACK["refunded in full"]) });
    await deliver();
    assert.deepEqual(sent.map((item) => item.key.replace(/-cs_.*/, "")), ["order-alert"]);
  } finally {
    restore.mock.restore();
  }
});

/* ------------------------------------------------------------------ what it says */

test("one tee: the item with color, size and price, shipping, the total, the address, the time and whom to ask", () => {
  const { subject, text } = orderEmailFor(paidOrder([tee()], { customer_details: { name: "Maya Collins", email: "maya@example.com" } }));
  assert.equal(subject, "Your A-OK order");
  assert.equal(
    text,
    `Thanks for your A-OK order. This is what we have:

1 × ${getProductByHandle("a-ok-world-model-tee")?.title}, Red, size M: $30.00
Shipping: $9.99
Total, in US dollars: $39.99

WHERE IT'S GOING

Maya Collins
77 Garnet Ave
Denver, CO 80205
United States

WHAT HAPPENS NEXT

We place your order with our print partner within 1-2 business days; from then, delivery takes about 7-10 business days in the US. In all, allow up to 12 business days in the US. Business days are Monday to Friday, not counting public holidays.

When it ships, we email you the tracking details.

If you get a receipt from The APES ON KEYS Collective, that's us. Stripe, which takes our payments, sends it.

GOOD TO KNOW

Each piece is made for you, so we don't change or cancel an order once it's paid, except as our Return Policy allows.

If anything goes wrong with your order, see our Return Policy: https://a-ok.ai/returns

Questions? Reply to this email, or write to info@a-ok.ai from the address you ordered with. No order number needed.

A-OK
Order ID: J0k1L2m3N4o5`
  );
});

test("the HTML email says what the text one does", () => {
  const { text, html } = orderEmailFor(paidOrder([tee(), line("a-ok-cap", "Black", "", 2, 6400)], {}, { giftNote: "Happy birthday Maya!" }));
  const words = html.replace(/<[^>]*>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").toLowerCase();
  assert.match(html, /<a href="https:\/\/a-ok\.ai\/gift\/cs_test_\w+"[^>]*>Print a gift note<\/a>/);
  for (const part of text.replace(/(Print a gift note): \S+/, "$1").split("\n").filter(Boolean)) {
    for (const piece of part.split(/: (?=\$|free)|, (?=red|black)/i)) assert.ok(words.includes(piece.toLowerCase()), piece);
  }
});

test("a gift: the note as typed, who gets our emails, and nobody greeted by the other person's name", () => {
  const gift = orderEmailFor(paidOrder([tee()], {}, { giftNote: "Happy birthday Maya! <3 see https://example.com/x" }));
  assert.match(gift.text, /We email only you about this order\./);
  assert.match(gift.text, /“Happy birthday Maya! <3 see https:\/\/example\.com\/x”/);
  assert.match(gift.text, /on the packing slip, which shows no prices\. They can't if they make your order at one of their backup sites, so you can also print a note/);
  assert.match(gift.text, /https:\/\/a-ok\.ai\/gift\/cs_test_/);
  assert.doesNotMatch(gift.text, /(Hi|Hello|Dear|Thanks,?) (Maya|Priya)/);
  // The buyer's own words are never markup or a link.
  assert.match(gift.html, /Maya! &lt;3 see https:\/\/example\.com\/x”/);
  assert.doesNotMatch(gift.html, /href="https:\/\/example\.com/);
  // Only a US order's slip is known to show no prices.
  const abroad = orderEmailFor(paidOrder([tee()], { collected_information: { shipping_details: TORONTO } }, { giftNote: "Happy birthday" }));
  assert.match(abroad.text, /on the packing slip\. They can't if/);
  assert.doesNotMatch(abroad.text, /no prices/);
  // Sent to somebody else without a note: the same line, and nothing about a note.
  const quiet = orderEmailFor(paidOrder([tee()]));
  assert.match(quiet.text, /We email only you about this order\./);
  assert.doesNotMatch(quiet.text, /gift/i);
});

test("a hostile name or address stays text", () => {
  const { html } = orderEmailFor(
    paidOrder([tee()], { collected_information: { shipping_details: { name: '<img src=x onerror="a()">', address: { ...DENVER.address, line1: "<b>1</b> & Co" } } } })
  );
  assert.doesNotMatch(html, /<img|<b>/);
  assert.match(html, /&lt;b&gt;1&lt;\/b&gt; &amp; Co/);
});

test("two sizes of one tee are told apart, and Canada reads its own time", () => {
  const { text } = orderEmailFor(
    paidOrder([line("a-ok-world-model-tee", "Red", "S", 1, 3000), line("a-ok-world-model-tee", "Red", "M", 1, 3000)], { collected_information: { shipping_details: TORONTO } })
  );
  assert.match(text, /Red, size S: \$30\.00\n1 × .*Red, size M: \$30\.00\nShipping: Free\nTotal, in US dollars: \$60\.00/);
  assert.match(text, /Toronto, ON M5V 2T6\nCanada/);
  assert.match(text, /In all, allow up to 11 business days in Canada\./);
  assert.doesNotMatch(text, /in the US\b/);
});

test("a free order promises no Stripe receipt; a code's saving and express read as on the thank-you page", () => {
  const free = orderEmailFor(
    paidOrder([line("a-ok-world-model-tee", "Red", "M", 1, 0)], {
      payment_status: "no_payment_required",
      amount_total: 0,
      total_details: { amount_shipping: 0, amount_tax: 0, amount_discount: 3000 },
    })
  );
  assert.match(free.text, /Total, in US dollars: \$0\.00\n\nYour code saved you \$30\.00/);
  assert.doesNotMatch(free.text, /Stripe|receipt/);

  const express = orderEmailFor(
    paidOrder([tee()], {
      amount_total: 4299,
      total_details: { amount_shipping: 1299, amount_tax: 0, amount_discount: 0 },
      shipping_cost: { shipping_rate: { display_name: "Express (US addresses only)", metadata: {} } },
    })
  );
  assert.match(express.text, /Express shipping: \$12\.99/);
  assert.match(express.text, /With express, .*In all, allow up to 10 business days\./);
});

test("tees priced in pairs: the email says why two cost less than twice a third, and only then", () => {
  const three = [line("a-ok-world-model-tee", "Red", "M", 2, 5400), line("a-ok-world-model-tee", "Red", "M", 1, 3000)];
  const pairs = orderEmailFor(paidOrder(three, { metadata: { source: "a-ok-shop-catalog", set_items: "2" } }));
  assert.match(
    pairs.text,
    /Total, in US dollars: \$84\.00\n\nTees bought in pairs, or a tee with the cap, cost 10% less each\. That's already in the prices above\./
  );
  assert.doesNotMatch(orderEmailFor(paidOrder([tee()])).text, /pairs/);
});

test("the email fixes no text color, which a mail app's dark mode could leave dark on dark", () => {
  const { html } = orderEmailFor(paidOrder([tee()], {}, { giftNote: "Happy birthday" }));
  assert.doesNotMatch(html.replace(/color: inherit/g, ""), /[^-]color:/);
});

test("the monthly deal, made for a buyer too, gets the same email", async () => {
  const variantId = monthlyDealVariantId("M", MONTHLY_DEAL.colors[0]);
  assert.equal(findCatalogVariant(variantId), null);
  order = paidOrder(
    [{ ...tee(), description: "Deal", price: { product: { id: "prod_d", metadata: { variantId, size: "M", color: MONTHLY_DEAL.colors[0] } } } } as unknown as Stripe.LineItem],
    { metadata: { source: "monthly-deals" } }
  );
  await deliver();
  assert.ok(buyerEmails()[0].text.includes(`1 × ${MONTHLY_DEAL.title}, ${MONTHLY_DEAL.colors[0]}, size M: $30.00`));
});
