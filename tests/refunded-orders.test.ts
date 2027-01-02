import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import Stripe from "stripe";
import { NextRequest } from "next/server";
import { getProductByHandle } from "../app/lib/catalog";
import { paymentProblem } from "../app/lib/gift-card";
import { sendToPrintful, type FulfilmentOrder, type PaymentProblem, type PrintfulOrderRequest } from "../app/lib/printful";
import { draftAsShown, type Shown } from "./support/draft-as-shown";
import { GOOD_CHARGE, paidAtStripe, standInPayment } from "./support/good-payment";

/*
 * An order whose payment was refunded or disputed before Printful had it is never sent there: once orders
 * are confirmed automatically, Printful would make and charge it with nobody looking. The owner's email says
 * what the shop did, so no good order is dropped in silence either.
 *
 * The real webhook runs here, with a made-up Stripe, Printful, Resend and Redis: nothing leaves the test.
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
// Loaded now, as mock.restoreAll() undoes the stand-in above for anything loaded after the first test.
const webhook = import("../app/api/stripe/webhook/route");

const TEE = "a-ok-key-rotation-tee";
const variant = getProductByHandle(TEE)!.variants.edges.find(({ node }) => node.title === "Red / M")!.node;
const PAYMENT = "pi_3RefundedOrder";
const WEBHOOK_SECRET = "whsec_test_refunded";
const HOUR = 60 * 60 * 1000;

const REFUNDED = { ...GOOD_CHARGE, refunded: true, amount_refunded: 3600 };
const PART_REFUNDED = { ...GOOD_CHARGE, amount_refunded: 1000 };
const DISPUTED = { ...GOOD_CHARGE, disputed: true };

const savedEnv = { ...process.env };
const savedFetch = globalThis.fetch;
/** The payment's charge as Stripe has it now, or null once Stripe can't be read any more. */
let charge: object | null;
/** Whether Stripe still answers a delivery's first read, of the order itself, while `charge` is null. */
let firstReadWorks: boolean;
let reads: number;
/** The one read of a delivery that Stripe doesn't answer. */
let lostRead: number | null;
/** Whether GitHub, asked about the print-files key, answers with an error. */
let githubDown: boolean;
let printfulDown: boolean;
/** Orders at Printful, by external id. */
let atPrintful: Map<string, Shown>;
/** Runs while Printful makes an order. */
let duringCreate: () => void;
/** Runs while Printful confirms one. */
let duringConfirm: () => void;
let emails: Array<{ to: string | string[]; subject: string; text: string; html: string }>;
/** Resend refuses every email to the owner. */
let mailDown: boolean;

beforeEach(() => {
  Object.assign(process.env, {
    STRIPE_SECRET_KEY: "sk_test_refunded",
    STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    RESEND_API_KEY: "re_test_refunded",
    ORDER_NOTIFICATION_EMAIL: "owner@example.com",
    REDIS_URL: "redis://test.invalid",
    PRINTFUL_API_TOKEN: "test-printful-token",
    PRINTFUL_AUTO_CONFIRM: "true",
    PRINTFUL_FILE_BASE_URL: "https://files.example.com",
  });
  for (const name of ["STRIPE_WEBHOOK_SECRET_1", "STRIPE_WEBHOOK_SECRET_2", "PRINT_FILES_GITHUB_TOKEN", "PRINTFUL_STORE_ID"]) {
    delete process.env[name];
  }
  redisData.clear();
  charge = GOOD_CHARGE;
  firstReadWorks = true;
  lostRead = null;
  githubDown = false;
  standInPayment(() => {
    reads += 1;
    if (reads === lostRead) throw new Error("connection refused for ada@example.com");
    if (!charge && firstReadWorks && reads === 1) return GOOD_CHARGE;
    if (!charge) throw new Error("connection refused for ada@example.com");
    return charge;
  });
  printfulDown = false;
  atPrintful = new Map();
  duringCreate = () => {};
  duringConfirm = () => {};
  emails = [];
  mailDown = false;
  atStripe = {};
  for (const method of ["log", "warn", "error"] as const) mock.method(console, method, () => {});
  globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (url.host === "api.printful.com") return printful(url, init);
    if (githubDown && url.host === "api.github.com") return new Response("", { status: 503 });
    assert.equal(url.href, "https://api.resend.com/emails", "only the made-up Printful and Resend are called");
    const email = JSON.parse(String(init.body));
    if (mailDown && !isForBuyer(email)) return new Response("", { status: 500 });
    emails.push(email);
    return Response.json({ id: "email_1" });
  }) as typeof fetch;
});

afterEach(() => {
  process.env = { ...savedEnv };
  globalThis.fetch = savedFetch;
  mock.restoreAll();
});

function printful(url: URL, init: RequestInit): Response {
  if (printfulDown) return Response.json({ error: { message: "Try later" } }, { status: 503 });
  const one = /^\/orders\/(?:@([\w-]+)|1000)(\/confirm)?$/.exec(url.pathname);
  if (one) {
    const found = one[1] ? atPrintful.get(one[1]) : Array.from(atPrintful.values())[0];
    if (one[2]) {
      assert.equal(init.method, "POST");
      found!.status = "pending";
      duringConfirm();
    }
    return Response.json({ result: found ?? "Not Found" }, { status: found ? 200 : 404 });
  }
  assert.equal(url.pathname, "/orders");
  assert.equal(url.searchParams.get("confirm"), "false", "every order is made as a draft");
  duringCreate();
  const request = JSON.parse(String(init.body)) as PrintfulOrderRequest;
  const made = draftAsShown(request, 1000);
  atPrintful.set(request.external_id, made);
  return Response.json({ result: made });
}

/** What Stripe has for the payment that differs from the event telling of it. */
let atStripe: object;

/** Stripe delivers an agent's payment, or retries it, this long after it was paid. Gives the webhook's status. */
async function deliver(hoursAfterPaying = 0): Promise<number> {
  reads = 0;
  const created = Math.floor((Date.now() - hoursAfterPaying * HOUR) / 1000);
  const payment = {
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
    shipping: { name: "Ada Buyer", address: { line1: "1 Main St", city: "Portland", state: "OR", postal_code: "97201", country: "US" } },
  };
  const object = { ...payment, currency: "usd" };
  paidAtStripe({ ...object, ...atStripe });
  const payload = JSON.stringify({ id: "evt_refunded", object: "event", type: "payment_intent.succeeded", created, data: { object } });
  const { POST } = await webhook;
  const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
  const response = await POST(
    new NextRequest("https://a-ok.ai/api/stripe/webhook", { method: "POST", body: payload, headers: { "stripe-signature": signature } })
  );
  return response.status;
}

/** The owner's emails (the buyer's own confirmation left out). */
const isForBuyer = ({ subject }: { subject: string }) => subject.startsWith("Your A-OK Order Confirmation");
const ownerEmails = () => emails.filter((email) => !isForBuyer(email));
const lastEmail = () => ownerEmails().at(-1)!;

describe("a payment refunded in full", () => {
  it("while the shop retries Printful: never sent, the retries end, and the owner is told", async () => {
    printfulDown = true;
    assert.equal(await deliver(), 500);
    assert.match(lastEmail().subject, /Printful failed, retrying/);

    charge = REFUNDED;
    printfulDown = false;
    assert.equal(await deliver(1), 200, "Stripe stops retrying");
    assert.equal(atPrintful.size, 0);
    assert.equal(ownerEmails().length, 2);
    assert.match(lastEmail().subject, /^A-OK order stopped: refunded, not sent to Printful/);
    assert.match(lastEmail().text, /This payment was refunded in full\. The shop didn't send the order to Printful, and won't\.\nThere's nothing to do\./);
    assert.doesNotMatch(lastEmail().text, /by hand|PRINT FILES/i);

    assert.equal(await deliver(2), 200);
    assert.equal(atPrintful.size, 0);
    assert.equal(ownerEmails().length, 2, "told once");
  });

  it("before the shop first hears of the order: never sent, and the one email says why", async () => {
    charge = REFUNDED;
    assert.equal(await deliver(), 200);
    assert.equal(atPrintful.size, 0);
    assert.deepEqual(ownerEmails().map(({ subject }) => subject), ["New A-OK order: refunded, not sent to Printful — $36.00 — Ada Buyer"]);
  });

  it("while Printful stays down past the retries: the owner isn't asked to place it by hand", async () => {
    printfulDown = true;
    assert.equal(await deliver(), 500);
    charge = REFUNDED;
    assert.equal(await deliver(7), 200);
    // The first try may have got through, so the email doesn't say that it wasn't sent.
    assert.match(lastEmail().subject, /^A-OK order stopped: refunded, check Printful/);
    assert.match(lastEmail().text, new RegExp(`nothing needs making[\\s\\S]*Search Printful for reference ${PAYMENT}, in case an earlier attempt got through, and cancel it there`));
    assert.doesNotMatch(lastEmail().text, /didn't send|place it with Printful/i);
  });

  it("with automatic orders off, the owner isn't asked to place it by hand either", async () => {
    delete process.env.PRINTFUL_API_TOKEN;
    charge = REFUNDED;
    assert.equal(await deliver(), 200);
    assert.match(lastEmail().subject, /refunded, check Printful/);
    assert.doesNotMatch(lastEmail().text, /place it with Printful/i);
  });

  it("while Printful is making the draft: it is never confirmed, though confirming is on", async () => {
    duringCreate = () => void (charge = REFUNDED);
    assert.equal(await deliver(), 200);
    assert.equal(atPrintful.get(PAYMENT)!.status, "draft");
    assert.match(lastEmail().text, /Delete that draft, so that nobody confirms it/);
  });

  it("while the shop looks again at a draft it has: told as a refund, with nothing about confirming", async () => {
    printfulDown = true;
    assert.equal(await deliver(), 500);
    printfulDown = false;
    atPrintful.set(PAYMENT, { id: 1000, external_id: PAYMENT, status: "draft" });
    redisData.set(`note:printful-draft-shop:${PAYMENT}`, String(Date.now()));
    // The third read of the payment is the one just after the look.
    let left = 2;
    standInPayment(() => (left-- > 0 ? GOOD_CHARGE : REFUNDED));
    assert.equal(await deliver(1), 200);
    assert.match(lastEmail().text, /Delete that draft, so that nobody confirms it/);
  });

  it("while Printful is confirming the order: the owner is told to cancel it there", async () => {
    duringConfirm = () => void (charge = REFUNDED);
    assert.equal(await deliver(), 200);
    assert.match(lastEmail().subject, /refunded, but Printful has #1000/);
    assert.match(lastEmail().text, /order #1000 \(reference pi_3RefundedOrder, status: pending\)\. Unless it was already made, cancel it there if Printful still lets you/);
  });

  it("after a retry made the order: the email is about an order Printful has, even if a first try to send it fails", async () => {
    printfulDown = true;
    assert.equal(await deliver(), 500);
    printfulDown = false;
    duringCreate = () => void (charge = REFUNDED);
    mailDown = true;
    assert.equal(await deliver(1), 500);
    assert.equal(atPrintful.size, 1);
    mailDown = false;
    assert.equal(await deliver(2), 200);
    assert.match(lastEmail().subject, /^Check A-OK order: refunded, but Printful has #1000/);
    assert.match(lastEmail().text, /Printful already has it as order #1000/);
    assert.doesNotMatch(lastEmail().text, /stopped trying|didn't send|by hand/i);
  });

  it("while Printful is making a draft: the owner is told to delete it, not to confirm it", async () => {
    delete process.env.PRINTFUL_AUTO_CONFIRM;
    duringCreate = () => void (charge = REFUNDED);
    assert.equal(await deliver(), 200);
    assert.match(lastEmail().text, /Delete that draft, so that nobody confirms it/);
    assert.doesNotMatch(lastEmail().text, /Confirm it in Printful/);
  });
});

it("refunded in part and canceled at Printful: the email never says there's nothing to do, and first has the owner look for another order", async () => {
  charge = PART_REFUNDED;
  atPrintful.set(PAYMENT, { id: 1000, external_id: PAYMENT, status: "canceled" });
  assert.equal(await deliver(), 200);
  assert.equal(atPrintful.size, 1);
  assert.match(lastEmail().text, /status: canceled\)\. It's canceled there, so nothing is being made\.\nFirst look in Printful for another order [^\n]*\nIf you find no other order for it, [^\n]* full refund in Stripe\.\nOpen it in Printful: [^]*PRINT FILES\n/);
  for (const [settled, words] of [[REFUNDED, /so there's nothing to do\.\n/], [DISPUTED, /so nothing is being made\.\n/]] as const) {
    redisData.clear();
    charge = settled;
    assert.equal(await deliver(), 200);
    assert.match(lastEmail().text, words);
    assert.doesNotMatch(lastEmail().text, /place it again|PRINT FILES|Open it in Printful/);
  }
});

for (const [what, broken, subject, text] of [
  ["refunded in part", PART_REFUNDED, /part refunded, your call/, /\$10\.00 of the \$36\.00 paid was refunded, and the shop can't tell what for\./],
  ["disputed", DISPUTED, /payment disputed, your call/, /The buyer has disputed this payment with their bank/],
] as const) {
  describe(`a payment ${what}`, () => {
    it("isn't sent: the owner decides, with all they need to place it", async () => {
      charge = broken;
      assert.equal(await deliver(), 200);
      assert.equal(atPrintful.size, 0);
      assert.equal(ownerEmails().length, 1);
      assert.match(lastEmail().subject, subject);
      assert.match(lastEmail().text, text);
      assert.match(lastEmail().text, /place it with Printful by hand/);
      assert.match(lastEmail().text, /PRINT FILES[\s\S]*1 Main St/);

      // The email said the shop won't send it later, so it doesn't, whatever becomes of the payment.
      charge = GOOD_CHARGE;
      assert.equal(await deliver(1), 200);
      assert.equal(atPrintful.size, 0);
      assert.equal(ownerEmails().length, 1);
    });

    it("isn't sent on a retry either, and the owner hears that the retries ended", async () => {
      printfulDown = true;
      assert.equal(await deliver(), 500);
      printfulDown = false;
      charge = broken;
      assert.equal(await deliver(1), 200);
      assert.equal(atPrintful.size, 0);
      assert.match(lastEmail().subject, /^A-OK order stopped: /);
      assert.match(lastEmail().subject, subject);
    });

    it("is still named when the owner's email had to be sent again", async () => {
      charge = broken;
      mailDown = true;
      assert.equal(await deliver(), 500);
      mailDown = false;
      assert.equal(await deliver(1), 200);
      assert.equal(atPrintful.size, 0);
      assert.match(lastEmail().subject, subject);
      assert.match(lastEmail().text, text);
      assert.match(lastEmail().text, /unless you already have/);
    });

    it("is named with automatic orders off too", async () => {
      charge = broken;
      delete process.env.PRINTFUL_API_TOKEN;
      assert.equal(await deliver(), 200);
      assert.match(lastEmail().subject, subject);
      assert.match(lastEmail().text, text);
    });

    it("a draft: the owner is told it isn't made until they confirm it", async () => {
      delete process.env.PRINTFUL_AUTO_CONFIRM;
      duringCreate = () => void (charge = broken);
      assert.equal(await deliver(), 200);
      assert.match(lastEmail().text, /It isn't made until you confirm it there\./);
    });

    it("a draft made on a retry, with no answer about the print-files key: the owner is told to look for its pictures", async () => {
      delete process.env.PRINTFUL_FILE_BASE_URL;
      process.env.PRINT_FILES_GITHUB_TOKEN = "test-key";
      githubDown = true;
      printfulDown = true;
      assert.equal(await deliver(), 500);
      printfulDown = false;
      duringCreate = () => void (charge = broken);
      assert.equal(await deliver(1), 200);
      assert.equal(atPrintful.get(PAYMENT)!.status, "draft");
      assert.match(lastEmail().subject, /^Check A-OK order: /);
      assert.match(lastEmail().text, /LOOK FOR THE PICTURES: GitHub gave no clear answer[^]*PRINT FILES/);
    });

    it("while Printful is making the order: the owner is told which order to look at", async () => {
      duringCreate = () => void (charge = broken);
      assert.equal(await deliver(), 200);
      assert.match(lastEmail().subject, /check Printful #1000/);
      assert.doesNotMatch(lastEmail().text, /by hand/i);
    });
  });
}

it("an order Stripe delivers after the buyer was to have it: a draft, never confirmed, and the owner hears why", async () => {
  assert.equal(await deliver(40 * 24), 200);
  assert.equal(atPrintful.get(PAYMENT)!.status, "draft");
  assert.match(lastEmail().subject, /Printful draft #1000 needs a look/);
  assert.match(lastEmail().text, /- the buyer was to have it by \w+, \w+ \d+, so it may only be made if they still want it/);
});

describe("while Stripe can't be read", () => {
  it("the order waits, and goes once Stripe answers", async () => {
    charge = null;
    assert.equal(await deliver(), 500, "Stripe is asked to deliver it again");
    assert.equal(atPrintful.size, 0);
    assert.match(lastEmail().subject, /Stripe didn't answer, retrying/);
    assert.match(lastEmail().text, /Don't place it by hand yet/);
    assert.doesNotMatch(lastEmail().text, /Sending it to Printful failed|check the payment/i);
    assert.match(lastEmail().text, /Stripe didn't answer when the shop asked whether this payment had been refunded/);
    assert.doesNotMatch(lastEmail().text, /connection refused/);

    charge = GOOD_CHARGE;
    assert.equal(await deliver(1), 200);
    assert.equal(atPrintful.size, 1);
    assert.match(lastEmail().subject, /^A-OK order now with Printful: sent to Printful #1000/);
  });

  it("for hours: the owner gets the order, with a word to check the payment first", async () => {
    charge = null;
    assert.equal(await deliver(), 500);
    assert.equal(await deliver(7), 200);
    assert.equal(atPrintful.size, 0);
    assert.match(lastEmail().subject, /^Place A-OK order by hand/);
    assert.match(lastEmail().text, /First search Printful for reference [^\n]*\. Whether it's there or not, check the payment in Stripe before you do anything else\. If it isn't there, and the payment wasn't refunded, place it with Printful by hand\./);
  });

  it("with automatic orders off: the owner places it or confirms its draft, with a word to check the payment first", async () => {
    charge = null;
    delete process.env.PRINTFUL_API_TOKEN;
    assert.equal(await deliver(), 200);
    assert.match(lastEmail().text, /If it's a draft there, and you haven't placed it by hand already, check the payment in Stripe, and if it wasn't refunded, check the draft against this email, see that each item shows its picture, then confirm it instead\.\n/);
    assert.match(lastEmail().text, /If it isn't there, place it with Printful by hand[\s\S]*Check the payment in Stripe before you place it/);
  });

  it("a draft Printful already has isn't confirmed, and the shop looks at it again", async () => {
    duringCreate = () => void (charge = null);
    assert.equal(await deliver(), 200);
    assert.equal(atPrintful.get(PAYMENT)!.status, "draft");
    assert.match(lastEmail().subject, /Printful draft #1000, the shop looks again/);
    assert.match(lastEmail().text, /with its pictures and its payment in Stripe, and confirm it yourself/);
  });

  it("a draft that is the owner's to confirm: the email says to check the payment first, with the switch on or off", async () => {
    for (const isOn of [true, false]) {
      redisData.clear();
      atPrintful.clear();
      emails = [];
      charge = GOOD_CHARGE;
      if (!isOn) delete process.env.PRINTFUL_AUTO_CONFIRM;
      // Made and noted as the owner's by a run whose email couldn't be sent.
      mailDown = true;
      duringCreate = () => void redisData.set("once:printful-draft-owner:" + PAYMENT, "done");
      assert.equal(await deliver(), 500);
      mailDown = false;
      charge = null;
      assert.equal(await deliver(1), 200);
      assert.equal(atPrintful.get(PAYMENT)!.status, "draft");
      assert.match(lastEmail().text, /CHECK THE PAYMENT FIRST: Stripe didn't answer when the shop last asked[^]*confirm (?:it|the order)/);
    }
  });

  it("only the first time: once Stripe has answered, the email doesn't send the owner to check the payment", async () => {
    mailDown = true;
    duringCreate = () => void redisData.set("once:printful-draft-owner:" + PAYMENT, "done");
    assert.equal(await deliver(), 500);
    mailDown = false;
    lostRead = 2;
    assert.equal(await deliver(1), 200);
    assert.ok(reads > 2, "Stripe was asked again");
    assert.match(lastEmail().text, /Printful order #1000[^]*confirm it/);
    assert.doesNotMatch(lastEmail().text, /CHECK THE PAYMENT/);
  });
});

describe("an agent's payment is read from Stripe, as checkouts do", () => {
  const nothingHappened = () => {
    assert.equal(emails.length, 0, "nobody is emailed, the buyer included");
    assert.equal(atPrintful.size, 0);
  };

  for (const [what, differs] of Object.entries({
    "isn't paid": { status: "requires_payment_method", amount_received: 0 },
    "was paid in part": { amount_received: 100 },
    "has another amount": { amount: 50, amount_received: 50 },
    "has another currency": { currency: "mxn" },
    "isn't an agent order": { metadata: {} },
  })) {
    it(`one that ${what} there: nothing is sent, and Stripe is asked to deliver it again`, async () => {
      atStripe = differs;
      assert.equal(await deliver(), 500);
      nothingHappened();
      atStripe = {};
      assert.equal(await deliver(), 200);
      assert.equal(atPrintful.size, 1);
    });
  }

  it("the emails and the order go by what Stripe has", async () => {
    const large = getProductByHandle(TEE)!.variants.edges.find(({ node }) => node.title === "Red / L")!.node;
    atStripe = {
      metadata: {
        source: "mpp-agent",
        customerEmail: "grace@example.com",
        items: JSON.stringify([{ handle: TEE, variantId: large.id, quantity: 1, size: "L" }]),
      },
    };
    assert.equal(await deliver(), 200);
    assert.deepEqual(emails.filter(isForBuyer).map(({ to }) => to), ["grace@example.com"]);
    assert.match(lastEmail().text, /Key Rotation Tee \(Size: L, Color: Red/);
    assert.doesNotMatch(lastEmail().text, /ada@example\.com/);
  });

  it("while Stripe can't be read: nothing is sent until it can", async () => {
    charge = null;
    firstReadWorks = false;
    assert.equal(await deliver(), 500);
    nothingHappened();
    charge = GOOD_CHARGE;
    assert.equal(await deliver(1), 200);
    assert.equal(atPrintful.size, 1);
  });
});

it("a good payment goes to Printful as before", async () => {
  assert.equal(await deliver(), 200);
  assert.equal(atPrintful.size, 1);
  assert.match(lastEmail().subject, /^New A-OK order: sent to Printful #1000/);
});

it("an express order refunded while Printful gives its rates isn't made", async () => {
  let problem: PaymentProblem | null = null;
  const order: FulfilmentOrder = {
    sessionId: "cs_live_refunded",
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
  const result = await sendToPrintful(order, {
    paymentProblem: async () => problem,
    fetch: async (url, init) => {
      if (!url.endsWith("/shipping/rates")) return printful(new URL(url), init);
      problem = { kind: "refunded" };
      return Response.json({ result: [{ id: "EXPRESS", name: "Express" }] });
    },
  });
  assert.equal(result.status, "held");
  assert.equal(atPrintful.size, 0);
});

describe("what Stripe says about a payment", () => {
  const read = (payment: object) => {
    const calls: unknown[][] = [];
    const stripe = { paymentIntents: { retrieve: async (...args: unknown[]) => (calls.push(args), payment) } };
    return { calls, answer: paymentProblem(stripe as unknown as Stripe, PAYMENT) };
  };
  const paid = (latest_charge: unknown) => read({ status: "succeeded", latest_charge }).answer;

  it("tells a full refund, a part of one, a dispute and a good payment apart", async () => {
    assert.equal(await paid(GOOD_CHARGE), null);
    assert.deepEqual(await paid(REFUNDED), { kind: "refunded" });
    assert.deepEqual(await paid(PART_REFUNDED), { kind: "part-refunded", refundedCents: 1000, paidCents: 3600 });
    assert.deepEqual(await paid(DISPUTED), { kind: "disputed" });
    assert.deepEqual(await paid({ ...REFUNDED, disputed: true }), { kind: "refunded" }, "nothing is left to decide");
    assert.deepEqual(await read({ status: "canceled", latest_charge: null }).answer, { kind: "refunded" });
  });

  it("takes an answer without the charge for no answer", async () => {
    await assert.rejects(paid(null));
    await assert.rejects(paid("ch_not_expanded"));
  });

  it("asks once with a short time limit, and not at all for an order that cost nothing", async () => {
    const { calls, answer } = read({ status: "succeeded", latest_charge: GOOD_CHARGE });
    await answer;
    assert.deepEqual(calls, [[PAYMENT, { expand: ["latest_charge"] }, { timeout: 4000, maxNetworkRetries: 1 }]]);
    const never = { paymentIntents: { retrieve: () => assert.fail("nothing was paid") } };
    assert.equal(await paymentProblem(never as unknown as Stripe, null), null);
  });
});
