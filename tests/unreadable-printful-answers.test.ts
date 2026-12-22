import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import Stripe from "stripe";
import { NextRequest } from "next/server";
import { getProductByHandle } from "../app/lib/catalog";
import { sendToPrintful, type FulfilmentOrder, type PrintfulSettings } from "../app/lib/printful";
import { paidAtStripe, standInPayment } from "./support/good-payment";

/*
 * Printful says "OK" (200) to a paid order, but the shop can't read the answer: it is empty, cut off, a web
 * page, or has no order id. The order may or may not be at Printful. Each such answer must count as a failure:
 * the owner is emailed, Stripe retries, the shop looks the order up before trying again (so never a second
 * order), and once it stops retrying the owner is told to place the order by hand.
 *
 * The real webhook runs here, with a made-up Printful, Resend and Redis: nothing leaves the test.
 */

const redisData = new Map<string, string>();

/** The few Redis commands the shop's run-once steps and locks use. */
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

const TEE = "a-ok-key-rotation-tee";
const variant = getProductByHandle(TEE)!.variants.edges.find(({ node }) => node.title === "Red / M")!.node;
const PAYMENT = "pi_3UnreadableAnswer";
const WEBHOOK_SECRET = "whsec_test_unreadable";
const HOUR = 60 * 60 * 1000;

const ok = (body: string | ReadableStream) => () => new Response(body, { status: 200 });
/** An answer whose connection drops after its first part. */
const dropped = () =>
  new Response(
    new ReadableStream({
      start: (controller) => controller.enqueue(new TextEncoder().encode('{"code":200,"result":{"id":12')),
      pull: (controller) => controller.error(new Error("connection lost")),
    }),
    { status: 200 }
  );

const UNREADABLE: Record<string, () => Response> = {
  "an empty answer": ok(""),
  "a web page": ok("<html>Just a moment</html>"),
  "an answer cut off in the middle": ok('{"code":200,"result":{"id":12'),
  "an answer whose connection drops": dropped,
  "a bare null": ok("null"),
  "no result": ok('{"code":200}'),
  "a null result": ok('{"code":200,"result":null}'),
  "a result without an id": ok('{"code":200,"result":{"status":"draft"}}'),
  "an id that is no order number": ok('{"code":200,"result":{"id":0,"status":"draft"}}'),
};

/** A Printful that keeps orders by external id, and gives an unreadable "OK" where a test says so. */
class FakePrintful {
  orders = new Map<string, { id: number; external_id: string; status: string }>();
  lookUps = 0;
  creates = 0;
  /** The answer to every look-up or create, in place of the right one. */
  badLookUp?: () => Response;
  badCreate?: () => Response;
  /** Whether a create with a bad answer made the order all the same. */
  madeAnyway = false;

  fetch = async (url: string, init: RequestInit): Promise<Response> => {
    const { pathname } = new URL(url);
    if (init.method === "GET" && pathname.startsWith("/orders/@")) {
      this.lookUps++;
      if (this.badLookUp) return this.badLookUp();
      const found = this.orders.get(decodeURIComponent(pathname.slice("/orders/@".length)));
      return Response.json(found ? { code: 200, result: found } : { code: 404, result: "Not Found" }, { status: found ? 200 : 404 });
    }
    assert.equal(`${init.method} ${pathname}`, "POST /orders");
    this.creates++;
    const { external_id } = JSON.parse(String(init.body)) as { external_id: string };
    if (this.orders.has(external_id)) {
      return Response.json({ code: 400, error: { message: "Order with this External ID already exists" } }, { status: 400 });
    }
    const made = { id: 1000 + this.orders.size, external_id, status: "draft" };
    if (!this.badCreate || this.madeAnyway) this.orders.set(external_id, made);
    return this.badCreate ? this.badCreate() : Response.json({ code: 200, result: made });
  };
}

describe("a paid order whose Printful answer can't be read", () => {
  const savedEnv = { ...process.env };
  const savedFetch = globalThis.fetch;
  let printful: FakePrintful;
  let subjects: string[];
  let texts: string[];

  beforeEach(() => {
    Object.assign(process.env, {
      STRIPE_SECRET_KEY: "sk_test_unreadable",
      STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
      RESEND_API_KEY: "re_test_unreadable",
      ORDER_NOTIFICATION_EMAIL: "owner@example.com",
      REDIS_URL: "redis://test.invalid",
      PRINTFUL_API_TOKEN: "test-printful-token",
      PRINTFUL_FILE_BASE_URL: "https://files.example.com",
    });
    for (const name of ["STRIPE_WEBHOOK_SECRET_1", "STRIPE_WEBHOOK_SECRET_2", "PRINT_FILES_GITHUB_TOKEN", "PRINTFUL_STORE_ID", "PRINTFUL_AUTO_CONFIRM"]) {
      delete process.env[name];
    }
    standInPayment();
    redisData.clear();
    printful = new FakePrintful();
    subjects = [];
    texts = [];
    for (const method of ["log", "warn", "error"] as const) mock.method(console, method, () => {});
    globalThis.fetch = (async (url: string | URL, init: RequestInit = {}) => {
      const address = String(url);
      if (address.startsWith("https://api.printful.com/")) return printful.fetch(address, init);
      assert.equal(address, "https://api.resend.com/emails", "only the made-up Printful and Resend are called");
      const email = JSON.parse(String(init.body)) as { subject: string; text: string };
      subjects.push(email.subject);
      texts.push(email.text);
      return Response.json({ id: "email_1" });
    }) as typeof fetch;
  });

  afterEach(() => {
    process.env = { ...savedEnv };
    globalThis.fetch = savedFetch;
    mock.restoreAll();
  });

  /** Stripe delivers the payment, or retries it, this long after it was paid. Returns the webhook's status. */
  async function deliver(hoursAfterPaying = 0): Promise<number> {
    const created = Math.floor((Date.now() - hoursAfterPaying * HOUR) / 1000);
    const payload = JSON.stringify({
      id: "evt_unreadable",
      object: "event",
      type: "payment_intent.succeeded",
      created,
      data: {
        object: paidAtStripe({
          id: PAYMENT,
          object: "payment_intent",
          amount: 3600,
          created,
          livemode: true,
          metadata: {
            source: "mpp-agent",
            customerEmail: "ada@example.com",
            items: JSON.stringify([{ handle: TEE, variantId: variant.id, quantity: 1, size: "M" }]),
          },
          shipping: {
            name: "Ada Buyer",
            address: { line1: "1 Main St", city: "Portland", state: "OR", postal_code: "97201", country: "US" },
          },
        }),
      },
    });
    const { POST } = await import("../app/api/stripe/webhook/route");
    const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
    const response = await POST(
      new NextRequest("https://a-ok.ai/api/stripe/webhook", { method: "POST", body: payload, headers: { "stripe-signature": signature } })
    );
    return response.status;
  }

  /** The subjects of the owner's emails (the buyer's own confirmation left out). */
  const ownerSubjects = () => subjects.filter((subject) => /^(New A-OK order|A-OK order now|Place A-OK order)/.test(subject));

  for (const [what, answer] of Object.entries(UNREADABLE)) {
    it(`${what} to the create, no order made: emails, retries, then asks for it by hand, and never sends it later`, async () => {
      printful.badCreate = answer;
      assert.equal(await deliver(), 500, "Stripe is asked to retry");
      assert.equal(ownerSubjects().length, 1);
      assert.match(ownerSubjects()[0], /^New A-OK order: Printful failed, retrying/);
      assert.match(texts.at(-1)!, /Printful POST \/orders said OK, but its answer couldn't be read/);

      assert.equal(await deliver(1), 500);
      assert.equal(printful.creates, 2, "the order is tried again");
      assert.equal(ownerSubjects().length, 1, "no second email while retrying");

      assert.equal(await deliver(7), 200, "past the retry window");
      assert.equal(ownerSubjects().length, 2);
      assert.match(ownerSubjects()[1], /^Place A-OK order by hand: Printful didn't take it/);
      assert.match(texts.at(-1)!, new RegExp(`First search Printful for reference ${PAYMENT}`));

      // Printful is well again, and Stripe delivers the payment once more: the owner has it now.
      printful.badCreate = undefined;
      const creates = printful.creates;
      assert.equal(await deliver(8), 200);
      assert.equal(printful.creates, creates);
      assert.equal(printful.orders.size, 0);
    });

    it(`${what} to the create, order made: finds it at once and makes no second one`, async () => {
      printful.badCreate = answer;
      printful.madeAnyway = true;
      assert.equal(await deliver(), 200);
      assert.match(ownerSubjects().join("\n"), /^New A-OK order: Printful draft #1000 to confirm[^\n]*$/);
      assert.equal(await deliver(1), 200);
      assert.equal(printful.creates, 1);
      assert.equal(printful.orders.size, 1);
    });

    it(`${what} to the look-up: makes no order until the look-up can be read`, async () => {
      printful.badLookUp = answer;
      assert.equal(await deliver(), 500);
      assert.match(ownerSubjects().join("\n"), /^New A-OK order: Printful failed, retrying[^\n]*$/);
      assert.equal(printful.creates, 0);

      printful.badLookUp = undefined;
      assert.equal(await deliver(1), 200);
      assert.match(ownerSubjects()[1], /^A-OK order now with Printful: Printful draft #1000 to confirm/);
      assert.equal(printful.creates, 1);
    });
  }

  it("finds the order on the next run when neither the create nor the look-up after it could be read", async () => {
    printful.badCreate = () => {
      printful.badLookUp = UNREADABLE["an empty answer"];
      return UNREADABLE["an empty answer"]();
    };
    printful.madeAnyway = true;
    assert.equal(await deliver(), 500);
    assert.match(ownerSubjects()[0], /Printful failed, retrying/);

    printful.badLookUp = undefined;
    assert.equal(await deliver(1), 200);
    assert.match(ownerSubjects()[1], /^A-OK order now with Printful: Printful draft #1000/);
    assert.equal(printful.creates, 1, "found, not made again");
  });

  it("keeps an order whose status is missing, and asks the owner to look at it", async () => {
    printful.badCreate = ok('{"code":200,"result":{"id":1000}}');
    printful.madeAnyway = true;
    assert.equal(await deliver(), 200);
    assert.match(ownerSubjects().join("\n"), /^New A-OK order: Printful #1000 needs a look[^\n]*$/);
    assert.match(texts.at(-1)!, /has the status "unknown"/);
  });

  it("emails the owner before the webhook's 60 seconds are up, however slow each Printful answer is", async () => {
    // The clock runs 20 times faster: Printful's look-up takes "24 seconds", then its other answers never come.
    const FASTER = 20;
    const realNow = Date.now.bind(Date);
    const start = realNow();
    mock.method(Date, "now", () => start + (realNow() - start) * FASTER);
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    mock.method(AbortSignal, "timeout", (ms: number) => realTimeout(Math.ceil(ms / FASTER)));
    const slow = (ms: number, init: RequestInit) =>
      new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, ms / FASTER);
        const stop = () => {
          clearTimeout(timer);
          reject(new Error("The operation was aborted due to timeout"));
        };
        if (init.signal!.aborted) stop();
        else init.signal!.addEventListener("abort", stop);
      });
    const right = printful.fetch;
    printful.fetch = async (url, init) => {
      await slow(printful.lookUps ? 10 * 60_000 : 24_000, init);
      return right(url, init);
    };
    assert.equal(await deliver(), 500);
    const seconds = (Date.now() - start) / 1000;
    assert.ok(seconds < 55, `took ${seconds} seconds`);
    assert.match(ownerSubjects().join("\n"), /^New A-OK order: Printful failed, retrying[^\n]*$/);
  });
});

describe("Printful's Express rates for a paid order, when they can't be read", () => {
  const SETTINGS: PrintfulSettings = {
    token: "test-printful-token",
    redis: true,
    autoConfirm: false,
    sendTestOrders: false,
    fileBaseUrl: "https://files.example.com",
    siteUrl: "https://a-ok.ai",
  };
  const ORDER: FulfilmentOrder = {
    sessionId: "cs_live_unreadable",
    paymentIntentId: PAYMENT,
    livemode: true,
    customerName: "Ada Buyer",
    customerEmail: "ada@example.com",
    customerPhone: "5035550123",
    shippingName: "Ada Buyer",
    shippingAddress: { line1: "1 Main St", city: "Portland", state: "OR", postal_code: "97201", country: "US" },
    items: [{ name: TEE, quantity: 1, size: "M", color: "Red", variantId: variant.id, sku: variant.sku ?? "", amountTotal: 3000 }],
    express: true,
  };
  const send = async (rates: () => Response) => {
    const printful = new FakePrintful();
    const result = await sendToPrintful(ORDER, {
      settings: SETTINGS,
      fetch: async (url, init) => (url.endsWith("/shipping/rates") ? rates() : printful.fetch(url, init)),
    });
    assert.equal(printful.creates, 0);
    return result;
  };

  const badLists = {
    ...UNREADABLE,
    "a rate that is null": ok('{"code":200,"result":[null]}'),
    "a rate without an id": ok('{"code":200,"result":[{"name":"Express"}]}'),
    "a rate whose name is no text": ok('{"code":200,"result":[{"id":"STANDARD","name":5}]}'),
  };
  for (const [what, answer] of Object.entries(badLists)) {
    it(`${what}: a failure to retry, not "no Express offered"`, async () => {
      const result = await send(answer);
      assert.equal(result.status, "failed");
      if (result.status !== "failed") return;
      assert.equal(result.retry, true);
      assert.match(result.reason, /Printful POST \/shipping\/rates said OK, but its answer couldn't be read/);
    });
  }

  it("still hands the order over at once when Printful's list is readable and empty", async () => {
    assert.equal((await send(ok('{"code":200,"result":[]}'))).status, "by-hand");
  });
});
