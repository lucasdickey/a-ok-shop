import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import Stripe from "stripe";
import { NextRequest } from "next/server";
import { errorForLog, maskBuyer, maskEmails } from "../app/lib/log-safe";
import { paidAtStripe, standInPayment } from "./support/good-payment";

// A buyer whose details must never reach the server logs.
const BUYER = {
  email: "jane.buyer@example.com",
  name: "Jane Q. Buyer",
  line1: "742 Evergreen Terrace",
  city: "Springfield",
  postal: "97403",
};
const BUYER_DETAILS = Object.values(BUYER);

const WEBHOOK_SECRET = "whsec_test_log_privacy";

describe("a buyer's details in a text from outside", () => {
  const address = { line1: "742 Evergreen Terrace", line2: "Apt. 5", city: "São Paulo", state: "OR", postal_code: "97403-1234" };
  const buyer = { shippingName: "José O'Neil", customerName: "Jane Q. Buyer", customerPhone: "+1 541-555-0199", shippingAddress: address };
  const mask = (text: string) => maskBuyer(text, buyer);

  it("are masked in any case, spacing and escaping", () => {
    assert.equal(mask("name: JOSÉ O'NEIL"), "name: [name]");
    assert.equal(mask('"Jos\\u00e9 O\'Neil"'), '"[name]"');
    assert.equal(mask("Dear Jane, or Ms Buyer"), "Dear [name], or Ms [name]");
    assert.equal(mask("address1=742%20evergreen%20terrace&x"), "address1=[address]&x");
    assert.equal(mask("742  Evergreen\nTerrace, apt 5, Sa\u0303o Paulo"), "[address], [address], [address]");
    assert.equal(mask("OR 97403, 97403-1234 or none"), "[address] [address], [address] or none");
    for (const phone of ["+15415550199", "1 (541) 555-0199", "541.555.0199", "5415550199"]) assert.equal(mask(`call ${phone}.`), "call [phone].", phone);
  });

  it("are masked in part too: a two-letter name, a piece of the street, a Canadian postcode however it is spaced", () => {
    const wu = { shippingName: "Wu Li", shippingAddress: { line1: "1200 McCaul Street", line2: "5b", city: "Ajax", state: "ON", postal_code: "M5V 3L9" } };
    const hide = (text: string) => maskBuyer(text, wu);
    assert.equal(hide("Li, or WU: wu li"), "[name], or [name]: [name]");
    assert.equal(hide("at 1200, or McCaul, or mccaul street, unit 5B"), "at [address], or [address], or [address], unit [address]");
    for (const code of ["M5V3L9", "m5v 3l9", "M5V-3L9", "M5 V3L9", "M5V%203L9", "M5V"]) assert.equal(hide(`zip ${code}.`), "zip [address].", code);
    assert.equal(maskBuyer("unit b5", { shippingAddress: { line2: "B5" } }), "unit [address]");
    assert.equal(maskBuyer("742 is unknown, as is Evergreen", buyer), "[address] is unknown, as is [address]");
    const words = "On line 5 a wu or li or on is no street, unit or floor for this order: 400 No payment method on file";
    assert.equal(hide(words), words);
    assert.equal(maskBuyer("the size of the file", { shippingAddress: { line1: "12 Avenue of the Americas" } }), "the size of the file");
  });

  it("are masked beside an email address, which is masked as one, whatever name is in it", () => {
    const ada = { shippingName: "Buyer Ada", shippingAddress: { city: "New York" } };
    assert.equal(maskBuyer("Buyer Ada, Buyer ada@example.com", ada), "[name], [name] [email]");
    assert.equal(maskBuyer(String.raw`New York\nada@example.com, Ada\tNew&nbsp;York`, ada), String.raw`[email], [name]\t[address]`);
  });

  it("are each looked for once, also a word that a name repeats", () => {
    const matchAll = RegExp.prototype[Symbol.matchAll];
    let looks = 0;
    RegExp.prototype[Symbol.matchAll] = function (text) {
      looks++;
      return matchAll.call(this, text);
    };
    const looksFor = (shippingName: string, customerName?: string) => {
      looks = 0;
      assert.equal(maskBuyer(`to ${shippingName}, or Bora`, { shippingName, customerName }), "to [name], or [name]");
      return looks;
    };
    try {
      const once = looksFor("Ada Bora");
      assert.ok(once > 0);
      assert.equal(looksFor("Ada Bora Bora, Bora. Ada", "Ada Bora Bora Bora Ada"), once);
    } finally {
      RegExp.prototype[Symbol.matchAll] = matchAll;
    }
  });

  it("hide no error number that the shop itself wrote, and are hidden all the same after it", () => {
    const ours = "Printful POST /orders/7/confirm: 400 ";
    const lives = (line1: string, more: { line2?: string; postal_code?: string } = {}) => ({ shippingName: "Al Ng", customerPhone: "400-555-0199", shippingAddress: { line1, city: "Ajax", ...more } });
    const cases: Array<[buyer: ReturnType<typeof lives>, said: string, kept: string]> = [
      // The error number is also the house's, the flat's or the postcode.
      [lives("400 Main St"), "Order can't be confirmed", "Order can't be confirmed"],
      [lives("12 Oak St", { line2: "Apt 400" }), "Order can't be confirmed", "Order can't be confirmed"],
      [lives("12 Oak St", { postal_code: "400" }), "Order can't be confirmed", "Order can't be confirmed"],
      [lives("400 Main St"), "", ""],
      // Printful's own words may be the buyer's: hidden wherever they are.
      [lives("400 Main St"), "house 400 unknown, error 400", "house [address] unknown, error [address]"],
      [lives("400 Main St"), "400 Main St is unknown", "[address] is unknown"],
      // Only together with our number are these a detail.
      [lives("400 Main St"), "main st is unknown", "[address] is unknown"],
      [lives("400 A St"), "a st is unknown", "[address] is unknown"],
      [lives("12 Oak St"), "555 0199 is no phone", "[phone] is no phone"],
    ];
    for (const [who, said, kept] of cases) {
      assert.equal(maskBuyer((ours + said).trim(), who, ours), (ours + kept).trim(), `${who.shippingAddress.line1}: ${said}`);
    }
    // Not our words, or not at the start: all is hidden.
    for (const text of ["Printful POST /orders/7/confirm: 4000 Main", `It said: ${ours}`, "400 Main St"]) {
      assert.equal(maskBuyer(text, lives("400 Main St"), ours), maskBuyer(text, lives("400 Main St")), text);
    }
  });

  it("and nothing else is: the reason stays readable", () => {
    const reason = "Printful POST /orders/123456789/confirm: 400 No payment method on file for US orders";
    assert.equal(mask(reason), reason);
    assert.equal(maskBuyer(reason, { shippingAddress: null }), reason);
    assert.equal(maskBuyer(reason, { shippingName: "", customerPhone: "12", shippingAddress: { line1: " - ", city: null } }), reason);
  });
});

/** Captures everything written by console.log/info/warn/error/debug while `fn` runs. */
async function captureLogs(fn: () => Promise<void>): Promise<string[]> {
  const lines: string[] = [];
  const methods = ["log", "info", "warn", "error", "debug"] as const;
  const saved = methods.map((method) => console[method]);
  for (const method of methods) {
    console[method] = (...args: unknown[]) => {
      lines.push(args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg) ?? String(arg))).join(" "));
    };
  }
  try {
    await fn();
  } finally {
    methods.forEach((method, i) => (console[method] = saved[i]));
  }
  return lines;
}

function assertNoBuyerDetails(lines: string[]) {
  const all = lines.join("\n");
  for (const detail of BUYER_DETAILS) {
    assert.ok(!all.includes(detail), `logs must not contain "${detail}":\n${all}`);
  }
}

describe("maskEmails and errorForLog", () => {
  it("masks every email address and leaves the rest", () => {
    assert.equal(
      maskEmails(`Invalid email address: ${BUYER.email}, also "ops@a-ok.ai"`),
      'Invalid email address: [email], also "[email]"'
    );
    assert.equal(maskEmails("order pi_123: 2 item(s)"), "order pi_123: 2 item(s)");
  });

  it("logs an error's message and code with emails masked, and nothing else it carries", () => {
    const error = Object.assign(new Error(`Resend email failed: 422 {"message":"bad to: ${BUYER.email}"}`), {
      code: "validation_error",
      command: { name: "setex", args: [JSON.stringify({ email: BUYER.email, shipping: { name: BUYER.name } })] },
    });
    const text = errorForLog(error);
    assert.match(text, /Resend email failed: 422/);
    assert.match(text, /\(code: validation_error\)/);
    assert.match(text, /\[email\]/);
    assertNoBuyerDetails([text]);
  });

  it("handles things thrown that aren't errors", () => {
    assert.equal(errorForLog(`no ${BUYER.email}`), "no [email]");
    assert.equal(errorForLog(undefined), "undefined");
  });
});

describe("Stripe webhook logs", () => {
  const savedEnv = { ...process.env };
  const savedFetch = globalThis.fetch;
  let emails: Array<{ to: unknown; reply_to?: unknown; text: string }>;
  let resendStatus: number;

  beforeEach(() => {
    process.env.STRIPE_SECRET_KEY = "sk_test_log_privacy";
    standInPayment();
    process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET;
    process.env.RESEND_API_KEY = "re_test_log_privacy";
    process.env.ORDER_NOTIFICATION_EMAIL = "owner@example.com";
    delete process.env.STRIPE_WEBHOOK_SECRET_1;
    delete process.env.STRIPE_WEBHOOK_SECRET_2;
    delete process.env.REDIS_URL;
    delete process.env.PRINTFUL_API_TOKEN;
    emails = [];
    resendStatus = 200;
    globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
      assert.equal(String(url), "https://api.resend.com/emails", "only Resend should be called");
      const body = JSON.parse(String(init?.body));
      if (resendStatus !== 200) {
        // Resend's refusals can quote the address back.
        return new Response(JSON.stringify({ message: `Invalid \`to\` field: ${body.to}` }), { status: resendStatus });
      }
      emails.push(body);
      return new Response(JSON.stringify({ id: "email_1" }), { status: 200 });
    }) as typeof fetch;
  });

  afterEach(() => {
    process.env = { ...savedEnv };
    globalThis.fetch = savedFetch;
  });

  /** A signed payment_intent.succeeded for an agent (MPP) order, as Stripe sends it. */
  function agentPaymentEvent(): NextRequest {
    const paymentIntent = {
      id: "pi_log_privacy_1",
      object: "payment_intent",
      amount: 3600,
      created: Math.floor(Date.now() / 1000),
      livemode: false,
      receipt_email: BUYER.email,
      metadata: {
        source: "mpp-agent",
        agentId: "test-agent",
        customerEmail: BUYER.email,
        items: JSON.stringify([{ handle: "a-test-tee", variantId: "gid://a-ok/ProductVariant/1", quantity: 2, size: "M" }]),
      },
      shipping: {
        name: BUYER.name,
        phone: null,
        address: { line1: BUYER.line1, line2: null, city: BUYER.city, state: "OR", postal_code: BUYER.postal, country: "US" },
      },
    };
    const payload = JSON.stringify({
      id: "evt_log_privacy_1",
      object: "event",
      type: "payment_intent.succeeded",
      created: Math.floor(Date.now() / 1000),
      data: { object: paidAtStripe(paymentIntent) },
    });
    const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
    return new NextRequest("https://a-ok.ai/api/stripe/webhook", {
      method: "POST",
      body: payload,
      headers: { "stripe-signature": signature, "content-type": "application/json" },
    });
  }

  it("emails the buyer and the owner but logs only the Stripe id and counts", async () => {
    const { POST } = await import("../app/api/stripe/webhook/route");
    let status = 0;
    const lines = await captureLogs(async () => {
      status = (await POST(agentPaymentEvent())).status;
    });

    assert.equal(status, 200);
    // The order still goes out: the buyer's confirmation and the owner's alert, with the address.
    assert.equal(emails.length, 2);
    assert.equal(emails[0].to, BUYER.email);
    assert.deepEqual(emails[1].to, ["owner@example.com"]);
    assert.ok(emails[1].text.includes(BUYER.line1), "the owner's alert keeps the shipping address");

    assertNoBuyerDetails(lines);
    assert.ok(lines.some((line) => line.includes("Confirmation email sent for pi_log_privacy_1: 1 item(s)")), lines.join("\n"));
  });

  it("keeps the buyer's email out of the logs when Resend refuses and quotes it", async () => {
    const { POST } = await import("../app/api/stripe/webhook/route");
    resendStatus = 422;
    let status = 0;
    const lines = await captureLogs(async () => {
      status = (await POST(agentPaymentEvent())).status;
    });

    // The owner alert fails too, so Stripe is asked to retry.
    assert.equal(status, 500);
    assert.ok(lines.some((line) => line.includes("Confirmation email not sent") && line.includes("[email]")), lines.join("\n"));
    assertNoBuyerDetails(lines);
  });

  it("fails the run, naming the setting, when the owner's address setting holds no address", async () => {
    const { POST } = await import("../app/api/stripe/webhook/route");
    process.env.ORDER_NOTIFICATION_EMAIL = " , ";
    let status = 0;
    const lines = await captureLogs(async () => {
      status = (await POST(agentPaymentEvent())).status;
    });

    // Stripe retries a failed run, so the owner's email goes out once the setting is fixed.
    assert.equal(status, 500);
    assert.equal(emails.length, 1, "only the buyer's confirmation is sent");
    assert.equal(emails[0].to, BUYER.email);
    assert.ok(lines.some((line) => line.includes("Owner order email not sent: ORDER_NOTIFICATION_EMAIL must be set")), lines.join("\n"));
    assertNoBuyerDetails(lines);
  });
});

describe("Print this requests export key", () => {
  const savedKey = process.env.PRINT_REQUESTS_ADMIN_TOKEN;
  const KEY = "print-requests-test-key";

  beforeEach(() => {
    process.env.PRINT_REQUESTS_ADMIN_TOKEN = KEY;
    delete process.env.REDIS_URL;
  });

  afterEach(() => {
    if (savedKey === undefined) delete process.env.PRINT_REQUESTS_ADMIN_TOKEN;
    else process.env.PRINT_REQUESTS_ADMIN_TOKEN = savedKey;
  });

  async function get(url: string, headers: Record<string, string> = {}) {
    const { GET } = await import("../app/api/print-requests/top/route");
    return GET(new NextRequest(url, { headers }));
  }

  it("no longer opens with the key in the address", async () => {
    const response = await get(`https://a-ok.ai/api/print-requests/top?token=${KEY}`);
    assert.equal(response.status, 404);
  });

  it("opens with the key as a bearer token or in X-Admin-Token", async () => {
    const ways: Array<Record<string, string>> = [{ authorization: `Bearer ${KEY}` }, { "x-admin-token": KEY }];
    for (const headers of ways) {
      const response = await get("https://a-ok.ai/api/print-requests/top", headers);
      assert.equal(response.status, 200, JSON.stringify(headers));
      assert.ok(Array.isArray((await response.json()).ranked));
      assert.equal(response.headers.get("cache-control"), "no-store");
    }
  });

  it("refuses a wrong or missing key", async () => {
    assert.equal((await get("https://a-ok.ai/api/print-requests/top", { authorization: "Bearer nope" })).status, 404);
    assert.equal((await get("https://a-ok.ai/api/print-requests/top", { authorization: KEY })).status, 404);
    assert.equal((await get("https://a-ok.ai/api/print-requests/top")).status, 404);
  });
});
