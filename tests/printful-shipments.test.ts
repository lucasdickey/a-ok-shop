import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import {
  handleShippedEvent,
  parsePrintfulEvent,
  safeTrackingUrl,
  shippedEmail,
  webhookSecretMatches,
  type BuyerEmail,
  type PrintfulOrderDetail,
  type ShippedEvent,
} from "../app/lib/printful-shipments";
import type { PrintfulSettings } from "../app/lib/printful";
import { POST as printfulWebhook } from "../app/api/printful/webhook/route";

/* ------------------------------------------------------------------ fixtures */

const SECRET = "s3cret-0123456789abcdef0123456789abcdef";
const SETTINGS: PrintfulSettings = {
  token: "test-printful-token",
  // REDIS_URL set: the tests stand in for Redis's send-once claim with memoryOnce.
  redis: true,
  autoConfirm: false,
  sendTestOrders: false,
  siteUrl: "https://a-ok.ai",
};

const BUYER_EMAIL = "ada@example.com";

function printfulOrder(overrides: Partial<PrintfulOrderDetail> = {}): PrintfulOrderDetail {
  return {
    id: 112233,
    external_id: "pi_3QabcdEFGHijklMNOPqrst12",
    status: "fulfilled",
    recipient: { name: "Ada Buyer", email: BUYER_EMAIL },
    items: [
      { id: 1, name: "A-OK Sovereign Tee - M / Black", quantity: 1 },
      { id: 2, name: "Zero-Shot Hoodie - L / Bone", quantity: 2 },
    ],
    shipments: [
      {
        id: 5551,
        carrier: "USPS",
        service: "First Class",
        tracking_number: "9400111899223456789012",
        tracking_url: "https://tools.usps.com/go/TrackConfirmAction?tLabels=9400111899223456789012",
        items: [{ item_id: 1, quantity: 1 }],
      },
    ],
    ...overrides,
  };
}

/** A package_shipped event as Printful's v1 webhook sends it (the fields the shop reads, plus some it ignores). */
function shippedBody(orderId: number | string = 112233, shipmentId: number | string = 5551, externalId = "pi_3QabcdEFGHijklMNOPqrst12") {
  return {
    type: "package_shipped",
    created: 1765180800,
    retries: 0,
    store: 12,
    data: {
      shipment: { id: shipmentId, carrier: "FORGED", tracking_url: "https://evil.example/track" },
      order: { id: orderId, external_id: externalId, recipient: { email: "someone-else@example.com" } },
    },
  };
}

const EVENT: ShippedEvent = { orderId: 112233, externalId: "pi_3QabcdEFGHijklMNOPqrst12", shipmentId: 5551 };

/** Answers Printful's GET /orders/<id> like the API. */
function printfulApi(order: PrintfulOrderDetail | null, status = 200) {
  const calls: string[] = [];
  const fetchImpl = async (url: string) => {
    calls.push(url);
    if (status !== 200) return new Response(JSON.stringify({ code: status, error: { message: "down" } }), { status });
    if (!order || !url.endsWith(`/orders/${order.id}`)) {
      return new Response(JSON.stringify({ code: 404, result: "Not found" }), { status: 404 });
    }
    return new Response(JSON.stringify({ code: 200, result: order }), { status: 200 });
  };
  return { fetchImpl, calls };
}

/** Behaves like runOnce in app/lib/kv with Redis: done keys are skipped, a failed run frees its key. */
function memoryOnce() {
  const done = new Set<string>();
  return async (key: string, fn: () => Promise<void>) => {
    if (done.has(key)) return;
    await fn();
    done.add(key);
  };
}

function outbox() {
  const sent: Array<{ to: string; email: BuyerEmail; key: string }> = [];
  return { sent, sendEmail: async (to: string, email: BuyerEmail, key: string) => void sent.push({ to, email, key }) };
}

/* ------------------------------------------------------------------ the webhook secret */

describe("webhook secret", () => {
  it("accepts only the shop's own secret", () => {
    assert.equal(webhookSecretMatches(SECRET, SECRET), true);
    assert.equal(webhookSecretMatches(`${SECRET}x`, SECRET), false);
    assert.equal(webhookSecretMatches("", SECRET), false);
    assert.equal(webhookSecretMatches(null, SECRET), false);
  });

  it("refuses everything while the secret is unset or short", () => {
    assert.equal(webhookSecretMatches("", ""), false);
    assert.equal(webhookSecretMatches("short", "short"), false);
    assert.equal(webhookSecretMatches(undefined, undefined), false);
  });
});

/* ------------------------------------------------------------------ reading an event */

describe("parsePrintfulEvent", () => {
  it("takes only the ids from a package_shipped event", () => {
    assert.deepEqual(parsePrintfulEvent(shippedBody()), { kind: "shipped", event: EVENT });
    assert.deepEqual(parsePrintfulEvent(shippedBody("112233", "5551")), { kind: "shipped", event: EVENT });
  });

  it("passes over other event types", () => {
    assert.deepEqual(parsePrintfulEvent({ type: "order_updated", data: {} }), { kind: "other", type: "order_updated" });
  });

  it("refuses an event without usable ids", () => {
    assert.equal(parsePrintfulEvent(null).kind, "invalid");
    assert.equal(parsePrintfulEvent({ data: {} }).kind, "invalid");
    assert.equal(parsePrintfulEvent(shippedBody(0)).kind, "invalid");
    assert.equal(parsePrintfulEvent(shippedBody(112233, "abc")).kind, "invalid");
  });

  it("reads an order placed by hand, which has no shop reference", () => {
    assert.deepEqual(parsePrintfulEvent(shippedBody(112233, 5551, "")), { kind: "shipped", event: { ...EVENT, externalId: null } });
    const odd = parsePrintfulEvent(shippedBody(112233, 5551, "../orders/1"));
    assert.equal(odd.kind === "shipped" && odd.event.externalId, null);
  });
});

/* ------------------------------------------------------------------ the email */

describe("shippedEmail", () => {
  it("names the package, the carrier and the tracking link", () => {
    const order = printfulOrder();
    const email = shippedEmail(order, order.shipments![0]);
    assert.equal(email.subject, "Your A-OK order has shipped");
    assert.match(email.text, /- 1 × A-OK Sovereign Tee - M \/ Black/);
    assert.doesNotMatch(email.text, /Zero-Shot Hoodie/, "only this package's items");
    assert.match(email.text, /Carrier: USPS, First Class/);
    assert.match(email.text, /Tracking number: 9400111899223456789012/);
    assert.match(email.text, /Track it: https:\/\/tools\.usps\.com\//);
    assert.match(email.text, /Questions: info@a-ok\.ai, from the address you ordered with\. No order number needed\./);
    assert.match(email.html, /<a href="https:\/\/tools\.usps\.com\/go\/TrackConfirmAction\?tLabels=9400111899223456789012">Track your package<\/a>/);
  });

  it("greets nobody by name and quotes no payment reference: on a gift, the name Printful holds isn't the buyer's", () => {
    const order = printfulOrder({ recipient: { name: "Maya Collins", email: BUYER_EMAIL } });
    const email = shippedEmail(order, order.shipments![0]);
    assert.match(email.text, /^Hi,\n/);
    assert.match(email.html, /<p>Hi,<\/p>/);
    for (const body of [email.text, email.html]) assert.doesNotMatch(body, /Maya|Collins|pi_3Q|112233|reference/i);
  });

  it("escapes what it shows and links only https", () => {
    const order = printfulOrder({
      recipient: { name: "<b>Ada</b>", email: BUYER_EMAIL },
      items: [{ id: 1, name: "<script>alert(1)</script>", quantity: 1 }],
    });
    const shipment = { ...order.shipments![0], carrier: "<i>USPS</i>", tracking_url: "javascript:alert(1)" };
    const email = shippedEmail(order, shipment);
    assert.doesNotMatch(email.html, /<script>|<i>|javascript:/);
    assert.match(email.html, /&lt;script&gt;/);
    assert.doesNotMatch(email.text, /Track it:/);
  });

  it("says so when a package has no tracking", () => {
    const order = printfulOrder();
    const shipment = { ...order.shipments![0], tracking_number: null, tracking_url: null };
    assert.match(shippedEmail(order, shipment).text, /This package has no tracking number\./);
  });

  it("keeps only https tracking links", () => {
    assert.equal(safeTrackingUrl("https://track.example/1"), "https://track.example/1");
    assert.equal(safeTrackingUrl("http://track.example/1"), null);
    assert.equal(safeTrackingUrl("not a url"), null);
    assert.equal(safeTrackingUrl(undefined), null);
  });
});

/* ------------------------------------------------------------------ handling one event */

describe("handleShippedEvent", () => {
  it("finds the store of an account-wide key when no store id is set", async () => {
    const api = printfulApi(printfulOrder());
    const seen: Array<string | undefined> = [];
    const refusal = "This endpoint requires `store_id`!";
    const fetchImpl = async (url: string, init: RequestInit) => {
      const store = (init.headers as Record<string, string>)["X-PF-Store-Id"];
      seen.push(`${new URL(url).pathname} ${store ?? "-"}`);
      if (url.endsWith("/stores")) return new Response(JSON.stringify({ code: 200, result: [{ id: 4242 }] }), { status: 200 });
      if (!store) return new Response(JSON.stringify({ code: 400, error: { message: refusal } }), { status: 400 });
      return api.fetchImpl(url);
    };
    const deps = { settings: { ...SETTINGS, token: "account-key-shipments" }, fetch: fetchImpl, sendEmail: outbox().sendEmail, once: memoryOnce() };
    assert.deepEqual(await handleShippedEvent(EVENT, deps), { status: "emailed", printfulId: 112233, shipmentId: 5551 });
    assert.deepEqual(seen, ["/orders/112233 -", "/stores -", "/orders/112233 4242"]);
  });

  it("emails the buyer once per package, from what Printful's API says", async () => {
    const api = printfulApi(printfulOrder());
    const mail = outbox();
    const once = memoryOnce();
    const deps = { settings: SETTINGS, fetch: api.fetchImpl, sendEmail: mail.sendEmail, once };

    assert.deepEqual(await handleShippedEvent(EVENT, deps), { status: "emailed", printfulId: 112233, shipmentId: 5551 });
    assert.deepEqual(await handleShippedEvent(EVENT, deps), { status: "emailed", printfulId: 112233, shipmentId: 5551 });

    assert.equal(mail.sent.length, 1, "a repeated event sends nothing");
    assert.equal(mail.sent[0].to, BUYER_EMAIL, "the address Printful holds, not one in the event");
    assert.equal(mail.sent[0].key, "printful-shipped-112233-5551");
    assert.match(api.calls[0], /^https:\/\/api\.printful\.com\/orders\/112233$/);
  });

  it("emails the buyer of an order placed by hand in Printful", async () => {
    const order = printfulOrder({ external_id: null });
    const mail = outbox();
    const outcome = await handleShippedEvent({ ...EVENT, externalId: null }, { settings: SETTINGS, fetch: printfulApi(order).fetchImpl, sendEmail: mail.sendEmail, once: memoryOnce() });
    assert.equal(outcome.status, "emailed");
    assert.match(mail.sent[0].email.text, /Your A-OK order has shipped/);
  });

  it("does nothing when the event's shop reference isn't the order's", async () => {
    const mail = outbox();
    const outcome = await handleShippedEvent({ ...EVENT, externalId: "pi_somethingElse" }, { settings: SETTINGS, fetch: printfulApi(printfulOrder()).fetchImpl, sendEmail: mail.sendEmail, once: memoryOnce() });
    assert.equal(outcome.status, "skipped");
    assert.equal(mail.sent.length, 0);
  });

  it("emails again for a second package of the same order", async () => {
    const order = printfulOrder();
    order.shipments!.push({ id: 5552, carrier: "UPS", tracking_number: "1Z999", tracking_url: "https://ups.example/1Z999", items: [{ item_id: 2, quantity: 2 }] });
    const mail = outbox();
    const deps = { settings: SETTINGS, fetch: printfulApi(order).fetchImpl, sendEmail: mail.sendEmail, once: memoryOnce() };

    await handleShippedEvent(EVENT, deps);
    await handleShippedEvent({ ...EVENT, shipmentId: 5552 }, deps);
    assert.equal(mail.sent.length, 2);
    assert.match(mail.sent[1].email.text, /2 × Zero-Shot Hoodie/);
  });

  it("does nothing for an order Printful doesn't have, or one whose id doesn't match", async () => {
    const mail = outbox();
    const missing = await handleShippedEvent(EVENT, { settings: SETTINGS, fetch: printfulApi(null).fetchImpl, sendEmail: mail.sendEmail, once: memoryOnce() });
    assert.equal(missing.status, "skipped");
    const otherId = await handleShippedEvent({ ...EVENT, orderId: 999 }, { settings: SETTINGS, fetch: printfulApi(printfulOrder()).fetchImpl, sendEmail: mail.sendEmail, once: memoryOnce() });
    assert.equal(otherId.status, "skipped");
    assert.equal(mail.sent.length, 0);
  });

  it("skips an order with no usable buyer email", async () => {
    const mail = outbox();
    const order = printfulOrder({ recipient: { name: "Ada", email: "not-an-email" } });
    const outcome = await handleShippedEvent(EVENT, { settings: SETTINGS, fetch: printfulApi(order).fetchImpl, sendEmail: mail.sendEmail, once: memoryOnce() });
    assert.equal(outcome.status, "skipped");
    assert.equal(mail.sent.length, 0);
  });

  it("asks for a retry when Printful or the email fails, and sends on the retry", async () => {
    const order = printfulOrder();
    const once = memoryOnce();
    const down = await handleShippedEvent(EVENT, { settings: SETTINGS, fetch: printfulApi(order, 503).fetchImpl, sendEmail: outbox().sendEmail, once });
    assert.equal(down.status, "retry");

    const noShipmentYet = await handleShippedEvent(EVENT, { settings: SETTINGS, fetch: printfulApi(printfulOrder({ shipments: [] })).fetchImpl, sendEmail: outbox().sendEmail, once });
    assert.equal(noShipmentYet.status, "retry");

    const failing = await handleShippedEvent(EVENT, {
      settings: SETTINGS,
      fetch: printfulApi(order).fetchImpl,
      sendEmail: async () => { throw new Error("Resend answered 500"); },
      once,
    });
    assert.equal(failing.status, "retry");

    const mail = outbox();
    assert.equal((await handleShippedEvent(EVENT, { settings: SETTINGS, fetch: printfulApi(order).fetchImpl, sendEmail: mail.sendEmail, once })).status, "emailed");
    assert.equal(mail.sent.length, 1);
  });

  it("masks the buyer's email in a retry's reason, which the route logs", async () => {
    const lookupFailed = await handleShippedEvent(EVENT, {
      settings: SETTINGS,
      fetch: async () => { throw new Error(`connect failed for order of ${BUYER_EMAIL}`); },
      sendEmail: outbox().sendEmail,
      once: memoryOnce(),
    });
    const sendFailed = await handleShippedEvent(EVENT, {
      settings: SETTINGS,
      fetch: printfulApi(printfulOrder()).fetchImpl,
      sendEmail: async () => { throw new Error(`422 {"message":"bad to: ${BUYER_EMAIL}"}`); },
      once: memoryOnce(),
    });
    for (const outcome of [lookupFailed, sendFailed]) {
      assert.equal(outcome.status, "retry");
      const reason = (outcome as { reason: string }).reason;
      assert.ok(!reason.includes(BUYER_EMAIL), `reason must not hold the buyer's email: ${reason}`);
      assert.match(reason, /\[email\]/);
    }
  });

  it("asks for a retry while there's no Printful token to look the order up", async () => {
    const outcome = await handleShippedEvent(EVENT, { settings: { ...SETTINGS, token: undefined }, sendEmail: outbox().sendEmail, once: memoryOnce() });
    assert.equal(outcome.status, "retry");
  });
});

/* ------------------------------------------------------------------ the route */

describe("POST /api/printful/webhook", () => {
  const saved: Record<string, string | undefined> = {};
  const KEYS = ["PRINTFUL_WEBHOOK_SECRET", "PRINTFUL_API_TOKEN", "PRINTFUL_STORE_ID", "RESEND_API_KEY", "REDIS_URL", "ORDER_EMAIL_FROM"];
  const realFetch = globalThis.fetch;
  let resendBodies: Array<Record<string, unknown>>;
  let resendKeys: string[];
  let logged: string[];
  const realLog = { log: console.log, warn: console.warn, error: console.error };

  beforeEach(() => {
    for (const key of KEYS) saved[key] = process.env[key];
    process.env.PRINTFUL_WEBHOOK_SECRET = SECRET;
    process.env.PRINTFUL_API_TOKEN = "test-printful-token";
    process.env.RESEND_API_KEY = "re_test";
    delete process.env.PRINTFUL_STORE_ID;
    delete process.env.REDIS_URL;
    delete process.env.ORDER_EMAIL_FROM;
    resendBodies = [];
    resendKeys = [];
    logged = [];
    const order = printfulOrder();
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("https://api.resend.com/")) {
        resendBodies.push(JSON.parse(String(init?.body)));
        resendKeys.push(new Headers(init?.headers).get("Idempotency-Key") ?? "");
        return new Response(JSON.stringify({ id: "email_1" }), { status: 200 });
      }
      return printfulApi(order).fetchImpl(url);
    }) as typeof fetch;
    for (const level of ["log", "warn", "error"] as const) {
      console[level] = (...args: unknown[]) => void logged.push(args.map(String).join(" "));
    }
  });

  afterEach(() => {
    for (const key of KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    globalThis.fetch = realFetch;
    Object.assign(console, realLog);
  });

  function post(body: unknown, token: string | null = SECRET) {
    const query = token === null ? "" : `?token=${encodeURIComponent(token)}`;
    return new NextRequest(`https://a-ok.ai/api/printful/webhook${query}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  }

  it("is off until a secret is set", async () => {
    delete process.env.PRINTFUL_WEBHOOK_SECRET;
    assert.equal((await printfulWebhook(post(shippedBody()))).status, 503);
    assert.equal(resendBodies.length, 0);
  });

  it("refuses a request without the secret", async () => {
    assert.equal((await printfulWebhook(post(shippedBody(), null))).status, 401);
    assert.equal((await printfulWebhook(post(shippedBody(), "wrong"))).status, 401);
    assert.equal(resendBodies.length, 0);
  });

  it("acknowledges other events and refuses junk", async () => {
    const other = await printfulWebhook(post({ type: "order_updated", data: {} }));
    assert.equal(other.status, 200);
    assert.deepEqual(await other.json(), { received: true, handled: false });
    assert.equal((await printfulWebhook(post("not json"))).status, 400);
    assert.equal((await printfulWebhook(post({ type: "package_shipped", data: {} }))).status, 400);
    assert.equal(resendBodies.length, 0);
  });

  it("emails the buyer through Resend, with nothing personal in the logs", async () => {
    const response = await printfulWebhook(post(shippedBody()));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { received: true, handled: true });

    assert.equal(resendBodies.length, 1);
    assert.deepEqual(resendBodies[0].to, [BUYER_EMAIL]);
    assert.equal(resendBodies[0].from, "A-OK <orders@a-ok.ai>");
    assert.equal(resendKeys[0], "printful-shipped-112233-5551");
    assert.doesNotMatch(String(resendBodies[0].text), /evil\.example|FORGED/, "tracking comes from Printful's API, not the event");

    const logs = logged.join("\n");
    assert.match(logs, /112233\/5551/);
    assert.doesNotMatch(logs, /ada@example\.com|Ada|Buyer|someone-else/);
  });

  it("answers with an error when Printful's API is down, so Printful sends it again", async () => {
    globalThis.fetch = (async () => new Response("{}", { status: 502 })) as typeof fetch;
    assert.equal((await printfulWebhook(post(shippedBody()))).status, 500);
  });
});

describe("a failed order lookup logs no key", () => {
  it("masks the Printful key that Printful's error or the connection error quotes back", async () => {
    const key = "pf-live+Key/with=chars0123456789";
    const settings: PrintfulSettings = { ...SETTINGS, token: key };
    const unreachable = async (): Promise<Response> => {
      throw new Error(`connect ECONNREFUSED api.printful.com (Authorization: Bearer ${key}, ${encodeURIComponent(key)})`);
    };
    const outcome = await handleShippedEvent(EVENT, { settings, fetch: unreachable, sendEmail: outbox().sendEmail, once: memoryOnce() });
    assert.equal(outcome.status, "retry");
    if (outcome.status !== "retry") return;
    assert.ok(!outcome.reason.includes(key) && !outcome.reason.includes(encodeURIComponent(key)), outcome.reason);
    assert.match(outcome.reason, /^Printful order lookup failed: Error: Printful didn't answer: connect ECONNREFUSED api\.printful\.com \(Authorization: Bearer <key>, <key>\)/);
  });
});
