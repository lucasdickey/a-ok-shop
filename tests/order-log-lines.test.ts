import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import Stripe from "stripe";
import { NextRequest } from "next/server";
import { getProductByHandle } from "../app/lib/catalog";
import { GIFT_MESSAGE_FIELD_KEY } from "../app/lib/gift-message";
import type { PrintfulOrderRequest } from "../app/lib/printful";
import { orderTextForLog } from "../app/lib/log-safe";
import { getStripeClient } from "../app/lib/stripe-client";
import { draftAsShown, type Shown } from "./support/draft-as-shown";
import { paidAtStripe, standInPayment } from "./support/good-payment";

/*
 * What an order's log lines say when Printful, Stripe or Resend refuses it and repeats the order back: the reason, with
 * the shared masking (app/lib/log-safe.ts). The owner's email keeps the reason whole.
 *
 * The real webhook runs here, with a made-up buyer, Stripe, Printful, Resend and Redis: nothing leaves the test.
 */

const redisData = new Map<string, string>();

/** The few Redis commands the shop's run-once steps, locks and notes use. */
class FakeRedis {
  async get(key: string) {
    return redisData.get(key) ?? null;
  }
  async set(key: string, value: string, ...options: unknown[]) {
    if (options.includes("NX") && redisData.has(key)) return null;
    redisData.set(key, value);
    return "OK";
  }
  async del(key: string) {
    return Number(redisData.delete(key));
  }
}

// @types/node 20 doesn't describe mock.module yet (Node 22.3+, --experimental-test-module-mocks).
const mockModule = (mock as unknown as {
  module(specifier: string, options: { defaultExport?: unknown }): void;
}).module.bind(mock);
mockModule("ioredis", { defaultExport: FakeRedis });
// Loaded now, as mock.restoreAll() undoes the stand-in above for anything loaded after the first test.
const webhook = import("../app/api/stripe/webhook/route");

const TEE = "a-ok-key-rotation-tee";
const variant = getProductByHandle(TEE)!.variants.edges.find(({ node }) => node.title === "Red / M")!.node;
const PAYMENT = "pi_3LogLines";
const WEBHOOK_SECRET = "whsec_test_log_lines";

const BUYER = {
  name: "Ada Q. Buyer",
  phone: "+1 503-555-0123",
  address: { line1: "742 Evergreen Terrace", line2: "Apt 5B", city: "Portland", state: "OR", postal_code: "97201", country: "US" },
};
const EMAIL = "ada@example.com";
/** The order as a refusal repeats it, each detail as sent. */
const REPEATED = `${BUYER.name}, ${BUYER.address.line1}, ${BUYER.address.line2}, ${BUYER.address.city}, OR 97201, ${BUYER.phone}, ${EMAIL}`;
const DETAILS = /Ada|Buyer|742|Evergreen|Terrace|5B|Portland|\bOR\b|97201|555|0123|example\.com/;

const savedEnv = { ...process.env };
const savedFetch = globalThis.fetch;
/** Printful's refusal of a call, by its path, or null when it does as asked. */
let refuses: (path: string) => Response | null;
/** Resend's refusal of an email to the owner, or null when it sends it. */
let ownerMailRefused: ((email: { text: string }) => Response) | null;
let atPrintful: Shown | null;
let ownerEmails: string[];
let logs: string[];

const refusal = (status: number, message: string) => Response.json({ code: status, result: message, error: { message } }, { status });

beforeEach(() => {
  Object.assign(process.env, {
    STRIPE_SECRET_KEY: "sk_test_log_lines",
    STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    RESEND_API_KEY: "re_test_log_lines",
    ORDER_NOTIFICATION_EMAIL: "owner@example.org",
    REDIS_URL: "redis://test.invalid",
    PRINTFUL_API_TOKEN: "test-printful-token",
    PRINTFUL_AUTO_CONFIRM: "true",
    PRINTFUL_FILE_BASE_URL: "https://files.example.org",
  });
  for (const name of ["STRIPE_WEBHOOK_SECRET_1", "STRIPE_WEBHOOK_SECRET_2", "PRINT_FILES_GITHUB_TOKEN", "PRINTFUL_STORE_ID"]) {
    delete process.env[name];
  }
  redisData.clear();
  standInPayment();
  refuses = () => null;
  ownerMailRefused = null;
  atPrintful = null;
  ownerEmails = [];
  logs = [];
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    mock.method(console, method, (...args: unknown[]) => void logs.push(args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" ")));
  }
  globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (url.host === "api.printful.com") return printful(url, init);
    assert.equal(url.href, "https://api.resend.com/emails", "only the made-up Printful and Resend are called");
    const email = JSON.parse(String(init.body));
    if (email.to !== EMAIL) {
      if (ownerMailRefused) return ownerMailRefused(email);
      ownerEmails.push(email.text);
    }
    return Response.json({ id: "email_1" });
  }) as typeof fetch;
});

afterEach(() => {
  process.env = { ...savedEnv };
  globalThis.fetch = savedFetch;
  mock.restoreAll();
});

function printful(url: URL, init: RequestInit): Response {
  const refused = refuses(url.pathname);
  if (refused) return refused;
  if (init.method === "POST" && url.pathname === "/orders") {
    atPrintful = draftAsShown(JSON.parse(String(init.body)) as PrintfulOrderRequest, 1000);
  }
  return Response.json({ result: atPrintful ?? "Not Found" }, { status: atPrintful ? 200 : 404 });
}

/** Stripe delivers an agent's paid order. Gives the webhook's status. */
async function deliver(buyer = BUYER): Promise<number> {
  const payment = {
    id: PAYMENT,
    object: "payment_intent",
    amount: 3600,
    currency: "usd",
    created: Math.floor(Date.now() / 1000),
    livemode: true,
    metadata: {
      source: "mpp-agent",
      customerEmail: EMAIL,
      items: JSON.stringify([{ handle: TEE, variantId: variant.id, quantity: 1, size: "M" }]),
    },
    shipping: buyer,
  };
  paidAtStripe(payment);
  return deliverEvent("payment_intent.succeeded", payment);
}

const GIFT_NOTE = "Happy birthday from Bo";

/** Stripe delivers a shopper's paid checkout: the buyer pays, and it ships to Ada with a note. Gives the webhook's status. */
async function deliverGift(): Promise<number> {
  paidAtStripe({ id: PAYMENT, object: "payment_intent", amount: 3600 });
  const session = {
    id: "cs_live_LogLines",
    object: "checkout.session",
    created: Math.floor(Date.now() / 1000),
    livemode: true,
    payment_status: "paid",
    payment_intent: PAYMENT,
    metadata: { source: "a-ok-shop-catalog" },
    customer_details: { name: "Grace Payer", email: EMAIL, phone: BUYER.phone },
    collected_information: { shipping_details: { name: BUYER.name, address: BUYER.address } },
    custom_fields: [{ key: GIFT_MESSAGE_FIELD_KEY, type: "text", text: { value: GIFT_NOTE } }],
    amount_subtotal: 3000,
    amount_total: 3600,
    total_details: { amount_shipping: 600, amount_tax: 0 },
  };
  const metadata = { variantId: variant.id, size: "M", color: "Red", sku: variant.sku };
  const line = { id: "li_1", description: "A-OK Key Rotation Tee", quantity: 1, amount_total: 3000, price: { product: { id: "prod_1", metadata } } };
  Object.assign(getStripeClient()!.checkout.sessions, { retrieve: async () => session, listLineItems: async () => ({ data: [line], has_more: false }) });
  return deliverEvent("checkout.session.completed", session);
}

async function deliverEvent(type: string, object: object): Promise<number> {
  const payload = JSON.stringify({ id: "evt_log_lines", object: "event", type, created: Math.floor(Date.now() / 1000), data: { object } });
  const { POST } = await webhook;
  const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
  const response = await POST(
    new NextRequest("https://a-ok.ai/api/stripe/webhook", { method: "POST", body: payload, headers: { "stripe-signature": signature } })
  );
  return response.status;
}

const line = (start: string) => logs.find((text) => text.startsWith(start)) ?? assert.fail(`no line "${start}…" in:\n${logs.join("\n")}`);
const MASKED = "[name], [address], [address], [address], [address] [address], [phone], [email]";

function assertOnlyMasked() {
  // Node starts its own warnings with this process's number, which can hold "742" or "555" by chance.
  for (const text of logs) assert.doesNotMatch(text.replace(`(node:${process.pid})`, "(node)"), DETAILS);
}

describe("an order's log lines give the reason with the shared masking, and the owner's email gives it whole", () => {
  it("Printful refuses to make the draft", async () => {
    refuses = (path) => (path === "/orders" ? refusal(400, `Recipient ${REPEATED} isn't complete`) : null);
    assert.equal(await deliver(), 200);
    assert.equal(line("Printful for"), `Printful for ${PAYMENT}: failed: Printful POST /orders: 400 Recipient ${MASKED} isn't complete`);
    assertOnlyMasked();
    assert.equal(ownerEmails.length, 1);
    assert.ok(ownerEmails[0].includes(`Printful POST /orders: 400 Recipient ${REPEATED} isn't complete`), ownerEmails[0]);
  });

  it("Printful can't make the draft now, so Stripe is to deliver the order again", async () => {
    refuses = (path) => (path === "/orders" ? refusal(503, `Try ${REPEATED} later`) : null);
    assert.equal(await deliver(), 500);
    assert.equal(line("Printful for"), `Printful for ${PAYMENT}: failed (will retry): Printful POST /orders: 503 Try ${MASKED} later`);
    assert.ok(line("Webhook handler failed").includes(`Printful order for ${PAYMENT} not made yet, Stripe will retry: Printful POST /orders: 503 Try ${MASKED} later`));
    assertOnlyMasked();
    assert.ok(ownerEmails[0].includes(`503 Try ${REPEATED} later`), ownerEmails[0]);
  });

  it("Printful refuses to confirm the draft, or gives no clear answer", async () => {
    // The shop's own look hides an email address before anyone reads the reason.
    const told = REPEATED.replace(EMAIL, "[email]");
    for (const [status, start] of [[400, "left to the owner: Printful refused to confirm it"], [503, "looked at again later: Printful gave no clear answer when the shop confirmed it"]] as const) {
      redisData.clear();
      atPrintful = null;
      ownerEmails = [];
      logs = [];
      refuses = (path) => (path.endsWith("/confirm") ? refusal(status, `Recipient ${REPEATED} isn't complete`) : null);
      assert.equal(await deliver(), 200);
      assert.equal(line("Printful for"), `Printful for ${PAYMENT}: order #1000 (draft), ${start}: Printful POST /orders/1000/confirm: ${status} Recipient ${MASKED} isn't complete`);
      assertOnlyMasked();
      assert.ok(ownerEmails[0].includes(`${status} Recipient ${told} isn't complete`), ownerEmails[0]);
    }
  });

  it("a name with many signs between its words", async () => {
    const name = `Ada${"%20".repeat(28)}Buyer`;
    refuses = (path) => (path === "/orders" ? refusal(400, `Recipient ${REPEATED.replace(BUYER.name, name)} isn't complete`) : null);
    const start = performance.now();
    assert.equal(await deliver({ ...BUYER, name }), 200);
    const took = performance.now() - start;
    assert.equal(line("Printful for"), `Printful for ${PAYMENT}: failed: Printful POST /orders: 400 Recipient ${MASKED} isn't complete`);
    assertOnlyMasked();
    assert.ok(ownerEmails[0].includes(name), ownerEmails[0]);
    assert.ok(took < 2000, `took ${Math.round(took)} ms`);
  });

  it("Resend refuses the owner's email and quotes it", async () => {
    ownerMailRefused = ({ text }) => Response.json({ message: `Can't send: ${text}` }, { status: 422 });
    assert.equal(await deliver(), 500);
    assert.match(line("Webhook handler failed"), /Resend owner email failed: 422 .*Can't send: .*\[name\].*\[address\]/);
    assertOnlyMasked();
  });

  it("a shopper's gift: the payer, the one it goes to and the note", async () => {
    const repeated = `${REPEATED}, paid by Grace Payer, note: ${GIFT_NOTE}`;
    refuses = (path) => (path === "/orders" ? refusal(400, `Recipient ${repeated}`) : null);
    assert.equal(await deliverGift(), 200);
    assert.equal(line("Printful for"), `Printful for cs_live_LogLines: failed: Printful POST /orders: 400 Recipient ${MASKED}, paid by [name], note: [gift note]`);
    assertOnlyMasked();
    assert.ok(ownerEmails[0].includes(`400 Recipient ${REPEATED}, paid by Grace Payer, note: [gift note]`), ownerEmails[0]);

    redisData.clear();
    logs = [];
    ownerMailRefused = ({ text }) => Response.json({ message: `Can't send: ${text}` }, { status: 422 });
    assert.equal(await deliverGift(), 500);
    assert.match(line("Webhook handler failed"), /Resend owner email failed: 422 .*\[gift note\]/);
    assertOnlyMasked();
    for (const text of logs) assert.doesNotMatch(text, /Grace|Payer|birthday/);
  });
});

describe("orderTextForLog", () => {
  it("masks a detail beside an escape of JSON's or HTML's", () => {
    const buyer = { shippingName: "Ada O'Neil", shippingAddress: BUYER.address };
    assert.equal(orderTextForLog(String.raw`{"to":"\nAda O'Neil\n742 Evergreen Terrace\tPortland"}`, buyer), '{"to":" [name] [address] [address]"}');
    assert.equal(orderTextForLog(String.raw`503-555-0123\n${EMAIL}\nAda`, { ...buyer, customerPhone: BUYER.phone }), "[phone] [email] [name]");
    assert.equal(orderTextForLog("<p>Ada O&#39;Neil</p>, or O&#39;Neil&nbsp;Ada", buyer), "<p>[name]</p>, or [name] [name]");
  });

  it("masks a detail with such an escape in it", () => {
    const buyer = { shippingName: "Ada O&#39;Neil", shippingAddress: { ...BUYER.address, line1: String.raw`742 Evergreen\nTerrace` } };
    const said = `${buyer.shippingName}, ${buyer.shippingAddress.line1}`;
    for (const written of [said, JSON.stringify(said), said.replace(/&/g, "&amp;"), "Ada O'Neil, 742 Evergreen Terrace"]) {
      assert.doesNotMatch(orderTextForLog(`Recipient ${written} isn't complete`, buyer), /Ada|O\b|Neil|742|Evergreen/);
    }
    assert.equal(orderTextForLog("to ada&amp;#39;neil or ada'neil", { shippingName: "ada&#39;neil" }), "to [name] or [name]");
  });

  it("masks a detail with a sign written for a link in it, however the text writes it", () => {
    const name = "Ada%20Q%20%20Buyer Jr";
    const coded = [name, encodeURIComponent(name), name.replace(" ", "%20"), name.replace(" ", "+")];
    for (const written of [...coded, name.toUpperCase(), name.replace(/%/g, " %")]) {
      assert.equal(orderTextForLog(`Recipient ${written}, isn't complete`, { shippingName: name }), "Recipient [name], isn't complete");
    }
    const line1 = "Unit  20 Evergreen Terrace";
    for (const written of [line1, encodeURIComponent(line1), line1.replace("  ", "%20 ")]) {
      assert.equal(orderTextForLog(`Address ${written}, isn't complete`, { shippingAddress: { line1 } }), "Address [address], isn't complete");
    }
  });

  it("masks a detail of two words only as whole words", () => {
    const text = "Renew York, New Yorkers, new  york, New York";
    assert.equal(orderTextForLog(text, { shippingAddress: { city: "New York" } }), "Renew York, New Yorkers, [address], [address]");
  });

  it("leaves out a text that can't be masked, and stops nothing", () => {
    const buyer = {
      get shippingName(): string {
        throw new Error(BUYER.name);
      },
    };
    assert.equal(orderTextForLog(`Recipient ${REPEATED}`, buyer), "[text left out: it couldn't be masked]");
  });
});
