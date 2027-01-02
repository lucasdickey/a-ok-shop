import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Stripe from "stripe";
import { NextRequest } from "next/server";
import { getProductByHandle } from "../app/lib/catalog";
import { addWorkingDays, isPublicHoliday } from "../app/lib/business-days";
import { planPrintfulOrder, printfulSettings, type FulfilmentOrder } from "../app/lib/printful";
import { giveNewPrintFile } from "./support/new-print-file";
import { draftAsShown, type Shown } from "./support/draft-as-shown";

/*
 * The daily reminder of paid orders still waiting for the owner (app/lib/waiting-orders.ts), run whole
 * with a made-up Stripe, Printful, Resend and Redis: nothing leaves the test. A run of the reminder fails
 * the test if it changes anything at Stripe or Printful. The hand-off tests run the real Stripe webhook too.
 */

const redisData = new Map<string, string>();
let redisDown = false;
/** Redis takes every command and never answers. */
let redisHangs = false;

class FakeRedis {
  private async check() {
    if (redisDown) throw new Error("Redis is down");
    if (redisHangs) await never();
  }
  async get(key: string) {
    await this.check();
    return redisData.get(key) ?? null;
  }
  async set(key: string, value: string, ...options: unknown[]) {
    await this.check();
    if (options.includes("NX") && redisData.has(key)) return null;
    redisData.set(key, value);
    return "OK";
  }
  async del(key: string) {
    return Number(redisData.delete(key));
  }
  async incr(key: string) {
    await this.check();
    const count = Number(redisData.get(key) ?? 0) + 1;
    redisData.set(key, String(count));
    return count;
  }
  async decr(key: string) {
    const count = Number(redisData.get(key) ?? 0) - 1;
    redisData.set(key, String(count));
    return count;
  }
  async expire() {
    return 1;
  }
}

// @types/node 20 doesn't describe mock.module yet (Node 22.3+, --experimental-test-module-mocks).
const mockModule = (mock as unknown as {
  module(specifier: string, options: { defaultExport?: unknown; namedExports?: Record<string, unknown> }): void;
}).module.bind(mock);
mockModule("ioredis", { defaultExport: FakeRedis });
const madeUpStripe = () => new Stripe("sk_test_waiting", { httpClient: Stripe.createFetchHttpClient(stripeFetch as typeof fetch) });
mockModule("@/app/lib/stripe-client", { namedExports: { getStripeClient: () => (process.env.STRIPE_SECRET_KEY ? madeUpStripe() : null) } });
// Loaded now, as mock.restoreAll() undoes the stand-ins above for anything loaded after the first test.
const webhook = import("../app/api/stripe/webhook/route");
const reminder = import("../app/lib/waiting-orders");

const never = () => new Promise<never>(() => {});
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const tee = getProductByHandle("a-ok-key-rotation-tee")!.variants.edges.find(({ node }) => node.title === "Red / M")!.node;
const cap = getProductByHandle("a-ok-cap")!.variants.edges[0].node;
const sweatshirt = getProductByHandle("a-ok-blueprint-sweatshirt")!.variants.edges.find(({ node }) => node.title === "Team Royal / L")!.node;
const sticker = getProductByHandle("a-ok-machine-payable-sticker", { includeArchived: true })!.variants.edges[0].node;

type MadeUpOrder = {
  /** When Printful made its order. */
  made?: string;
  id: string;
  /** When it was paid, in the shop's time zone unless it says otherwise. */
  paid: string;
  /** Printful's status for it; none when Printful has no such order. */
  printful?: string;
  url?: string;
  country?: string;
  express?: boolean;
  refunded?: number;
  disputed?: boolean;
  livemode?: boolean;
  source?: string;
  digital?: boolean;
  /** The cap or the sweatshirt, beside the tee or instead of it. Their print sizes are on record, unless a test takes them away (giveNewPrintFile). */
  unsized?: typeof cap;
  withTee?: boolean;
  unpaid?: boolean;
  /** An agent's order: a payment with no Checkout Session. */
  agent?: boolean;
};

let orders: MadeUpOrder[];
/** Orders in Printful that the shop never sent, listed before the shop's own. */
let otherPrintfulOrders: number;
/** Orders at Printful that carry a payment's number too, listed after the shop's own. */
let morePrintfulOrders: Array<{ id: number; external_id: string; status: string }>;
let printfulAnswer: (() => Response) | null;
/** Orders made at Printful, by external id. Only the webhook may make one. */
let created: string[];
/** Waited for before a service answers: gets the call's path, with its query. */
let slowStripe: (path: string) => Promise<void>;
let slowPrintful: (path: string, method: string) => Promise<void>;
let slowResend: () => Promise<void>;
/** Orders on one page of Stripe's lists. */
let pageSize: number;
let stripeDown: boolean;
let emails: Array<{ to: string[]; from: string; subject: string; text: string; html: string }>;
let resendKeys: Set<string>;
let resendAnswer: (() => Response) | null;
let printfulCalls: string[];
/** Printful's answer when the daily run asks whether it takes the shop's key, and how often it was asked. */
let keyAnswer: () => Response | Promise<Response>;
let keyLooks: number;
/** Printful's refusal of a confirm, with the status the order then has. Null: it confirms. */
let confirmRefused: { message: string; status: string } | null;
/** How a draft reads when it is looked at alone, spoiled by a test. Without it, no draft may be. */
let spoilDraft: ((draft: Shown) => void) | null;
let logs: string[];

const seconds = (when: string) => Math.floor(Date.parse(when) / 1000);
const paymentOf = (order: MadeUpOrder) => ({
  id: `pi_${order.id}`,
  object: "payment_intent",
  status: "succeeded",
  created: seconds(order.paid),
  amount: 3000,
  livemode: order.livemode ?? true,
  latest_charge: { id: `ch_${order.id}`, object: "charge", amount: 3000, amount_refunded: order.refunded ?? 0, refunded: order.refunded === 3000, disputed: order.disputed ?? false, receipt_email: "ada@example.com" },
  shipping: order.agent ? { name: "Ada Buyer", address: addressOf(order) } : null,
  metadata: order.agent
    ? {
        source: "mpp-agent",
        customerEmail: "ada@example.com",
        items: JSON.stringify([{ handle: "a-ok-key-rotation-tee", variantId: tee.id, size: "M", quantity: 1 }]),
      }
    : {},
});
const addressOf = (order: MadeUpOrder) => ({
  line1: "1 Main St", line2: null, city: "Portland", state: "OR", postal_code: "97201", country: order.country ?? "US",
});

const list = (url: URL, all: Array<{ id: string }>) => {
  const after = url.searchParams.get("starting_after");
  const from = after ? all.findIndex(({ id }) => id === after) + 1 : 0;
  const data = all.slice(from, from + pageSize);
  return Response.json({ object: "list", url: url.pathname, data, has_more: from + pageSize < all.length });
};

async function stripeFetch(input: string | URL | Request, init: RequestInit = {}): Promise<Response> {
  const url = new URL(String(input));
  assert.equal(init.method, "GET", "Stripe is only read");
  await slowStripe(url.pathname);
  if (stripeDown) return Response.json({ error: { message: "No such key for ada@example.com" } }, { status: 401 });
  const lines = /^\/v1\/checkout\/sessions\/cs_(\w+)\/line_items$/.exec(url.pathname);
  if (lines) {
    const order = orders.find(({ id }) => id === lines[1])!;
    const variant = order.digital ? sticker : tee;
    const metadata = variant === tee ? { size: "M", color: "Red", variantId: tee.id, sku: tee.sku } : { variantId: sticker.id };
    return Response.json({
      object: "list",
      has_more: false,
      data: [
        ...(order.unsized && !order.withTee ? [] : [{ id: "li_1", description: "A-OK Key Rotation Tee - Red / M", quantity: 1, amount_total: 3000, price: { product: { id: "prod_1", metadata } } }]),
        ...(order.unsized ? [{ id: "li_2", description: "No size yet", quantity: 1, amount_total: 3000, price: { product: { id: "prod_2", metadata: { ...(order.unsized === sweatshirt && { size: "L", color: "Team Royal" }), variantId: order.unsized.id, sku: order.unsized.sku } } } }] : []),
      ],
    });
  }
  const one = orders.find(({ id }) => url.pathname === `/v1/checkout/sessions/cs_${id}`);
  if (one) return Response.json(sessionOf(one));
  const paid = orders.find(({ id }) => url.pathname === `/v1/payment_intents/pi_${id}`);
  if (paid) return Response.json(paymentOf(paid));
  const since = Number(url.searchParams.get("created[gte]"));
  assert.ok(since > 0, "Stripe is asked for recent orders only");
  const recent = orders.filter((order) => seconds(order.paid) >= since);
  if (url.pathname === "/v1/payment_intents") return list(url, recent.map(paymentOf));
  assert.equal(url.pathname, "/v1/checkout/sessions");
  assert.equal(url.searchParams.get("status"), "complete");
  return list(url, recent.filter(({ agent }) => !agent).map(sessionOf));
}

const sessionOf = (order: MadeUpOrder) => ({
  id: `cs_${order.id}`,
  object: "checkout.session",
  created: seconds(order.paid),
  livemode: order.livemode ?? true,
  payment_status: order.unpaid ? "unpaid" : "paid",
  payment_intent: paymentOf(order),
  metadata: { source: order.source ?? "a-ok-shop-catalog" },
  customer_details: { name: "Ada Buyer", email: "ada@example.com" },
  collected_information: { shipping_details: { name: "Ada Buyer", address: addressOf(order) } },
  shipping_cost: order.express ? { shipping_rate: { id: "shr_1", display_name: "Express", metadata: {} } } : null,
  amount_total: 3000,
});

async function printfulFetch(url: URL, init: RequestInit): Promise<Response> {
  const path = `${url.pathname}${url.search}`;
  if (path === "/stores") {
    assert.equal(init.method, "GET", "the look at the key changes nothing");
    assert.equal(new Headers(init.headers).get("Authorization"), `Bearer ${process.env.PRINTFUL_API_TOKEN}`);
    keyLooks++;
    return keyAnswer();
  }
  printfulCalls.push(path);
  await slowPrintful(path, String(init.method));
  if (printfulAnswer) return printfulAnswer();
  const byNumber = /^\/orders\/(9\d{3})(\/confirm)?$/.exec(url.pathname);
  if (byNumber && spoilDraft) {
    // 9500: the one the webhook made last.
    const order = byNumber[1] === "9500" ? orders.find(({ id }) => `pi_${id}` === created.at(-1))! : orders[Number(byNumber[1]) - 9001];
    assert.equal(init.method, byNumber[2] ? "POST" : "GET");
    if (byNumber[2] && confirmRefused) {
      order.printful = confirmRefused.status;
      return Response.json({ error: { message: confirmRefused.message } }, { status: 400 });
    }
    if (byNumber[2]) order.printful = "pending";
    const shown = draftAsShown(requestFor(order), Number(byNumber[1]), order.printful);
    spoilDraft(shown);
    return Response.json({ result: shown });
  }
  if (init.method === "POST") {
    assert.equal(url.pathname, "/orders");
    const { external_id } = JSON.parse(String(init.body)) as { external_id: string };
    created.push(external_id);
    orders = orders.map((order) => (`pi_${order.id}` === external_id ? { ...order, printful: "draft" } : order));
    return Response.json({ result: { id: 9500, external_id, status: "draft" } });
  }
  assert.equal(init.method, "GET");
  const all = [
    ...Array.from({ length: otherPrintfulOrders }, (_, i) => ({ id: i + 1, external_id: null, status: "draft", dashboard_url: undefined as string | undefined })),
    ...orders.flatMap((order, i) =>
      order.printful ? [{ id: 9001 + i, external_id: `pi_${order.id}`, status: order.printful, dashboard_url: order.url, created: order.made && Date.parse(order.made) / 1000 }] : []
    ),
    ...morePrintfulOrders,
  ];
  const one = /^\/orders\/@(.+)$/.exec(url.pathname);
  if (one) {
    const found = all.find(({ external_id }) => external_id === one[1]);
    return Response.json(found ? { result: found } : { result: "Not Found" }, { status: found ? 200 : 404 });
  }
  assert.equal(url.pathname, "/orders");
  const offset = Number(url.searchParams.get("offset"));
  const limit = Number(url.searchParams.get("limit"));
  assert.ok(limit <= 100, "Printful gives 100 orders a page at most");
  return Response.json({ result: all.slice(offset, offset + limit), paging: { total: all.length, offset, limit } });
}

/** What the shop would send Printful for a made-up order. */
function requestFor(order: MadeUpOrder) {
  const plan = planPrintfulOrder(
    {
      sessionId: `cs_${order.id}`,
      paymentIntentId: `pi_${order.id}`,
      livemode: true,
      customerName: "Ada Buyer",
      customerEmail: "ada@example.com",
      shippingName: "Ada Buyer",
      shippingAddress: addressOf(order),
      items: [
        order.unsized
          ? { name: "No size yet", quantity: 1, size: "L", color: "Team Royal", variantId: order.unsized.id, sku: order.unsized.sku ?? "", amountTotal: 3000 }
          : { name: "A-OK Key Rotation Tee - Red / M", quantity: 1, size: "M", color: "Red", variantId: tee.id, sku: tee.sku ?? "", amountTotal: 3000 },
      ],
    } as FulfilmentOrder,
    printfulSettings()
  );
  assert.ok(plan.kind === "order");
  return plan.request;
}

const savedEnv = { ...process.env };
const savedFetch = globalThis.fetch;

beforeEach(() => {
  Object.assign(process.env, {
    RESEND_API_KEY: "re_test",
    ORDER_NOTIFICATION_EMAIL: "owner@example.com",
    REDIS_URL: "redis://test.invalid",
    PRINTFUL_API_TOKEN: "test-printful-token",
    PRINTFUL_FILE_BASE_URL: "https://files.example.com",
  });
  for (const name of ["PRINTFUL_STORE_ID", "PRINTFUL_AUTO_CONFIRM", "STRIPE_SECRET_KEY", "ORDER_EMAIL_FROM", "CRON_SECRET", "VERCEL_ENV"]) delete process.env[name];
  redisData.clear();
  redisDown = false;
  redisHangs = false;
  created = [];
  slowStripe = slowPrintful = slowResend = async () => {};
  // Two at a time, so more than two orders means more than one page.
  pageSize = 2;
  orders = [];
  otherPrintfulOrders = 0;
  morePrintfulOrders = [];
  printfulAnswer = null;
  stripeDown = false;
  emails = [];
  resendKeys = new Set();
  resendAnswer = null;
  printfulCalls = [];
  keyAnswer = () => Response.json({ code: 200, result: [{ id: 1, type: "native", name: "Shop" }] });
  keyLooks = 0;
  spoilDraft = null;
  confirmRefused = null;
  logs = [];
  for (const method of ["log", "warn", "error"] as const) {
    mock.method(console, method, (...args: unknown[]) => void logs.push(args.join(" ")));
  }
  globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (url.host === "api.printful.com") return printfulFetch(url, init);
    assert.equal(url.href, "https://api.resend.com/emails", "only the made-up Printful and Resend are called");
    await slowResend();
    if (resendAnswer) return resendAnswer();
    const key = new Headers(init.headers).get("Idempotency-Key")!;
    if (resendKeys.has(key)) return Response.json({ name: "invalid_idempotent_request" }, { status: 409 });
    resendKeys.add(key);
    emails.push(JSON.parse(String(init.body)));
    return Response.json({ id: "email_1" });
  }) as typeof fetch;
});

afterEach(() => {
  process.env = { ...savedEnv };
  globalThis.fetch = savedFetch;
  mock.restoreAll();
});

/** One daily run at 10 am Eastern on this day. */
async function runOn(day: string) {
  const { remindOwnerOfWaitingOrders } = await reminder;
  const before = emails.length;
  const madeBefore = created.length;
  const outcome = await remindOwnerOfWaitingOrders(new Date(`${day}T10:00:00-05:00`), madeUpStripe());
  assert.equal(created.length, madeBefore, "the reminder makes nothing at Printful");
  const sent = emails.slice(before);
  assert.ok(sent.length <= 1, "one email a day at most");
  assert.equal(outcome.emailed, sent.length === 1);
  for (const email of sent) assert.deepEqual(email.to, ["owner@example.com"], "only the owner is written to");
  return { outcome, email: sent[0] };
}

const DRAFT: MadeUpOrder = { id: "draft1", paid: "2026-12-07T12:00:00-05:00", printful: "draft" }; // a Monday

describe("when the owner is reminded", () => {
  it("nothing paid: no email, and Printful isn't asked", async () => {
    assert.deepEqual((await runOn("2026-12-08")).outcome, { waiting: 0, emailed: false });
    assert.deepEqual(printfulCalls, []);
  });

  it("not on the day it was paid", async () => {
    orders = [DRAFT];
    assert.equal((await runOn("2026-12-07")).email, undefined);
  });

  it("a business day later: the last day, the items and the link", async () => {
    orders = [{ ...DRAFT, url: "https://www.printful.com/dashboard/default/orders/9001" }];
    const { email } = await runOn("2026-12-08");
    assert.equal(email.subject, "Due by Wednesday, December 9: 1 paid A-OK order waiting for you");
    for (const body of [email.text, email.html]) {
      assert.match(body, /Paid Monday, December 7 by Ada Buyer/);
      assert.match(body, /1 × A-OK Key Rotation Tee - Red \/ M/);
      assert.match(body, /Last day to confirm it: Wednesday, December 9\. Then it should still arrive by Wednesday, December 23/);
      assert.match(body, /https:\/\/www\.printful\.com\/dashboard\/default\/orders\/9001/);
      assert.match(body, /https:\/\/dashboard\.stripe\.com\/payments\/pi_draft1/);
      assert.doesNotMatch(body, /ada@example\.com|refund/, "the buyer's text comes only once it is late");
    }
  });

  it("on the last day, and late after it, every day until it's dealt with", async () => {
    orders = [DRAFT];
    assert.match((await runOn("2026-12-09")).email.subject, /^Today is the last day: 1 paid A-OK order /);
    const { email } = await runOn("2026-12-10");
    assert.match(email.subject, /^Late: 1 paid A-OK order /);
    assert.match(email.text, /LATE: the last day to confirm it in time was Wednesday, December 9\. The buyer was told to expect it by Wednesday, December 23\. If you confirm it today, it should arrive by Thursday, December 24\./);
    assert.ok((await runOn("2026-12-11")).email);
    orders = [{ ...DRAFT, printful: "pending" }];
    assert.equal((await runOn("2026-12-12")).email, undefined);
  });

  // The FTC's rule: a first notice, sent before the promised time is up, may count silence as a yes.
  const SILENCE_IS_YES = /if we don't hear from you, we'll take it that you're happy to wait/;
  const SILENCE_IS_NO = /or we don't hear from you, we'll cancel it and refund you in full/;
  const count = (text: string, what: RegExp) => text.split(what).length - 1;

  it("a late order: a text for a first delay, and another in case the buyer already has a later date", async () => {
    orders = [DRAFT];
    const { email } = await runOn("2026-12-10");
    assert.match(email.text, /To: ada@example\.com/);
    assert.match(email.text, /We now expect it to reach you by Thursday, December 24\. /);
    assert.equal(count(email.text, SILENCE_IS_YES), 1);
    const [, second] = email.text.split("Only if you've already given this buyer a later date");
    assert.match(second, SILENCE_IS_NO);
    assert.doesNotMatch(second, SILENCE_IS_YES);
    assert.equal(email.html.match(/href="mailto:ada%40example\.com\?subject=/g)?.length, 2);
  });

  it("once the buyer's time is up, silence is never a yes, for a draft or one being made", async () => {
    for (const printful of ["draft", "inprocess"]) {
      orders = [{ ...DRAFT, printful }]; // promised by Wednesday, December 23
      emails = [];
      resendKeys.clear();
      for (const day of ["2026-12-17", "2026-12-23"]) await runOn(day);
      assert.ok(emails.length > 0);
      for (const { text } of emails) assert.match(text, SILENCE_IS_YES, printful);
      const { email } = await runOn("2026-12-24");
      assert.doesNotMatch(email.text, SILENCE_IS_YES, printful);
      assert.equal(count(email.text, SILENCE_IS_NO), 1);
      // Three business days to answer, then Printful's slowest 10, without the holidays.
      assert.match(email.text, /please reply to this email by Wednesday, December 30\. It should then reach you by Thursday, January 14\./);
      assert.match(email.text, /silence doesn't count as a yes: if they don't agree to wait, refund them in full/);
      assert.doesNotMatch(email.text, /If you confirm it today/);
    }
    orders = [DRAFT];
    assert.match((await runOn("2027-01-06")).email.text, /Get their yes before you confirm it\./);
  });

  it("30 days after payment, a buyer nobody wrote to in time is to be refunded, not asked", async () => {
    const REFUND = /If nobody wrote to them about the delay in time, US rules \(the FTC's\) say to cancel the order and refund them in full, not to ask/;
    for (const printful of ["draft", "inprocess"]) {
      orders = [{ ...DRAFT, printful }]; // paid on December 7
      redisData.clear();
      resendKeys.clear();
      const last = printful === "draft" ? (await runOn("2027-01-06")).email : null;
      if (last) assert.doesNotMatch(last.text, REFUND);
      const { email } = await runOn("2027-01-07");
      assert.match(email.text, REFUND, printful);
      assert.equal(count(email.text, SILENCE_IS_YES), 0);
    }
    orders = [DRAFT];
    assert.match((await runOn("2027-01-20")).email.text, /If you didn't write to them about the delay in time, cancel it and refund them in full\. If you did, get their yes before you confirm it\./);
  });

  it("a text that takes silence for a yes never tells of more than 30 days' delay", () => {
    for (let day = Date.UTC(2026, 11, 1); day < Date.UTC(2028, 11, 31); day += 86_400_000) {
      const promised = new Date(day).toISOString().slice(0, 10);
      // The latest it is offered is on the promised day itself.
      assert.ok(Date.parse(addWorkingDays(promised, 10)) - day <= 30 * 86_400_000, promised);
    }
  });

  it("counts neither the weekend nor a public holiday", async () => {
    // Christmas 2026 is a Friday: paid on Christmas Eve, its two business days are Monday and Tuesday.
    orders = [{ ...DRAFT, paid: "2026-12-24T12:00:00-05:00" }];
    for (const day of ["2026-12-25", "2026-12-26", "2026-12-27"]) assert.equal((await runOn(day)).email, undefined, day);
    assert.match((await runOn("2026-12-28")).email.subject, /^Due by Tuesday, December 29/);
    // Then ten more, without New Year's Day.
    assert.match((await runOn("2026-12-29")).email.text, /should still arrive by Wednesday, January 13/);
  });

  it("goes by the shop's calendar day, not the server's", async () => {
    orders = [{ ...DRAFT, paid: "2026-12-08T02:00:00Z" }]; // 9 pm on Monday in New York
    assert.match((await runOn("2026-12-08")).email.text, /Paid Monday, December 7/);
  });

  it("Canada and express have their own times", async () => {
    orders = [{ ...DRAFT, country: "CA" }];
    assert.match((await runOn("2026-12-08")).email.text, /should still arrive by Wednesday, December 23/);
    orders = [{ ...DRAFT, express: true }];
    const { email } = await runOn("2026-12-09");
    assert.match(email.text, /EXPRESS\. Paid Monday, December 7/);
    assert.match(email.text, /should still arrive by Monday, December 21/);
  });

  it("with automatic orders on, the shop has the day it may take to check a draft", async () => {
    Object.assign(process.env, { PRINTFUL_AUTO_CONFIRM: "true", STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_x" });
    orders = [DRAFT];
    assert.match((await runOn("2026-12-08")).email.text, /Last day to confirm it: today, Tuesday, December 8/);
  });

  it("a second call on the same day sends nothing", async () => {
    orders = [DRAFT];
    assert.ok((await runOn("2026-12-08")).email);
    orders = [DRAFT, { ...DRAFT, id: "draft2" }];
    assert.equal((await runOn("2026-12-08")).email, undefined);
  });
});

describe("the shop's second look at a draft it is to confirm", () => {
  /** As the shop notes it before it makes a draft, and again in each daily run that sees it. */
  const claimed = (id: string, notAskedUntil = DRAFT.paid) => redisData.set(`note:printful-draft-shop:cs_${id}`, String(Date.parse(notAskedUntil)));
  const confirms = () => printfulCalls.filter((path) => path.endsWith("/confirm"));
  /** The day it was paid: too young for a reminder. */
  const SAME_DAY = "2026-12-07";
  beforeEach(() => {
    Object.assign(process.env, { PRINTFUL_AUTO_CONFIRM: "true", STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_x" });
    orders = [{ ...DRAFT }];
    claimed(DRAFT.id);
    spoilDraft = () => {};
  });

  it("confirms one that is right, even on the day it was paid, once, and writes to nobody", async () => {
    assert.equal((await runOn(SAME_DAY)).email, undefined);
    assert.deepEqual(confirms(), ["/orders/9001/confirm"]);
    assert.equal((await runOn("2026-12-08")).email, undefined);
    assert.equal(confirms().length, 1);
  });

  it("two runs at once confirm it once", async () => {
    const { remindOwnerOfWaitingOrders } = await reminder;
    const now = new Date(`${SAME_DAY}T10:00:00-05:00`);
    await Promise.all([remindOwnerOfWaitingOrders(now, madeUpStripe()), remindOwnerOfWaitingOrders(now, madeUpStripe())]);
    assert.equal(confirms().length, 1);
  });

  it("one that is wrong: the owner hears why the same day, and each reminder says so again", async () => {
    spoilDraft = (draft) => void (draft.costs.total = "99.00");
    for (const day of [SAME_DAY, "2026-12-08"]) {
      const { email } = await runOn(day);
      assert.match(email.text, /Printful draft #9001: the shop looked it over and didn't confirm it, because Printful's cost is \$99\.00, more than the \$30\.00 the buyer paid/);
    }
    spoilDraft = () => {};
    const { email } = await runOn("2026-12-09");
    assert.match(
      email.text,
      /Printful draft #9001 isn't confirmed\. The shop was interrupted while checking or confirming this order, or something was wrong with it before\. It finds nothing wrong now, so look it over and confirm it yourself\./,
      "mended by the owner, so theirs to confirm"
    );
    assert.doesNotMatch(email.text, /Settle that|because/);
    assert.deepEqual(confirms(), []);
  });

  it("one Printful refused to confirm: every later email keeps the reason, whether it stays a draft or is called failed", async () => {
    for (const [status, first, later] of [
      ["draft", /because Printful refused to confirm it: .*No payment method\. Settle that/, /because Printful refused to confirm it: .*No payment method \(at an earlier try; the shop finds nothing else wrong with it now\)\. Settle that before you confirm it/],
      ["failed", null, /order #9001 failed: open it, fix what Printful asks for, and confirm it again\. When the shop tried to confirm it: Printful refused to confirm it: .*No payment method\n/],
    ] as const) {
      redisData.clear();
      resendKeys.clear();
      printfulCalls = [];
      claimed(DRAFT.id);
      orders = [{ ...DRAFT }];
      confirmRefused = { message: "No payment method", status };
      const { email } = await runOn(SAME_DAY);
      if (first) assert.match(email.text, first);
      for (const day of ["2026-12-08", "2026-12-09"]) assert.match((await runOn(day)).email.text, later);
      assert.equal(confirms().length, 1);
    }
    // An order that failed for another reason, or while Redis is down, says no more than before.
    const PLAIN = /failed: open it, fix what Printful asks for, and confirm it again\.\n/;
    redisDown = true;
    assert.match((await runOn("2026-12-10")).email.text, PLAIN);
    redisDown = false;
    redisData.clear();
    assert.match((await runOn("2026-12-11")).email.text, PLAIN);
  });

  it("one the owner was asked to place by hand: never confirmed, and they are warned the same day", async () => {
    redisData.set(`once:printful-handed-off:cs_${DRAFT.id}`, "done");
    assert.match((await runOn(SAME_DAY)).email.text, /asked to place this order by hand[^]*made twice/);
    assert.deepEqual(confirms(), []);
  });

  it("while Printful hangs on a draft: the run still ends, and says so", async () => {
    slowPrintful = async (path) => {
      if (path !== "/orders/9001") return;
      mock.method(Date, "now", () => realNow() + 60_000);
      throw new Error("aborted");
    };
    const realNow = Date.now;
    const { email } = await runOn(SAME_DAY);
    assert.match(email.text, /couldn't (read it in Printful|finish looking at it)/);
    assert.deepEqual(confirms(), []);
  });

  it("one Printful still isn't done with: named, and confirmed on a later day", async () => {
    spoilDraft = (draft) => void (draft.items[0].files[0].status = "waiting");
    assert.match((await runOn(SAME_DAY)).email.text, /isn't confirmed yet, as far as the shop knows: Printful is still processing its pictures\. The shop looks again tomorrow/);
    spoilDraft = () => {};
    assert.equal((await runOn("2026-12-08")).email, undefined);
    assert.equal(confirms().length, 1);
  });

  it("not one refunded or disputed", async () => {
    for (const problem of [{ refunded: 3000 }, { refunded: 500 }, { disputed: true }]) {
      orders = [{ ...DRAFT, ...problem }];
      await runOn(SAME_DAY);
    }
    assert.deepEqual(confirms(), []);
  });

  it("not one from before the switch was on, one of the owner's, or any while it is off", async () => {
    redisData.clear();
    await runOn("2026-12-08");
    claimed(DRAFT.id);
    redisData.set(`once:printful-draft-owner:cs_${DRAFT.id}`, "done");
    await runOn("2026-12-09");
    redisData.clear();
    claimed(DRAFT.id);
    delete process.env.PRINTFUL_AUTO_CONFIRM;
    await runOn("2026-12-10");
    assert.deepEqual(confirms(), []);
  });

  it("never one whose buyer was to have it by now: looked at, and the owner gets the day with any other reason", async () => {
    spoilDraft = (draft) => void (draft.items[0].files[0].status = "waiting");
    const promised = "Tuesday, December 22";
    claimed(DRAFT.id, "2026-12-21T16:00:00Z");
    assert.match((await runOn("2026-12-22")).email.text, /The shop looks again tomorrow/, "the last day itself still counts");
    spoilDraft = () => {};
    for (const day of ["2026-12-23", "2027-01-26"]) {
      if (day === "2027-01-26") claimed(DRAFT.id, "2027-01-25T16:00:00Z");
      const { email } = await runOn(day);
      assert.ok(email.text.includes(`didn't confirm it, because the buyer was to have it by ${promised}, so it may only be made if they still want it`), email.text);
    }
    spoilDraft = (draft) => void (draft.recipient.address1 = "9 Wrong St");
    assert.match((await runOn("2027-01-27")).email.text, /if they still want it; the address differs from the buyer's \(street\)\. Settle that/);
    assert.deepEqual(confirms(), []);
  });

  it("one with a print whose size isn't on record: no words of the shop's own look ask to confirm it either", async (t) => {
    t.after(giveNewPrintFile("a-ok-blueprint-sweatshirt"));
    // Said at once, also while Printful is still processing its picture.
    const NO_RECORD = /didn't confirm it, because [^\n]*the shop has no record of how large No size yet is to be printed\. Settle that before you confirm it/;
    const dontConfirm = async (day: string, says: RegExp) => {
      const { text } = (await runOn(day)).email;
      assert.match(text, /\nDON'T CONFIRM IT YET: how large to print this isn't worked out: 1 × [^\n]*Blueprint Sweatshirt[^\n]*\(front print\)\. [^\n]*\n(?:Last day|LATE)/, text);
      assert.match(text, says);
      assert.doesNotMatch(text.replace("Settle that before you confirm it", ""), /(?:to|and|then|you) confirm it|look it over and confirm|made sooner/, text);
    };
    orders = [{ ...DRAFT, unsized: sweatshirt }];
    spoilDraft = (draft) => void (draft.items[0].files[0].status = "waiting");
    await dontConfirm("2026-12-08", NO_RECORD);
    orders = [{ ...DRAFT, printful: undefined, unsized: sweatshirt }];
    redisData.set("lock:printful:pi_draft1", "webhook");
    await dontConfirm("2026-12-09", /if it's a draft, leave it as one\. If it isn't there, place it by hand today/);
    redisData.delete("lock:printful:pi_draft1");
    redisData.set(`once:printful-draft-owner:cs_${DRAFT.id}`, "done");
    orders = [{ ...DRAFT, unsized: sweatshirt }];
    spoilDraft = (draft) => void (draft.items[0].product.product_id = 145);
    await dontConfirm("2026-12-10", NO_RECORD);
    assert.deepEqual(confirms(), []);
  });

  it("a look that is cut off says how to have it made sooner only until the promised day has passed", async () => {
    redisData.set("lock:printful:pi_draft1", "webhook");
    claimed(DRAFT.id, "2026-12-21T16:00:00Z");
    const sooner = /couldn't finish looking at it\. The shop looks again tomorrow\. To have it made sooner, look it over and confirm it yourself/;
    assert.match((await runOn("2026-12-22")).email.text, sooner, "the last day itself still counts");
    const { email } = await runOn("2026-12-23");
    assert.match(email.text, /Get their yes before you confirm it\.\n.*couldn't finish looking at it\. The shop looks again tomorrow\.\n/);
    assert.doesNotMatch(email.text, /made sooner|confirm it yourself/);
  });

  it("says a draft is the owner's only when it knows that: made before the switch, or for now, while its payment has a problem", async () => {
    const YOURS = /Printful draft #9001 isn't confirmed\. The shop won't confirm this one: it's yours\. Before you do anything with it, check the earlier emails/;
    const UNKNOWN = /Printful draft #9001 isn't confirmed, and the shop has nothing new to say of it today\. Before you do/;
    // Confirmed after all once Stripe shows no problem any more, so never "it's yours" for good.
    for (const [problem, word] of [[{ refunded: 500 }, "refund"], [{ disputed: true }, "dispute"]] as const) {
      resendKeys.clear();
      orders = [{ ...DRAFT, ...problem }];
      const { email } = await runOn("2026-12-08");
      assert.ok(email.text.includes(`isn't confirmed. The shop won't confirm it while Stripe shows that ${word}, so for now it's yours. Before you`), email.text);
      assert.doesNotMatch(email.text, YOURS);
    }
    orders = [{ ...DRAFT }];
    // The shop may still confirm this one tomorrow: Redis, which knows whose it is, is down.
    redisDown = true;
    assert.match((await runOn("2026-12-09")).email.text, UNKNOWN);
    redisDown = false;
    // Another run has this one, and may be handing it back to the shop.
    redisData.set(`once:printful-draft-owner:cs_${DRAFT.id}`, "done");
    redisData.set("lock:printful:pi_draft1", "webhook");
    assert.match((await runOn("2026-12-10")).email.text, UNKNOWN);
    redisData.clear();
    assert.match((await runOn("2026-12-11")).email.text, YOURS, "made before the switch was on");
    assert.deepEqual(confirms(), []);
  });

  describe("when a day's look gives no result, a draft found wrong before never reads as one to confirm", () => {
    const CAUTION = /check the earlier emails about this order\. Don't confirm it if one says something is wrong\./;
    const busy = () => Response.json({ error: { message: "busy" } }, { status: 503 });
    const cases: Array<[what: string, setUp: () => void]> = [
      ["Printful can't be read", () => void (printfulAnswer = busy)],
      ["the order is locked", () => void redisData.set("lock:printful:pi_draft1", "webhook")],
      ["Redis is down", () => void (redisDown = true)],
      ["Printful can't be read and Redis is down", () => ((printfulAnswer = busy), void (redisDown = true))],
      ["the payment is disputed", () => void (orders = [{ ...DRAFT, disputed: true }])],
      ["part of the payment was refunded", () => void (orders = [{ ...DRAFT, refunded: 500 }])],
    ];
    for (const [what, setUp] of cases) {
      it(what, async () => {
        spoilDraft = (draft) => void (draft.recipient.address1 = "9 Wrong St");
        assert.match((await runOn(SAME_DAY)).email.text, /the address differs/);
        setUp();
        const { email } = await runOn("2026-12-08");
        for (const body of [email.text, email.html.replace(/&#39;/g, "'")]) {
          assert.match(body, CAUTION);
          assert.doesNotMatch(body, /then confirm it|not confirmed yet, so it isn't being made/);
        }
        assert.deepEqual(confirms(), []);
      });

      it(`${what}, with the switch off: the email says to confirm it, once its picture is seen`, async () => {
        delete process.env.PRINTFUL_AUTO_CONFIRM;
        setUp();
        const { email } = await runOn("2026-12-08");
        assert.doesNotMatch(email.text, /earlier emails/);
        assert.match(email.text, /a draft( there)?, see that each item shows its picture, then confirm it\.|not confirmed yet, so it isn't being made\. If Printful lacks/);
      });
    }

    it("Stripe can't be read: the owner is told to look at the earlier emails, but only with the switch on", async () => {
      stripeDown = true;
      assert.match((await runOn("2026-12-08")).email.text, /drafts to confirm\. For each, check the earlier emails about that order first/);
      redisData.clear();
      delete process.env.PRINTFUL_AUTO_CONFIRM;
      assert.match((await runOn("2026-12-09")).email.text, /drafts to confirm\. Before you confirm one, see that each item shows its picture, and that the email about that order doesn't say to wait\. The shop tries again every day/);
    });
  });

  it("not one the webhook is working on", async () => {
    redisData.set("lock:printful:pi_draft1", "webhook");
    const { email } = await runOn(SAME_DAY);
    assert.deepEqual(confirms(), []);
    assert.match(email.text, /couldn't finish looking at it/);
  });
});

describe("which orders count", () => {
  it("not one Printful is making or has made", async () => {
    for (const printful of ["pending", "inreview", "inprocess", "partial", "fulfilled", "archived"]) {
      orders = [{ ...DRAFT, printful }];
      assert.deepEqual((await runOn("2026-12-10")).outcome, { waiting: 0, emailed: false }, printful);
    }
  });

  it("one refunded in full only while Printful would still make it: it is to be deleted or cancelled there", async () => {
    for (const change of [{ printful: "draft" }, { printful: "failed" }, { printful: "onhold" }, { printful: "draft", agent: true }]) {
      redisData.clear();
      resendKeys.clear();
      orders = [{ ...DRAFT, ...change, refunded: 3000 }];
      const { email } = await runOn("2026-12-10");
      assert.equal(email.subject, "Check Printful yourself: 1 paid A-OK order");
      const toDo =
        change.printful === "onhold"
          ? "Printful has order #9001 on hold, and may still make it.* Cancel it there, or ask Printful's support to\\."
          : `Printful still has order #9001 \\(status: ${change.printful}\\).* Delete it there\\.`;
      assert.match(email.text, new RegExp(`REFUNDED IN FULL: it isn't to be made\\.\n${toDo}`));
      assert.doesNotMatch(email.text, /LATE|Last day|running late|place it by hand/);
      assert.ok((await runOn("2026-12-11")).email, "named again every day until it is deleted");
    }
    for (const printful of [undefined, "pending", "inprocess", "fulfilled", "canceled"]) {
      redisData.clear();
      resendKeys.clear();
      orders = [{ ...DRAFT, printful, refunded: 3000 }];
      assert.equal((await runOn("2026-12-10")).email, undefined, String(printful));
    }
    orders = [{ ...DRAFT, refunded: 3000 }];
    printfulAnswer = () => new Response("down", { status: 503 });
    assert.equal((await runOn("2026-12-10")).email, undefined, "with Printful unread, nobody is asked to look for a refunded order");
  });

  it("not one unpaid, in test mode, a gift card or a download; a part refund still counts", async () => {
    const none: Array<Partial<MadeUpOrder>> = [
      { unpaid: true }, { livemode: false }, { source: "a-ok-gift-card" }, { digital: true, printful: undefined },
    ];
    for (const change of none) {
      orders = [{ ...DRAFT, ...change }];
      assert.equal((await runOn("2026-12-10")).email, undefined, JSON.stringify(change));
    }
    for (const change of [{ refunded: 500 }, { disputed: true }]) {
      resendKeys.clear();
      orders = [{ ...DRAFT, ...change }];
      assert.doesNotMatch((await runOn("2026-12-10")).email.text, /REFUNDED IN FULL|Delete it|Cancel it there/);
    }
  });

  it("says when the buyer disputed the payment or got part of it back, before the last day, as making it is then the owner's call", async () => {
    orders = [{ ...DRAFT, disputed: true, printful: undefined }];
    assert.match((await runOn("2026-12-08")).email.text, /has disputed this payment with their bank, so first decide whether you still want it made\.\nLast day to place it: .*\nPrintful has no order/);
    assert.equal(emails.at(-1)!.subject, "Due by Wednesday, December 9: 1 paid A-OK order waiting for you, payment disputed");
    assert.match(emails.at(-1)!.text, /^1 paid A-OK order still waiting for you, payment disputed\n/);
    orders = [{ ...DRAFT, refunded: 1000, agent: true }];
    assert.match((await runOn("2026-12-09")).email.text, /\$10\.00 of the \$30\.00 paid was refunded, so leave out anything that was cancelled\.\nLast day to confirm it: .*\nPrintful draft/);
    orders = [DRAFT];
    assert.doesNotMatch((await runOn("2026-12-10")).email.text, /disputed|was refunded/);
    orders = [{ ...DRAFT, disputed: true }, { ...DRAFT, id: "fine" }, { ...DRAFT, id: "made", printful: "inprocess", paid: "2026-11-23T12:00:00-05:00", disputed: true }];
    assert.equal((await runOn("2026-12-11")).email.subject, "Late: 2 paid A-OK orders waiting for you, 1 payment disputed, and 1 not shipped in time, payment disputed");
  });

  it("a draft may lack a print file, so it says to look before confirming", async () => {
    orders = [DRAFT];
    assert.match((await runOn("2026-12-08")).email.text, /isn't being made\. If Printful lacks an item's print file, put in the one named in the email about this order, at the size given there, before you confirm it\./);
  });

  it("a print whose size isn't on record: never asks to confirm it, in the title and above the last day, wherever the order stands", async (t) => {
    t.after(giveNewPrintFile("a-ok-cap"));
    const DONT = /\nDON'T CONFIRM IT YET: how large to print this isn't worked out: 1 × A-OK Cap[^\n]*\(front embroidery\)\. Until that is settled, keep the whole order unconfirmed, as a draft in Printful\.\n(?:Last day|LATE)/;
    const ASKS = /(?:to|and|then|you) confirm it|look it over and confirm/;
    for (const switchedOn of [false, true]) {
      if (switchedOn) process.env.PRINTFUL_AUTO_CONFIRM = "true";
      for (const withTee of [false, true]) {
        for (const more of [{ printful: "draft" }, { printful: "failed" }, { printful: undefined }, { printful: "canceled" }, { printful: "draft", refunded: 500 }, { printful: "draft", disputed: true }]) {
          for (const day of ["2026-12-08", "2026-12-10", "2027-01-20"]) {
            redisData.clear();
            resendKeys.clear();
            orders = [{ ...DRAFT, ...more, unsized: cap, withTee }];
            const { email } = await runOn(day);
            const about = `${switchedOn} ${withTee} ${JSON.stringify(more)} ${day}\n${email.text}`;
            assert.match(email.text, DONT, about);
            assert.doesNotMatch(email.text, ASKS, about);
            assert.match(email.text, /send it to be made/, about);
            const note = "disputed" in more ? ", payment disputed" : more.printful === "canceled" ? ", canceled at Printful" : "";
            assert.ok(email.subject.endsWith(`1 paid A-OK order waiting for you${note}, don't confirm it yet`), about);
            assert.match(email.html, /<h1[^>]*>[^<]*, don&#39;t confirm it yet<\/h1>[^]*<strong>DON&#39;T CONFIRM IT YET[^<]*<\/strong><\/p>\s*<p><strong>(?:Last day|LATE)/, about);
          }
        }
        redisData.clear();
        resendKeys.clear();
        orders = [{ ...DRAFT, unsized: cap, withTee }];
        printfulAnswer = () => new Response("", { status: 503 });
        const { text, subject } = (await runOn("2026-12-08")).email;
        printfulAnswer = null;
        assert.equal(subject, "Check Printful yourself: 1 paid A-OK order, don't confirm it yet");
        assert.match(text, DONT);
        assert.match(text, /if it's a draft there, leave it as one\./);
        assert.doesNotMatch(text, ASKS);
      }
    }
  });

  it("the title says how many of several aren't to be confirmed yet", async (t) => {
    t.after(giveNewPrintFile("a-ok-cap"));
    orders = [{ ...DRAFT, unsized: cap }, { ...DRAFT, id: "tee" }];
    assert.equal((await runOn("2026-12-08")).email.subject, "Due by Wednesday, December 9: 2 paid A-OK orders waiting for you, don't confirm 1 of them yet");
    orders = [{ ...DRAFT, unsized: cap }, { ...DRAFT, id: "two", unsized: cap }];
    assert.match((await runOn("2026-12-09")).email.subject, /2 paid A-OK orders waiting for you, don't confirm them yet$/);
    orders = [{ ...DRAFT, unsized: cap, printful: "new_state" }];
    assert.match((await runOn("2026-12-10")).email.text, /DON'T CONFIRM IT YET[^\n]*\nLast day to send it to be made, if it still needs that/);
  });

  it("the sweatshirt and the cap, whose sizes are on record, don't wait: the cap's own line says what to look at", async () => {
    for (const [item, day] of [[sweatshirt, "2026-12-08"], [cap, "2026-12-09"]] as const) {
      for (const printful of ["draft", undefined]) {
        redisData.clear();
        resendKeys.clear();
        orders = [{ ...DRAFT, printful, unsized: item }];
        const { subject, text } = (await runOn(day)).email;
        assert.doesNotMatch(`${subject}\n${text}`, /don't confirm|worked out/i);
        assert.match(text, printful ? /to confirm it/ : /to place it/);
        assert.equal(/\nLOOK AT THE EMBROIDERY BEFORE YOU HAVE THIS MADE: 1 × A-OK Cap[^\n]*2\.81 in wide and 0\.95 in tall/.test(text), item === cap, text);
      }
    }
    orders = [{ ...DRAFT, printful: "pending", unsized: cap }];
    assert.doesNotMatch((await runOn("2027-01-05")).email.text, /EMBROIDERY/);
  });

  it("nor does it say so of an order that is being made, or refunded", async (t) => {
    t.after(giveNewPrintFile("a-ok-cap"));
    orders = [{ ...DRAFT, printful: "pending", unsized: cap }, { ...DRAFT, id: "back", refunded: 3000, unsized: cap }];
    const { email } = await runOn("2027-01-05");
    assert.match(email.text, /NOT SHIPPED[^]*REFUNDED IN FULL|REFUNDED IN FULL[^]*NOT SHIPPED/);
    assert.doesNotMatch(email.text, /DON'T CONFIRM/);
  });

  it("not a draft that no paid order made", async () => {
    otherPrintfulOrders = 3;
    orders = [{ ...DRAFT, printful: "fulfilled" }];
    assert.equal((await runOn("2026-12-10")).email, undefined);
  });

  it("an order Printful stopped, in its own words", async () => {
    orders = [{ ...DRAFT, printful: "failed" }, { ...DRAFT, id: "held", printful: "onhold" }];
    const { email } = await runOn("2026-12-08");
    assert.match(email.text, /Printful order #9001 failed: open it, fix/);
    assert.match(email.text, /Printful put order #9002 on hold/);
    assert.match(email.text, /https:\/\/www\.printful\.com\/dashboard\?order_id=9002/);
  });

  it("one with a status the shop doesn't know, by that status, without calling it late", async () => {
    for (const printful of ["waiting_for_payment", "Draft", "unknown"]) {
      redisData.clear();
      orders = [{ ...DRAFT, printful }];
      const { email } = await runOn("2026-12-10");
      assert.equal(email.subject, "Check Printful yourself: 1 paid A-OK order", printful);
      assert.match(email.text, new RegExp(`Printful gives order #9001 the status "${printful}", which the shop doesn't know`));
      assert.match(email.text, /printful\.com\/dashboard\?order_id=9001/);
      assert.doesNotMatch(email.text, /LATE|refund|can't read/);
      resendKeys.clear();
    }
    orders = [{ ...DRAFT, printful: "new_state" }, { ...DRAFT, id: "draft2" }];
    assert.match((await runOn("2026-12-11")).email.subject, /^Late: 2 paid A-OK orders waiting for you/);
  });

  it("an agent's order too", async () => {
    orders = [{ ...DRAFT, agent: true }];
    const { email } = await runOn("2026-12-10");
    assert.match(email.text, /1 × A-OK Key Rotation Tee - Red \/ M/);
    assert.match(email.text, /To: ada@example\.com/);
  });

  it("reads every page of Stripe's and Printful's lists, the most urgent order first", async () => {
    otherPrintfulOrders = 205;
    orders = [
      { ...DRAFT, id: "newest", paid: "2026-12-09T12:00:00-05:00" },
      { ...DRAFT, id: "made", printful: "fulfilled" },
      { ...DRAFT, id: "middle", paid: "2026-12-08T12:00:00-05:00" },
      { ...DRAFT, id: "agent", paid: "2026-12-07T13:00:00-05:00", agent: true },
      DRAFT,
    ];
    const { outcome, email } = await runOn("2026-12-10");
    assert.equal(outcome.waiting, 4);
    assert.deepEqual(printfulCalls, ["/orders?offset=0&limit=100", "/orders?offset=100&limit=100", "/orders?offset=200&limit=100"]);
    assert.equal(email.subject, "Late: 4 paid A-OK orders waiting for you");
    assert.deepEqual(email.text.match(/Paid \w+, December \d+/g), ["Paid Monday, December 7", "Paid Monday, December 7", "Paid Tuesday, December 8", "Paid Wednesday, December 9"]);
  });
});

describe("an order that was paid, and then canceled at Printful", () => {
  const CANCELED: MadeUpOrder = { ...DRAFT, printful: "canceled" }; // paid on Monday, December 7
  const LOOK = "CANCELED AT PRINTFUL: nothing is being made for this order, and the buyer hasn't been refunded in full. First look in Printful for another order to the same person with any of these items, even in another size or color, among the confirmed and shipped ones too: the shop can't see one you placed by hand. If one was made for this payment and isn't canceled, don't place another. Confirmed or shipped, there's nothing more to place. Otherwise go on with that one, by all that this email says.";
  const CHOICE = "Printful order #9001 is canceled. If you find no other order for it, open the canceled one to see why it was canceled. Then either place it again by hand, as a new order, or give the buyer a full refund in Stripe.";

  it("confirmed in time and canceled three days later: the owner hears, first to look for another order, then to place it again or refund it", async () => {
    orders = [{ ...DRAFT, printful: "pending" }];
    for (const day of ["2026-12-08", "2026-12-09", "2026-12-10"]) assert.equal((await runOn(day)).email, undefined);
    orders = [CANCELED];
    const { email } = await runOn("2026-12-11");
    assert.equal(email.subject, "Late: 1 paid A-OK order waiting for you, canceled at Printful");
    const at = [LOOK, "LATE: the last day to place it again in time was Wednesday, December 9.", CHOICE].map((words) => email.text.indexOf(`\n${words}`));
    assert.ok(at.every((place, i) => place > (at[i - 1] ?? 0)), `each is there, in this order: ${at}`);
    assert.match(email.text, /If you place it again today, it should arrive by Monday, December 28\. If you've already given them a later date, get their yes first\./);
    const html = email.html.replaceAll("&#39;", "'");
    assert.ok(html.includes(`<strong>${LOOK}</strong>`));
    assert.ok(html.includes(CHOICE));
    assert.match(email.text, /printful\.com\/dashboard\?order_id=9001/);
    assert.match(email.text, /dashboard\.stripe\.com\/payments\/pi_draft1/);
  });

  it("is named once per stage, as the shop can't see what was done about it, then on the last day it could ship in time and when the buyer's time is up", async () => {
    orders = [{ ...CANCELED, paid: "2026-12-10T12:00:00-05:00" }]; // a Thursday, promised by Tuesday, December 29
    const named = [];
    for (let day = Date.UTC(2026, 11, 11); day <= Date.UTC(2027, 1, 20); day += 86_400_000) {
      const on = new Date(day).toISOString().slice(0, 10);
      if ((await runOn(on)).email) named.push(on);
    }
    assert.deepEqual(named, ["2026-12-11", "2026-12-14", "2026-12-15", "2026-12-21", "2026-12-30"]);
    assert.match(emails[0].text, /Last day to place it again: Monday, December 14\. /);
    assert.equal(emails[0].subject, "Due by Monday, December 14: 1 paid A-OK order waiting for you, canceled at Printful");
    assert.doesNotMatch(emails[0].text, /running late/);
  });

  it("says nothing once the buyer has all their money back", async () => {
    for (const agent of [false, true]) {
      orders = [{ ...CANCELED, agent, refunded: 3000 }];
      for (const day of ["2026-12-08", "2026-12-10", "2026-12-24", "2027-01-07"]) assert.equal((await runOn(day)).email, undefined);
    }
  });

  it("says nothing of it while another order with the payment's number is being made or shipped, wherever it is listed", async () => {
    for (const status of ["pending", "inprocess", "fulfilled"]) {
      for (const isFirst of [true, false]) {
        orders = [{ ...DRAFT, printful: isFirst ? status : "canceled" }];
        morePrintfulOrders = [
          ...Array.from({ length: 120 }, (_, i) => ({ id: 100 + i, external_id: `pi_other${i}`, status: "fulfilled" })),
          { id: 9400, external_id: "pi_draft1", status: isFirst ? "canceled" : status },
        ];
        assert.deepEqual((await runOn("2026-12-10")).outcome, { waiting: 0, emailed: false }, `${status}, ${isFirst ? "first" : "last"}`);
      }
    }
    orders = [CANCELED];
    morePrintfulOrders = [{ id: 9400, external_id: "pi_draft1", status: "draft" }];
    const { email } = await runOn("2026-12-10");
    assert.match(email.text, /Printful draft #9400/);
    assert.doesNotMatch(email.text, /canceled/i, "a draft of it is finished, not placed again");
  });

  it("late: the letters to the buyer are only for an order that is placed again", async () => {
    orders = [CANCELED];
    const { email } = await runOn("2026-12-10");
    assert.match(email.text, /\nSend this only if you place it again today, or did so after Wednesday, December 9 and haven't written to them since, not if you refund it\. US rules /);
    assert.match(email.text, /\nOnly if no other order was placed for it and you've already given this buyer a later date: then silence no longer counts as a yes, so send this instead\. Don't confirm or place it before they say yes\.\n/);
    redisData.clear();
    const { email: afterwards } = await runOn("2026-12-24");
    assert.match(afterwards.text, /Get their yes before you place it again\./);
    assert.match(afterwards.text, /\nSend this only if no other order was placed for it\. The time the buyer was given is up, [^\n]* refund them in full\. Don't confirm or place it before they say yes\.\n/);
    assert.equal(afterwards.text.match(/is running late/g)?.length, 1);
    redisData.clear();
    assert.match((await runOn("2027-01-07")).email.text, /If you didn't write to them about the delay in time, refund them in full\. If you did, get their yes before you place it again\./);
  });

  it("refunded in part: still named, with what to leave out", async () => {
    orders = [{ ...CANCELED, refunded: 1000 }];
    const { email } = await runOn("2026-12-10");
    assert.ok(email.text.includes(`${LOOK}\n$10.00 of the $30.00 paid was refunded, so leave out anything that was cancelled.\nLATE: `));
    assert.ok(email.text.includes(CHOICE));
  });

  it("disputed after it was named: named again at once", async () => {
    orders = [CANCELED];
    assert.ok((await runOn("2026-12-10")).email);
    orders = [{ ...CANCELED, disputed: true }];
    assert.match((await runOn("2026-12-11")).email.text, /don't place this again while the dispute is open/);
    assert.equal((await runOn("2026-12-12")).email, undefined);
  });

  it("disputed: named, but never to be placed again or written about while the dispute is open", async () => {
    orders = [{ ...CANCELED, disputed: true }];
    const { email } = await runOn("2026-12-10");
    assert.equal(email.subject, "Check Printful yourself: 1 paid A-OK order, canceled at Printful, payment disputed");
    assert.ok(email.text.includes(`${LOOK.split(" First look")[0]}\nDISPUTED: the buyer has disputed this payment with their bank. Answer that in Stripe, and don't place this again while the dispute is open.\nPrintful order #9001 is canceled. `));
    assert.doesNotMatch(email.text, /LATE|[Ll]ast day|running late|either place|you still want it made|finish it|PRINT FILES/);
  });

  it("with others: the title counts them", async () => {
    orders = [CANCELED, { ...DRAFT, id: "draft2" }];
    assert.equal((await runOn("2026-12-10")).email.subject, "Late: 2 paid A-OK orders waiting for you, 1 canceled at Printful");
  });

  it("the payment's late delivery makes no second order, and its email says to look first too", async () => {
    orders = [CANCELED];
    await runOn("2026-12-10");
    assert.equal(await deliverPayment("draft1"), 200);
    assert.deepEqual(created, []);
    const { subject, text } = emails.at(-1)!;
    assert.match(subject, /^New A-OK order: Printful #9001 is canceled — /);
    assert.match(text, /is canceled, so nothing is being made for it\. [^\n]*\nFirst look in Printful for another order [^\n]*\nIf you find no other order for it, [^\n]* full refund in Stripe\.\nOpen it in Printful: [^]*PRINT FILES\n[^]*Front print: merch\//);
  });
});

describe("orders the owner places by hand", () => {
  it("are named once per stage, since the shop can't see them placed", async () => {
    orders = [{ ...DRAFT, paid: "2026-12-10T12:00:00-05:00", printful: undefined }]; // a Thursday
    const { email } = await runOn("2026-12-11");
    assert.match(email.text, /Last day to place it: Monday, December 14/);
    assert.match(email.text, /\(pi_draft1\), so it is yours to place by hand\. .* if you've placed this one, there's nothing more to place/);
    const later = [];
    for (const day of ["12", "13", "14", "15", "16", "17"]) if ((await runOn(`2026-12-${day}`)).email) later.push(day);
    assert.deepEqual(later, ["14", "15"], "on the last day, then once when late");
  });

  it("late: both letters to the buyer say not to send them if it was placed before", async () => {
    orders = [{ ...DRAFT, printful: undefined }];
    const { email } = await runOn("2026-12-10");
    assert.equal(email.subject, "Late: 1 paid A-OK order waiting for you");
    const FIRST = "Send this only if the order was still waiting today, or was placed by hand after Wednesday, December 9 and you haven't written to them since. US rules";
    const SECOND = "Only if the order was still waiting today and you've already given this buyer a later date: then silence no longer counts as a yes, so send this instead. Don't confirm or place it before they say yes.";
    for (const words of [FIRST, SECOND]) {
      assert.equal(email.text.split(`\n${words}`).length, 2, words);
      assert.ok(email.html.replaceAll("&#39;", "'").includes(`<p>${words}`), words);
    }
    assert.equal(email.text.match(/is running late/g)?.length, 2, "no letter without one");
  });

  it("names the print files of each, as a \"retrying\" email has none and a canceled order's may have none", async () => {
    const FILE = /PRINT FILES\n[^]*Front print: merch\/[^\n]*\n\s+https:\/\/github\.com\//;
    const said = async (change: Partial<MadeUpOrder>, toldRetrying = false) => {
      redisData.clear();
      resendKeys.clear();
      if (toldRetrying) redisData.set("once:printful-retrying:cs_draft1", "done");
      orders = [{ ...DRAFT, ...change }];
      const { email } = await runOn("2026-12-08");
      assert.equal(FILE.test(email.text), email.html.includes("Print files</h2>"));
      return FILE.test(email.text);
    };
    assert.equal(await said({ printful: undefined }, true), true, "only a retrying email came");
    assert.equal(await said({ printful: undefined }), true, "no email may have come at all");
    assert.equal(await said({ printful: "canceled" }), true);
    assert.equal(await said({}, true), false, "a draft: the email that said it got through has them");
    assert.match(emails.at(-1)!.text, /The email sent when an order is paid has its address, and its print files unless they're named below\./);
    printfulAnswer = () => new Response("", { status: 503 });
    assert.equal(await said({}, true), true, "Printful unread after a retrying email");
    assert.equal(await said({}), false, "Printful unread: the order's own email has them");
  });

  it("one that reached Printful after a \"retrying\" email, or after the first reminder: says first what to do if they placed it too", async () => {
    const line = /^If you (?:already|also) placed this as a separate order, .*$/m;
    const said = async (order: MadeUpOrder) => {
      orders = [order];
      resendKeys.clear();
      const { email } = await runOn("2026-12-09");
      const found = line.exec(email.text)?.[0];
      if (found) {
        assert.ok(email.text.indexOf(found) < email.text.indexOf("ast day to"), "before the day it asks to act by");
        assert.ok(email.html.includes(found));
      }
      return found;
    };
    const DELETE = "If you already placed this as a separate order, delete this one, or there will be two.";
    const CANCEL = "If you also placed this as a separate order, cancel one of the two at once.";
    for (const [printful, words] of [["draft", DELETE], ["failed", DELETE], ["onhold", CANCEL]]) {
      const order = { ...DRAFT, printful };
      assert.equal(await said(order), undefined, `${printful}, as usual`);
      assert.equal(await said({ ...order, made: "2026-12-07T12:01:00-05:00" }), undefined, `${printful}, made at once`);
      assert.equal(await said({ ...order, made: "2026-12-08T17:36:00-05:00" }), words, `${printful}, made a day later`);
      redisData.set("once:printful-retrying:cs_draft1", "done");
      assert.equal(await said({ ...order, made: "2026-12-07T14:36:00-05:00" }), words, `${printful}, after a retry`);
      redisData.clear();
    }
  });

  it("a time of making that can't be one doesn't stop the reminder", async () => {
    for (const made of [1e300, 1e15, 1e11, 0, -1, "1796663760", "", null, {}]) {
      orders = [{ ...DRAFT, printful: undefined }];
      resendKeys.clear();
      printfulAnswer = () => Response.json({ result: [{ id: 9001, external_id: "pi_draft1", status: "draft", created: made }] });
      const { email } = await runOn("2026-12-09");
      assert.match(email.text, /Printful draft #9001: not confirmed yet/, String(made));
      assert.doesNotMatch(email.text, /as a separate order/, String(made));
    }
  });

  it("without a Printful key, the shop can't look: the email says so, and never that Printful has no such order", async () => {
    delete process.env.PRINTFUL_API_TOKEN;
    for (const printful of ["pending", "draft", undefined]) {
      orders = [{ ...DRAFT, printful }];
      redisData.clear();
      resendKeys.clear();
      const { email } = await runOn("2026-12-08");
      assert.equal(email.subject, "Check Printful yourself: 1 paid A-OK order");
      assert.match(email.text, /Why it couldn't read Printful: PRINTFUL_API_TOKEN isn't set/);
      assert.match(email.text, /Look for reference pi_draft1 in Printful\. If you've already placed this order by hand, delete any draft with that reference, or there will be two\.[^\n]* If it isn't there, place it by hand, unless you already have\./);
      assert.doesNotMatch(email.text, /has no order|yours to place/);
      assert.equal(redisData.get("once:printful-handed-off:cs_draft1"), "done");
    }
    assert.deepEqual(printfulCalls, []);
  });

  it("with Redis down, they are named anyway", async () => {
    orders = [{ ...DRAFT, printful: undefined }];
    redisDown = true;
    const SOON = /isn't there, look again tomorrow before you place it by hand\. After you've placed it, delete any draft the shop still makes, or there will be two\./;
    const NOW = /isn't there, place it by hand today, unless you already have\. After you've placed it, delete any draft the shop still makes, or there will be two\./;
    for (const [day, words] of [["2026-12-08", SOON], ["2026-12-09", NOW], ["2026-12-10", NOW]] as const) {
      const { email } = await runOn(day);
      assert.match(email.text, /Look for reference pi_draft1 there: /);
      assert.match(email.text, words, day);
    }
  });

  it("when it can't be made sure of for good, every email from the last day on says to place it that day", async () => {
    for (const lasting of ["Redis", "the look-up of this order"]) {
      orders = [{ ...DRAFT, printful: undefined }];
      resendKeys.clear();
      redisDown = lasting === "Redis";
      slowPrintful = async (path) => {
        if (lasting !== "Redis" && path.startsWith("/orders/@")) throw new Error("no answer");
      };
      for (const day of ["09", "10", "11", "12", "14", "18", "31"]) {
        const { email } = await runOn(`2026-12-${day}`);
        assert.match(email.text, /place it by hand today, unless you already have/, `${lasting}, ${day} December`);
        assert.doesNotMatch(email.text, /tomorrow/, `${lasting}, ${day} December`);
      }
    }
  });

  it("one that slipped between two pages of Printful's list isn't taken for missing", async () => {
    orders = [DRAFT];
    slowPrintful = async (path) => {
      if (path.startsWith("/orders?")) orders = [{ ...DRAFT, printful: undefined }];
      else orders = [DRAFT];
    };
    assert.match((await runOn("2026-12-08")).email.text, /Printful draft #9001: not confirmed yet/);
  });
});

/** Stripe delivers an order's payment to the shop's real webhook. Gives its status and the owner's emails about it. */
async function deliverPayment(id: string) {
  Object.assign(process.env, { STRIPE_SECRET_KEY: "sk_test_waiting", STRIPE_WEBHOOK_SECRET: "whsec_waiting" });
  for (const name of ["STRIPE_WEBHOOK_SECRET_1", "STRIPE_WEBHOOK_SECRET_2", "PRINT_FILES_GITHUB_TOKEN"]) delete process.env[name];
  const { POST } = await webhook;
  const payload = JSON.stringify({
    id: "evt_1", object: "event", type: "checkout.session.completed", created: seconds("2026-12-07T12:00:00-05:00"),
    data: { object: { id: `cs_${id}`, object: "checkout.session", payment_status: "paid" } },
  });
  const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret: "whsec_waiting" });
  const response = await POST(
    new NextRequest("https://a-ok.ai/api/stripe/webhook", { method: "POST", body: payload, headers: { "stripe-signature": signature } })
  );
  return response.status;
}

describe("the order email and the next business day's reminder", () => {
  const LAST_DAY = /^Last day to confirm it: (?:today, )?.*$/m;

  it("name the same last day, over a holiday and a weekend too, to the US and to Canada", async () => {
    for (const [paid, next] of [["2026-12-07T12:00:00-05:00", "2026-12-08"], ["2026-12-31T15:00:00-05:00", "2027-01-04"]]) {
      for (const country of ["US", "CA"]) {
        orders = [{ id: "same", paid, country }];
        redisData.clear();
        resendKeys.clear();
        emails = [];
        mock.timers.enable({ apis: ["Date"], now: new Date(paid) });
        try {
          assert.equal(await deliverPayment("same"), 200);
        } finally {
          mock.timers.reset();
        }
        const [first] = emails;
        assert.match(first.subject, /^New A-OK order: Printful draft #9500 to confirm/);
        const { email } = await runOn(next);
        const [said, reminded] = [first, email].map(({ text }) => LAST_DAY.exec(text)?.[0].replace("today, ", ""));
        assert.ok(said, first.text);
        assert.equal(said, reminded, `${paid}, ${country}`);
      }
    }
  });
});

describe("with automatic confirming on, an order the owner may have placed by hand meanwhile", () => {
  const AGAIN = "a reminder may have asked you to place this order by hand before this draft turned up, so if you did, delete the draft or the order is made twice";
  const confirms = () => printfulCalls.filter((path) => path.endsWith("/confirm")).length;
  /** Runs this step at this moment, by every clock. */
  async function at<T>(when: string, step: () => Promise<T>): Promise<T> {
    mock.timers.enable({ apis: ["Date"], now: new Date(when) });
    try {
      return await step();
    } finally {
      mock.timers.reset();
    }
  }
  /** Stripe delivers the payment of Monday 7 December, noon Eastern, at this moment. */
  const deliverAt = (when: string) => at(when, () => deliverPayment("late"));
  const remindOn = (day: string) => at(`${day}T10:00:00-05:00`, () => runOn(day));
  const processing = (draft: Shown) => void (draft.items[0].files[0].status = "waiting");

  beforeEach(() => {
    process.env.PRINTFUL_AUTO_CONFIRM = "true";
    orders = [{ ...DRAFT, id: "late", printful: undefined }];
    spoilDraft = () => {};
  });

  it("confirms an ordinary order at once, and one that only gets through on a later try before the first reminder", async () => {
    for (const through of ["2026-12-07T12:01:00-05:00", "2026-12-07T17:00:00-05:00", "2026-12-08T08:59:00-05:00"]) {
      redisData.clear();
      printfulCalls = [];
      orders = [{ ...DRAFT, id: "late", printful: undefined }];
      if (!through.includes("12:01")) {
        redisDown = true;
        assert.equal(await deliverAt("2026-12-07T12:01:00-05:00"), 500);
        redisDown = false;
      }
      assert.equal(await deliverAt(through), 200);
      assert.equal(confirms(), 1, through);
    }
  });

  it("counts from the payment: a reminder between the checkout's opening and its payment can't have asked", async () => {
    orders = [{ ...DRAFT, id: "late", paid: "2026-12-04T17:00:00-05:00", printful: undefined }];
    assert.equal(await deliverAt("2026-12-07T12:01:00-05:00"), 200);
    assert.equal(confirms(), 1);
  });

  it("leaves the draft to the owner once a reminder that couldn't be noted has asked, whoever delivers it and however often", async () => {
    redisDown = true;
    assert.equal(await deliverAt("2026-12-07T12:01:00-05:00"), 500);
    for (const day of ["2026-12-08", "2026-12-09"]) assert.match((await remindOn(day)).email.text, /If it isn't there, .*place it by hand/);
    redisDown = false;
    assert.equal(await deliverAt("2026-12-09T12:00:00-05:00"), 200);
    assert.deepEqual(created, ["pi_late"]);
    const email = emails.at(-1)!;
    assert.match(email.subject, /^New A-OK order: Printful draft #9500 needs a look/);
    assert.ok(email.text.includes(AGAIN), email.text);
    assert.ok(email.html.includes(AGAIN));
    assert.equal(await deliverAt("2026-12-09T13:00:00-05:00"), 200);
    for (const day of ["2026-12-10", "2026-12-11"]) assert.ok((await remindOn(day)).email.text.includes(AGAIN), day);
    assert.equal(await deliverAt("2026-12-20T12:00:00-05:00"), 200);
    assert.equal(confirms(), 0);
  });

  it("nor does the same day's reminder confirm what a delivery just before it left to the owner", async () => {
    redisDown = true;
    assert.equal(await deliverAt("2026-12-07T12:01:00-05:00"), 500);
    redisDown = false;
    assert.equal(await deliverAt("2026-12-08T09:10:00-05:00"), 200);
    assert.ok(emails.at(-1)!.text.includes(AGAIN));
    await remindOn("2026-12-08");
    assert.equal(confirms(), 0);
  });

  it("doesn't confirm an order made anew after the owner deleted its draft", async () => {
    spoilDraft = processing;
    assert.equal(await deliverAt("2026-12-07T12:01:00-05:00"), 200);
    await remindOn("2026-12-08");
    orders = [{ ...DRAFT, id: "late", printful: undefined }];
    spoilDraft = () => {};
    assert.equal(await deliverAt("2026-12-08T12:00:00-05:00"), 200);
    assert.equal(created.length, 2);
    assert.ok((await remindOn("2026-12-09")).email.text.includes(AGAIN));
    assert.equal(confirms(), 0);
  });

  it("still confirms a draft that every reminder has seen, however long Printful takes over its pictures", async () => {
    spoilDraft = processing;
    assert.equal(await deliverAt("2026-12-07T12:01:00-05:00"), 200);
    for (const day of ["2026-12-08", "2026-12-09"]) assert.match((await remindOn(day)).email.text, /The shop looks again tomorrow/);
    spoilDraft = () => {};
    assert.equal((await remindOn("2026-12-10")).email, undefined);
    assert.equal(confirms(), 1);
  });

  it("doesn't confirm a draft made since the day's reminder hours began: an earlier run that day may have asked for it", async () => {
    for (const [made, confirmed] of [["2026-12-08T08:59:00-05:00", 1], ["2026-12-08T09:05:00-05:00", 0]] as const) {
      redisData.clear();
      resendKeys.clear();
      printfulCalls = [];
      orders = [{ ...DRAFT, id: "late", made }];
      redisData.set("note:printful-draft-shop:cs_late", String(Date.parse(DRAFT.paid)));
      const { email } = await remindOn("2026-12-08");
      assert.equal(confirms(), confirmed, made);
      if (!confirmed) assert.ok(email.text.includes(AGAIN));
    }
  });

  it("a good draft left to them only because its payment came again in the reminder's hours: every reminder says so, and that nothing is wrong now", async () => {
    const WHY = "a notice of its payment came from Stripe in the hours when the daily reminder goes out, and the shop couldn't be sure that no reminder had asked you to place the order by hand";
    spoilDraft = processing;
    assert.equal(await deliverAt("2026-12-07T12:01:00-05:00"), 200);
    assert.equal(await deliverAt("2026-12-08T09:10:00-05:00"), 200);
    assert.equal(emails.length, 1, "the second delivery writes nothing");
    const { text } = (await remindOn("2026-12-08")).email;
    assert.ok(text.includes(`didn't confirm it, because ${WHY}; Printful is still processing its pictures. Settle that`), text);

    spoilDraft = () => {};
    const ready = (why: string) => `Printful draft #9001 isn't confirmed. ${why}. It finds nothing wrong now, so look it over and confirm it yourself.`;
    for (const day of ["2026-12-09", "2026-12-10"]) {
      const { email } = await remindOn(day);
      assert.ok(email.text.includes(ready(`The shop left this draft to you because ${WHY}`)), email.text);
      assert.doesNotMatch(email.text, /interrupted|went wrong/);
    }

    // As for a draft that an earlier version left to the owner, which didn't keep why.
    assert.ok(redisData.delete("note:printful-draft-why:cs_late"));
    const { email } = await remindOn("2026-12-11");
    assert.ok(email.text.includes(ready("The shop was interrupted while checking or confirming this order, or something was wrong with it before")), email.text);
    assert.equal(confirms(), 0);
  });

  it("but not if the shop can't tell what one of them said", async () => {
    spoilDraft = processing;
    assert.equal(await deliverAt("2026-12-07T12:01:00-05:00"), 200);
    redisDown = true;
    await remindOn("2026-12-08");
    redisDown = false;
    spoilDraft = () => {};
    assert.ok((await remindOn("2026-12-09")).email.text.includes(AGAIN));
    assert.equal(confirms(), 0);
  });

  it("goes by each reminder that could have named the order since", async () => {
    const { reminderMayHaveAsked } = await reminder;
    const cases: Array<[opened: string, since: string, now: string, mayHave: boolean]> = [
      // Paid on a Monday: Tuesday's reminder, at 14:00 UTC at the earliest, is the first to name it.
      ["2026-12-07T17:00:00Z", "2026-12-07T17:00:00Z", "2026-12-08T13:59:59Z", false],
      ["2026-12-07T17:00:00Z", "2026-12-07T17:00:00Z", "2026-12-08T14:00:00Z", true],
      ["2026-12-07T17:00:00Z", "2026-12-07T17:00:00Z", "2026-12-09T03:00:00Z", true],
      // Paid on a Friday, or before a holiday: no reminder names it until the next business day.
      ["2026-12-11T17:00:00Z", "2026-12-11T17:00:00Z", "2026-12-14T13:59:59Z", false],
      ["2026-12-11T17:00:00Z", "2026-12-11T17:00:00Z", "2026-12-14T14:00:00Z", true],
      ["2026-12-31T20:00:00Z", "2026-12-31T20:00:00Z", "2027-01-04T13:00:00Z", false],
      // Opened on a Monday and paid on Tuesday: before, during and after that day's reminder.
      ["2026-12-07T20:00:00Z", "2026-12-08T13:00:00Z", "2026-12-08T13:00:10Z", false],
      ["2026-12-07T20:00:00Z", "2026-12-08T14:30:00Z", "2026-12-08T14:30:10Z", true],
      ["2026-12-07T20:00:00Z", "2026-12-08T17:00:00Z", "2026-12-08T17:00:10Z", false],
      ["2026-12-07T20:00:00Z", "2026-12-08T17:00:00Z", "2026-12-09T14:00:00Z", true],
      // Seen as a draft by Tuesday's reminder.
      ["2026-12-07T17:00:00Z", "2026-12-08T16:00:00Z", "2026-12-09T13:00:00Z", false],
    ];
    for (const [opened, since, now, mayHave] of cases) {
      const order = { createdAt: new Date(opened) } as Parameters<typeof reminderMayHaveAsked>[0];
      assert.equal(reminderMayHaveAsked(order, new Date(since), new Date(now)), mayHave, `${opened}, ${since}, ${now}`);
    }
  });
});

describe("an order the webhook never got to, and Stripe's late delivery of its payment", () => {
  const MISSED: MadeUpOrder = { ...DRAFT, id: "missed", printful: undefined };
  const BY_HAND = /\(pi_missed\), so it is yours to place by hand/;
  const ownerEmails = () => emails.filter(({ to }) => [to].flat().includes("owner@example.com"));

  it("the email first: the shop doesn't send the order to Printful as well", async () => {
    orders = [MISSED];
    assert.match((await runOn("2026-12-08")).email.text, BY_HAND);
    assert.equal(await deliverPayment("missed"), 200);
    assert.deepEqual(created, []);
    const [, webhooks] = ownerEmails();
    assert.match(webhooks.text, /won't send it now/, "the webhook's own email agrees");
    assert.match(webhooks.subject, /place it by hand, unless you already have/);
    assert.match(webhooks.text, /First search Printful for reference pi_missed, [^\n]*\nIf it isn't there, place it with Printful by hand, unless you already have\./);
  });

  it("the email first, for an order the shop can't send itself: the webhook's email allows for it being placed", async () => {
    orders = [MISSED];
    delete process.env.PRINTFUL_API_TOKEN;
    await runOn("2026-12-08");
    assert.equal(await deliverPayment("missed"), 200);
    const [, webhooks] = ownerEmails();
    assert.match(webhooks.subject, /place it by hand, unless you already have/);
    assert.match(webhooks.text, /Automatic Printful orders are off: PRINTFUL_API_TOKEN isn't set/);
  });

  it("the key taken out after the shop sent the order: the webhook's first email says to search Printful before placing it", async () => {
    orders = [{ ...MISSED, printful: "pending", express: true }];
    delete process.env.PRINTFUL_API_TOKEN;
    assert.equal(await deliverPayment("missed"), 200);
    const [{ text }] = ownerEmails();
    assert.match(text, /^First search Printful for reference pi_missed, in case an earlier attempt got through\. If it's a draft there, and you haven't placed it by hand already, check it against this email, see that each item shows its picture, then confirm it instead\.\nIf it isn't there, place it with Printful by hand\. Automatic Printful orders are off: PRINTFUL_API_TOKEN isn't set\.$/m);
    assert.match(text, /Search Printful for reference pi_missed first\. If it isn't there, and you haven't placed it by hand already, place it with Printful/, "an express order's box too");
  });

  it("the delivery first: the shop sends it, and the email asks to confirm the draft", async () => {
    orders = [MISSED];
    assert.equal(await deliverPayment("missed"), 200);
    assert.deepEqual(created, ["pi_missed"]);
    const { email } = await runOn("2026-12-08");
    assert.match(email.text, /Printful draft #9001: not confirmed yet/);
    assert.doesNotMatch(email.text, BY_HAND);
  });

  it("the email fails: the owner still hears of the order, from the delivery or the next day's reminder", async () => {
    orders = [MISSED];
    resendAnswer = () => new Response("", { status: 500 });
    await assert.rejects(runOn("2026-12-08"));
    resendAnswer = null;
    assert.match((await runOn("2026-12-09")).email.text, BY_HAND);

    redisData.clear();
    emails = [];
    resendKeys.clear();
    resendAnswer = () => new Response("", { status: 500 });
    await assert.rejects(runOn("2026-12-08"));
    resendAnswer = null;
    assert.equal(await deliverPayment("missed"), 200);
    assert.deepEqual(created, [], "the failed email may have arrived all the same");
    assert.match(ownerEmails()[0].subject, /place it by hand, unless you already have/);
  });

  it("the email arrives but the mail service is slow to say so: the order isn't sent as well", async () => {
    orders = [MISSED];
    // As Resend answers a second try with the same key while the first is still being handled.
    resendAnswer = () => Response.json({ name: "concurrent_idempotent_requests" }, { status: 409 });
    assert.equal((await runOn("2026-12-08")).outcome.emailed, false);
    resendAnswer = null;
    assert.equal(await deliverPayment("missed"), 200);
    assert.deepEqual(created, []);
  });

  it("Redis fails right after the email: the order isn't sent as well", async () => {
    orders = [MISSED];
    slowResend = async () => void (redisDown = true);
    assert.match((await runOn("2026-12-08")).email.text, BY_HAND);
    slowResend = async () => {};
    redisDown = false;
    redisData.delete("lock:printful:pi_missed"); // it has run out
    assert.equal(await deliverPayment("missed"), 200);
    assert.deepEqual(created, []);
  });

  it("a delivery while the email is being sent: Stripe is asked to try later, and then nothing is made", async () => {
    orders = [MISSED];
    let status: number | undefined;
    slowResend = async () => {
      slowResend = async () => {};
      status = await deliverPayment("missed");
    };
    assert.match((await runOnAlone("2026-12-08")).text, BY_HAND);
    assert.equal(status, 500);
    assert.equal(await deliverPayment("missed"), 200);
    assert.deepEqual(created, []);
  });

  it("a delivery the reminder finds at work: the email doesn't ask for it by hand", async () => {
    orders = [MISSED];
    let email: { subject: string; text: string } | undefined;
    slowPrintful = async (_path, method) => {
      if (method !== "POST") return;
      slowPrintful = async () => {};
      email = await runOnAlone("2026-12-08");
    };
    assert.equal(await deliverPayment("missed"), 200);
    assert.deepEqual(created, ["pi_missed"]);
    assert.equal(email?.subject, "Check Printful yourself: 1 paid A-OK order");
    assert.match(email.text, /The shop may be sending this order to Printful right now/);
    assert.doesNotMatch(email.text, BY_HAND);
    assert.match((await runOn("2026-12-09")).email.text, /Printful draft #9001/);
  });

  it("a delivery between reading Printful's list and the email: the draft it made is what the email names", async () => {
    orders = [MISSED];
    slowPrintful = async (path) => {
      if (path !== "/orders?offset=0&limit=100") return;
      slowPrintful = async () => {};
      // The list was read a moment before the order is made.
      printfulAnswer = () => {
        printfulAnswer = null;
        return Response.json({ result: [] });
      };
    };
    let delivered = false;
    const get = redisData.get.bind(redisData);
    redisData.get = (key) => {
      if (key.startsWith("once:waiting-order:") && !delivered) {
        delivered = true;
        orders = [{ ...MISSED, printful: "draft" }];
      }
      return get(key);
    };
    try {
      assert.match((await runOn("2026-12-08")).email.text, /Printful draft #9001: not confirmed yet/);
      assert.ok(delivered);
    } finally {
      redisData.get = get;
    }
  });

  it("two reminders at the same moment: one email, and one hand-off at most", async () => {
    orders = [MISSED];
    const { remindOwnerOfWaitingOrders } = await reminder;
    const now = new Date("2026-12-08T10:00:00-05:00");
    await Promise.all([remindOwnerOfWaitingOrders(now, madeUpStripe()), remindOwnerOfWaitingOrders(now, madeUpStripe())]);
    assert.equal(emails.length, 1);
    const handedOff = redisData.get("once:printful-handed-off:cs_missed") === "done";
    assert.ok(handedOff || !BY_HAND.test(emails[0].text), "never asked for by hand without the hand-off");
    assert.ok(!Array.from(redisData.keys()).some((key) => key.startsWith("lock:")), "no lock is left behind");
  });

  it("with Printful unread, the email asks to place it if it isn't there, which is a hand-off too", async () => {
    orders = [MISSED];
    printfulAnswer = () => new Response("", { status: 503 });
    assert.match((await runOn("2026-12-08")).email.text, /If it isn't there, place it by hand/);
    printfulAnswer = null;
    assert.equal(await deliverPayment("missed"), 200);
    assert.deepEqual(created, []);
  });

  it("while the hand-off can't be recorded, a late delivery may still make the order, so the email says what to do with a draft that comes later", async () => {
    orders = [MISSED];
    slowPrintful = async (path) => void (redisDown = path.startsWith("/orders/@"));
    const { email } = await runOn("2026-12-08");
    assert.match(email.text, /look again tomorrow before you place it by hand\. After you've placed it, delete any draft the shop still makes/);
    slowPrintful = async () => {};
    redisDown = false;
    redisData.delete("lock:printful:pi_missed"); // it has run out
    assert.equal(await deliverPayment("missed"), 200);
    assert.deepEqual(created, ["pi_missed"], "the shop sends it after all");
    orders = [{ ...MISSED, printful: "draft", made: "2026-12-08T17:36:00-05:00" }];
    const next = (await runOn("2026-12-09")).email.text;
    assert.match(next, /already placed this as a separate order, delete this one[^]*Printful draft #9001: not confirmed yet/);
  });

  it("if the hand-off can't be recorded, the email doesn't ask for it by hand until the next day", async () => {
    orders = [{ ...MISSED, paid: "2026-12-10T12:00:00-05:00" }]; // a Thursday: named on Friday, then on Monday
    slowPrintful = async (path) => void (redisDown = path.startsWith("/orders/@"));
    const { email } = await runOn("2026-12-11");
    assert.match(email.text, /If it isn't there, look again tomorrow before you place it by hand/);
    assert.doesNotMatch(email.text, BY_HAND);
    slowPrintful = async () => {};
    redisDown = false;
    redisData.delete("lock:printful:pi_missed"); // it has run out
    assert.match((await runOn("2026-12-12")).email.text, BY_HAND);
    assert.equal(redisData.get("once:printful-handed-off:cs_missed"), "done");
  });
});

/** Like runOn, for a run that overlaps with a delivery: gives the one email the reminder sent. */
async function runOnAlone(day: string) {
  const { remindOwnerOfWaitingOrders } = await reminder;
  const outcome = await remindOwnerOfWaitingOrders(new Date(`${day}T10:00:00-05:00`), madeUpStripe());
  assert.equal(outcome.emailed, true);
  return emails.filter(({ subject }) => /waiting for you|Check Printful/.test(subject)).at(-1)!;
}

describe("a service that is slow", () => {
  /** One whole daily run on a made-up clock: how many seconds it takes, up to 100. */
  async function secondsOfARun(): Promise<number> {
    const { runDailyReminder } = await reminder;
    const settle = async () => {
      for (let i = 0; i < 25; i++) await new Promise((resolve) => setImmediate(resolve));
    };
    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      let done = false;
      void runDailyReminder(new Date("2026-12-08T14:20:00Z"), madeUpStripe()).then(() => (done = true));
      for (let tenths = 0; tenths < 1000; tenths += 5) {
        await settle();
        if (done) return tenths / 10;
        mock.timers.tick(500);
      }
      return 100;
    } finally {
      mock.timers.reset();
    }
  }
  const named = () => emails.map(({ subject }) => subject);
  const COULD_NOT_LOOK = ["The shop couldn't check for waiting A-OK orders"];

  beforeEach(() => {
    orders = [DRAFT, { ...DRAFT, id: "byhand", printful: undefined }];
  });

  const inTime = (seconds: number) => assert.ok(seconds < 57, `${seconds} seconds of the route's 60`);

  it("Stripe never answers for its list: the email says it couldn't look", async () => {
    slowStripe = never;
    inTime(await secondsOfARun());
    assert.deepEqual(named(), COULD_NOT_LOOK);
  });

  it("Stripe never answers for one order's items: the same", async () => {
    slowStripe = (path) => (path.includes("cs_byhand/line_items") ? never() : Promise.resolve());
    inTime(await secondsOfARun());
    assert.deepEqual(named(), COULD_NOT_LOOK);
  });

  it("Stripe takes 4 seconds for each answer: a dozen orders are still named", async () => {
    pageSize = 100;
    orders = Array.from({ length: 12 }, (_, i) => ({ ...DRAFT, id: `n${i}` }));
    slowStripe = () => wait(4000);
    inTime(await secondsOfARun());
    assert.deepEqual(named(), ["Due by Wednesday, December 9: 12 paid A-OK orders waiting for you"]);
  });

  it("Printful takes 21 seconds for each answer, or never answers: the orders are named, to check there", async () => {
    for (const slow of [() => wait(21_000), never]) {
      emails = [];
      resendKeys.clear();
      redisData.clear();
      slowPrintful = slow;
      inTime(await secondsOfARun());
      assert.deepEqual(named(), ["Check Printful yourself: 2 paid A-OK orders"]);
      assert.match(emails[0].text, /Why it couldn't read Printful: Reading Printful took longer than 10 seconds/);
    }
  });

  it("Printful gives its list but never answers for one order: only that one is unsure", async () => {
    slowPrintful = (path) => (path.startsWith("/orders/@") ? never() : Promise.resolve());
    inTime(await secondsOfARun());
    assert.deepEqual(named(), ["Due by Wednesday, December 9: 2 paid A-OK orders waiting for you"]);
    assert.match(emails[0].text, /Printful draft #9001/);
    assert.match(emails[0].text, /Look for reference pi_byhand there/);
    assert.equal(redisData.has("once:printful-handed-off:cs_byhand"), false);
  });

  it("the mail service doesn't answer once: the second try sends the email", async () => {
    slowResend = async () => {
      slowResend = async () => {};
      await never();
    };
    inTime(await secondsOfARun());
    assert.equal(emails.length, 1);
    assert.equal(redisData.get("once:printful-handed-off:cs_byhand"), "done");
  });

  it("the mail service never answers: the log says so", async () => {
    slowResend = never;
    inTime(await secondsOfARun());
    assert.ok(logs.some((line) => line.startsWith("Waiting orders check failed: Error: Sending the email took longer")), logs.join("\n"));
  });

  it("Redis never answers: the email goes out all the same", async () => {
    redisHangs = true;
    inTime(await secondsOfARun());
    assert.equal(emails.length, 1);
    assert.match(emails[0].text, /Printful draft #9001/);
    assert.match(emails[0].text, /Look for reference pi_byhand there/);
  });

  it("Printful never answers about the key: the reminder goes out, and no email blames the key", async () => {
    keyAnswer = never;
    inTime(await secondsOfARun());
    assert.deepEqual(named(), ["Due by Wednesday, December 9: 2 paid A-OK orders waiting for you"]);
    assert.ok(logs.some((line) => line.startsWith("Printful key check failed: Error: Asking Printful about the key took longer than 5 seconds")));
  });

  it("a refused key while Redis never answers: the owner hears of both all the same", async () => {
    keyAnswer = () => new Response("", { status: 401 });
    redisHangs = true;
    inTime(await secondsOfARun());
    assert.equal(emails.length, 2);
    assert.ok(named().some((subject) => subject.startsWith("Printful refused the shop's key")), named().join("\n"));
  });

  it("everything is as slow as it may be at once: it still ends in time", async () => {
    keyAnswer = async () => {
      await wait(4_900);
      return new Response("", { status: 401 });
    };
    pageSize = 100;
    slowStripe = (path) => wait(path.endsWith("line_items") ? 6_500 : 6_900);
    slowPrintful = (path) => (path.startsWith("/orders/@") ? never() : wait(9_900));
    slowResend = never;
    redisHangs = true;
    inTime(await secondsOfARun());
    assert.ok(logs.some((line) => line.startsWith("Waiting orders check failed")));
  });
});

describe("a confirmed order that hasn't shipped", () => {
  // Paid Monday 7 December: 2 business days to place it, 5 to make it, 5 to ship it.
  it("is named the day after it had to ship, and once more when the buyer's time is up", async () => {
    orders = [{ ...DRAFT, printful: "inprocess" }];
    const named = [];
    for (let day = 8; day <= 31; day++) {
      const date = `2026-12-${String(day).padStart(2, "0")}`;
      if ((await runOn(date)).email) named.push(date);
    }
    assert.deepEqual(named, ["2026-12-17", "2026-12-24"]);
    const [first, second] = emails;
    assert.equal(first.subject, "Not shipped in time: 1 paid A-OK order");
    assert.match(first.text, /NOT SHIPPED: it had to ship by Wednesday, December 16 to be sure to arrive by Wednesday, December 23, .* Write to them with a new date and the choice of a full refund\./);
    assert.match(first.text, /Printful order #9001 is confirmed, but Printful doesn't show it as shipped yet/);
    assert.match(first.text, /We now expect it to reach you by Monday, January 4/);
    assert.match(first.text, /you still pay Printful after a refund/);
    assert.doesNotMatch(first.text, /waiting for you|print files/);
    assert.match(second.text, /NOT SHIPPED: the buyer was told to expect it by Wednesday, December 23\./);
  });

  it("express has the same day to ship by, as its slowest shipping is shorter but so is its promise", async () => {
    orders = [{ ...DRAFT, printful: "pending", express: true }];
    assert.match((await runOn("2026-12-17")).email.text, /had to ship by Wednesday, December 16 to be sure to arrive by Monday, December 21/);
  });

  it("isn't named once it has shipped, even in part", async () => {
    for (const printful of ["fulfilled", "partial"]) {
      orders = [{ ...DRAFT, printful }];
      assert.equal((await runOn("2026-12-28")).email, undefined, printful);
    }
  });

  it("shares the day's one email with the orders waiting for the owner, after them", async () => {
    orders = [{ ...DRAFT, id: "slow", printful: "inprocess" }, { ...DRAFT, paid: "2026-12-16T12:00:00-05:00" }];
    const { email } = await runOn("2026-12-17");
    assert.equal(email.subject, "Due by Friday, December 18: 1 paid A-OK order waiting for you, and 1 not shipped in time");
    assert.ok(email.text.indexOf("Printful draft #9002") < email.text.indexOf("Printful order #9001"));
  });
});

describe("when something can't be read or sent", () => {
  it("Printful failing: the owner hears once per stage, not every day", async () => {
    orders = [DRAFT];
    printfulAnswer = () => Response.json({ error: { message: "Bad key test-printful-token for ada@example.com" } }, { status: 401 });
    const { email } = await runOn("2026-12-08");
    assert.equal(email.subject, "Check Printful yourself: 1 paid A-OK order");
    assert.match(email.text, /Look for reference pi_draft1 in Printful/);
    assert.match(email.text, /Why it couldn't read Printful: .*401/);
    for (const text of [email.text, ...logs]) assert.doesNotMatch(text, /test-printful-token|ada@example/);
    const later = [];
    for (const day of ["09", "10", "11", "12", "13", "14"]) if ((await runOn(`2026-12-${day}`)).email) later.push(day);
    assert.deepEqual(later, ["09", "10"]);
    const [lastDay, late] = emails.slice(-2);
    assert.equal(lastDay.subject, "Today is the last day if not confirmed yet: check Printful yourself for 1 paid A-OK order");
    assert.doesNotMatch(lastDay.text, /running late|refund/);
    assert.equal(late.subject, "Late if not confirmed yet: check Printful yourself for 1 paid A-OK order");
    assert.doesNotMatch(late.text, /LATE|waiting for you/, "it may well be confirmed, so nothing says that it is late");
    printfulAnswer = null;
    assert.match((await runOn("2026-12-15")).email.text, /Printful draft #9001/, "back to every day once Printful answers");
  });

  it("Printful failing: a late order keeps its letter to the buyer, with when not to send it, and one that isn't late gets none", async () => {
    const LETTER = /\nSend this only if the order was still waiting today, or was confirmed or placed by hand after Wednesday, December 9 and you haven't written to them since\. US rules [^\n]*\nTo: ada@example\.com\n\nHi,\n\nYour A-OK order from Monday, December 7 [^\n]* is running late, and we're sorry\.\n\nWe now expect it to reach you by Thursday, December 24\./;
    for (const how of ["Printful down", "Redis down too", "no key"]) {
      redisData.clear();
      resendKeys.clear();
      orders = [DRAFT, { ...DRAFT, id: "young", paid: "2026-12-09T12:00:00-05:00" }];
      printfulAnswer = () => new Response("", { status: 503 });
      redisDown = how === "Redis down too";
      if (how === "no key") delete process.env.PRINTFUL_API_TOKEN;
      const { email } = await runOn("2026-12-10");
      redisDown = false;
      assert.equal(email.subject, "Late if not confirmed yet: check Printful yourself for 2 paid A-OK orders", how);
      assert.match(email.text, LETTER, how);
      assert.match(email.text, /\nOnly if the order was still waiting today and you've already given this buyer a later date: then silence no longer counts as a yes, so send this instead\. Don't confirm or place it before they say yes\.\nTo: ada@example\.com\n/, how);
      assert.equal(email.text.match(/is running late/g)?.length, 2, "the first letter and the one for a second delay, of the late order alone");
      assert.ok(email.text.lastIndexOf("is running late") < email.text.indexOf("Paid Wednesday, December 9"), how);
      assert.match(email.html, /<p>Send this only if the order was still waiting[^]*<a href="mailto:ada%40example\.com/);
    }
  });

  it("Printful answering: a late order there is surely not confirmed, so its title and letters put no such condition", async () => {
    for (const printful of ["draft", "failed", "onhold"]) {
      orders = [{ ...DRAFT, printful }];
      resendKeys.clear();
      const { email } = await runOn("2026-12-10");
      assert.equal(email.subject, "Late: 1 paid A-OK order waiting for you");
      assert.doesNotMatch(email.text, /Send this only if|still waiting today/, printful);
      assert.match(email.text, /\nUS rules [^\n]*\nTo: [^]*\nOnly if you've already given this buyer a later date: /, printful);
    }
  });

  it("Printful's reason is logged with the shared masking, and the email gives it whole", async () => {
    const said = "Ada Buyer, 1 Main St, Portland 97201 can't be read";
    const refused = () => Response.json({ error: { message: said } }, { status: 400 });
    orders = [{ ...DRAFT, printful: undefined }];
    printfulAnswer = refused;
    assert.ok((await runOn("2026-12-10")).email.text.includes(said));
    assert.ok(logs.some((line) => line.endsWith("GET /orders: 400 [name], [address], [address] [address] can't be read")), logs.join("\n"));

    // The list can be read, but not the one order as the shop makes sure of it.
    redisData.clear();
    resendKeys.clear();
    logs.length = 0;
    printfulAnswer = null;
    slowPrintful = async (path) => void (printfulAnswer = path.startsWith("/orders/@") ? refused : null);
    assert.ok((await runOn("2026-12-10")).email);
    assert.ok(logs.some((line) => line.includes("[name], [address], [address] [address] can't be read")), logs.join("\n"));
    for (const line of logs) assert.doesNotMatch(line, /Ada|Buyer|Main St|Portland|97201/);
  });

  it("Printful failing: an order whose time is up has most likely arrived, so it isn't named", async () => {
    orders = [{ ...DRAFT, printful: "fulfilled" }];
    printfulAnswer = () => new Response("", { status: 503 });
    assert.equal((await runOn("2027-01-05")).email, undefined);
  });

  it("an answer from Printful that isn't a list counts as failing", async () => {
    orders = [DRAFT];
    for (const body of ["", "<html>", "{}", '{"result":{}}', '{"result":[{}]}']) {
      redisData.clear();
      resendKeys.clear();
      printfulAnswer = () => new Response(body, { status: 200 });
      assert.match((await runOn("2026-12-08")).email.text, /can't read Printful/, body);
    }
  });

  it("Stripe failing: the owner hears once a week", async () => {
    stripeDown = true;
    assert.match((await runOn("2026-12-08")).email.subject, /couldn't check for waiting/);
    assert.equal((await runOn("2026-12-09")).email, undefined);
    assert.ok(logs.length > 0);
    for (const line of logs) assert.doesNotMatch(line, /ada@example/);
  });

  it("Stripe failing in a second run on a day whose email has gone out: the owner hears the next day", async () => {
    orders = [DRAFT];
    assert.ok((await runOn("2026-12-08")).email);
    stripeDown = true;
    assert.equal((await runOn("2026-12-08")).email, undefined);
    assert.match((await runOn("2026-12-09")).email.subject, /couldn't check for waiting/);
    assert.equal((await runOn("2026-12-10")).email, undefined, "still once a week");
  });

  it("an email that fails is tried again the next day", async () => {
    orders = [{ ...DRAFT, printful: undefined }];
    resendAnswer = () => new Response("ada@example.com refused", { status: 500 });
    await assert.rejects(runOn("2026-12-10"), /^Error: Resend answered 500$/);
    resendAnswer = null;
    assert.ok((await runOn("2026-12-11")).email);
  });
});

describe("the daily look at the shop's Printful key", () => {
  const SUBJECT = "Printful refused the shop's key: orders can't go through by themselves";
  const refuses = () => Response.json({ code: 401, result: "Bad key test-printful-token" }, { status: 401 });
  /** One whole daily run, as Vercel's call makes it: the subjects of the emails it sent. */
  async function dailyRun(day: string): Promise<string[]> {
    const { runDailyReminder } = await reminder;
    const before = emails.length;
    await runDailyReminder(new Date(`${day}T14:20:00Z`), madeUpStripe());
    for (const { to } of emails.slice(before)) assert.deepEqual(to, ["owner@example.com"], "only the owner is written to");
    return emails.slice(before).map(({ subject }) => subject);
  }
  /** A week later, Redis has dropped what it was to keep for seven days. */
  const aWeekPasses = () => {
    for (const key of Array.from(redisData.keys())) if (key.startsWith("rate:")) redisData.delete(key);
  };
  const keyLog = () => logs.filter((line) => line.startsWith("Printful key"));

  it("a key that works: no email, and the log says so", async () => {
    assert.deepEqual(await dailyRun("2026-12-08"), []);
    assert.equal(keyLooks, 1);
    assert.deepEqual(keyLog(), ["Printful key (PRINTFUL_API_TOKEN): works."]);
  });

  it("a refused key: the owner hears that day with no order waiting, then once a week", async () => {
    keyAnswer = refuses;
    assert.deepEqual(await dailyRun("2026-12-08"), [SUBJECT]);
    const [{ text, html }] = emails;
    for (const body of [text, html]) {
      assert.match(body, /Buyers can still pay\./);
      assert.match(body, /it emails you each one to place by hand/);
      assert.match(body, /https:\/\/developers\.printful\.com/);
      assert.match(body, /Edit PRINTFUL_API_TOKEN/);
    }
    for (const said of [text, html, ...logs, ...Array.from(redisData.keys())]) assert.doesNotMatch(said, /test-printful-token/);
    for (const day of ["2026-12-08", "2026-12-09", "2026-12-14"]) assert.deepEqual(await dailyRun(day), [], day);
    aWeekPasses();
    assert.deepEqual(await dailyRun("2026-12-15"), [SUBJECT]);
  });

  it("a new key that is refused too: the owner hears at once", async () => {
    keyAnswer = refuses;
    await dailyRun("2026-12-08");
    process.env.PRINTFUL_API_TOKEN = "another-printful-token";
    assert.deepEqual(await dailyRun("2026-12-09"), [SUBJECT]);
  });

  it("Printful busy, down, unreachable or answering anything but a refusal: no email", async () => {
    const answers: Array<[() => Response | Promise<Response>, string]> = [
      ...[302, 400, 403, 404, 408, 429, 500, 502, 503].map((status): [() => Response, string] => [
        () => new Response(status === 302 ? null : "{}", { status }),
        `couldn't tell, Printful answered ${status}`,
      ]),
      [() => Promise.reject(new TypeError("no route for test-printful-token")), "couldn't tell, Printful gave no answer"],
    ];
    for (const [answer, words] of answers) {
      redisData.clear();
      logs.length = 0;
      keyAnswer = answer;
      assert.deepEqual(await dailyRun("2026-12-08"), [], words);
      assert.deepEqual(keyLog(), [`Printful key (PRINTFUL_API_TOKEN): ${words}.`]);
      for (const line of logs) assert.doesNotMatch(line, /test-printful-token/);
    }
  });

  it("the day's reminder of waiting orders still goes out beside it", async () => {
    orders = [DRAFT];
    keyAnswer = refuses;
    assert.deepEqual((await dailyRun("2026-12-08")).sort(), ["Due by Wednesday, December 9: 1 paid A-OK order waiting for you", SUBJECT]);
  });

  it("is told of even when the reminder itself fails", async () => {
    orders = [DRAFT];
    keyAnswer = async () => {
      await wait(50);
      return refuses();
    };
    let sends = 0;
    // The reminder's two tries fail; the email about the key comes after them.
    slowResend = async () => void (resendAnswer = ++sends <= 2 ? () => new Response("", { status: 500 }) : null);
    assert.deepEqual(await dailyRun("2026-12-08"), [SUBJECT]);
    assert.ok(logs.some((line) => line.startsWith("Waiting orders check failed: Error: Resend answered 500")));
  });

  it("an email that fails is tried again the next day", async () => {
    keyAnswer = refuses;
    resendAnswer = () => new Response("", { status: 500 });
    assert.deepEqual(await dailyRun("2026-12-08"), []);
    assert.ok(logs.some((line) => line.startsWith("Printful key check failed: Error: Resend answered 500")));
    resendAnswer = null;
    assert.deepEqual(await dailyRun("2026-12-09"), [SUBJECT]);
  });

  it("isn't asked about when there is no key, no Redis or on a preview build", async () => {
    keyAnswer = refuses;
    for (const [name, value] of [["PRINTFUL_API_TOKEN", ""], ["REDIS_URL", ""], ["VERCEL_ENV", "preview"]]) {
      const before = process.env[name];
      process.env[name] = value;
      assert.deepEqual(await dailyRun("2026-12-08"), [], name);
      process.env[name] = before ?? "";
    }
    assert.equal(keyLooks, 0);
  });
});

describe("the daily address", () => {
  const call = async (authorization?: string) => {
    const { GET } = await import("../app/api/orders/waiting/route");
    const response = await GET(new NextRequest("https://a-ok.ai/api/orders/waiting", { headers: authorization ? { authorization } : {} }));
    return { status: response.status, body: await response.json() };
  };
  const at = (time: string) => mock.timers.enable({ apis: ["Date"], now: new Date(time) });
  afterEach(() => mock.timers.reset());

  // No Stripe key here, so a call that acts sends the "couldn't check" email.
  it("gives the same answer whatever happens, and acts only in Vercel's hours", async () => {
    for (const time of ["2026-12-08T00:00:00Z", "2026-12-08T05:01:00Z", "2026-12-08T13:59:59Z", "2026-12-08T16:00:00Z"]) {
      at(time);
      assert.deepEqual(await call(), { status: 200, body: { ok: true } });
      mock.timers.reset();
    }
    assert.equal(redisData.size + emails.length, 0, "outside the hours it doesn't even reach Redis");
    at("2026-12-08T14:59:00Z");
    assert.deepEqual(await call(), { status: 200, body: { ok: true } });
    assert.equal(emails.length, 1);
    resendAnswer = () => new Response("", { status: 500 });
    redisData.clear();
    assert.deepEqual(await call(), { status: 200, body: { ok: true } }, "a failure shows in the logs alone");
    assert.ok(logs.some((line) => line.startsWith("Waiting orders check failed: Error: Resend answered 500")));
  });

  it("called over and over, sends one email and reads Printful three times at most", async () => {
    const { runDailyReminder } = await reminder;
    const stripe = madeUpStripe();
    orders = [DRAFT];
    for (let i = 0; i < 20; i++) await runDailyReminder(new Date("2026-12-08T14:20:00Z"), stripe);
    assert.equal(emails.length, 1);
    assert.equal(printfulCalls.length, 3);
    await runDailyReminder(new Date("2026-12-09T14:20:00Z"), stripe);
    assert.equal(emails.length, 2, "the next day's email still goes out");
  });

  it("does nothing on a preview build", async () => {
    process.env.VERCEL_ENV = "preview";
    at("2026-12-08T14:20:00Z");
    assert.equal((await call()).status, 200);
    assert.equal(emails.length, 0);
  });

  it("once CRON_SECRET is set, refuses anyone without it", async () => {
    process.env.CRON_SECRET = "a-long-test-secret-1234";
    at("2026-12-08T14:20:00Z");
    for (const header of [undefined, "Bearer ", "Bearer wrong-secret-123456", "a-long-test-secret-1234"]) {
      assert.equal((await call(header)).status, 401, String(header));
    }
    assert.equal(emails.length, 0);
    assert.equal((await call("Bearer a-long-test-secret-1234")).status, 200);
    assert.equal(emails.length, 1);
  });

  it("is what vercel.json calls, once a day, in the first of its hours", async () => {
    const { REMINDER_HOURS_UTC } = await reminder;
    const { crons } = JSON.parse(readFileSync("vercel.json", "utf8"));
    assert.deepEqual(crons, [{ path: "/api/orders/waiting", schedule: `0 ${REMINDER_HOURS_UTC[0]} * * *` }]);
  });

  it("the build log says whether it can reach the owner", async () => {
    const { waitingOrdersLine } = await reminder;
    const set = { RESEND_API_KEY: "re_x", ORDER_NOTIFICATION_EMAIL: "o@example.com" };
    assert.equal(waitingOrdersLine(set), "Daily reminder of waiting orders: on.");
    assert.match(waitingOrdersLine({ ...set, RESEND_API_KEY: "" }), /off, missing RESEND_API_KEY\./);
  });
});

describe("business days", () => {
  it("knows the US federal holidays, and the weekday one on a weekend is observed", () => {
    const holidays = [
      "2027-01-01", "2027-01-18", "2027-02-15", "2027-05-31", "2027-06-18", "2027-07-05",
      "2027-09-06", "2027-10-11", "2027-11-11", "2027-11-25", "2027-12-24", "2027-12-31",
    ];
    const found = [];
    for (let day = Date.UTC(2027, 0, 1); day <= Date.UTC(2027, 11, 31); day += 86_400_000) {
      const date = new Date(day);
      if (date.getUTCDay() % 6 !== 0 && isPublicHoliday(date.toISOString().slice(0, 10))) found.push(date.toISOString().slice(0, 10));
    }
    assert.deepEqual(found, holidays);
  });

  it("counts from the day itself", () => {
    assert.equal(addWorkingDays("2026-12-24", 0), "2026-12-24");
    assert.equal(addWorkingDays("2026-11-25", 1), "2026-11-27");
  });
});
