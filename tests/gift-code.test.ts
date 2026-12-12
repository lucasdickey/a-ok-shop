import { afterEach, beforeEach, describe, it, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Stripe from "stripe";
import { NextRequest } from "next/server";
import { getStripeClient } from "@/app/lib/stripe-client";
import {
  GIFT_CARD_AMOUNTS_CENTS,
  GIFT_CARD_SOURCE,
  GIFT_CARD_TERMS,
  PROMOTION_CODE_KEY,
  giftCardAmountsText,
  giftCardCheckoutParams,
  giftCardCouponId,
  giftCardsOn,
  giftCodeGroups,
  isCheckoutSessionId,
  isGiftCardSession,
  issueGiftCode,
  newGiftCode,
  parseGiftCardCents,
} from "@/app/lib/gift-code";
import { GET as checkoutGet, POST as checkoutPost } from "@/app/api/gift-card/checkout/route";

/*
 * The A–OK gift card (app/lib/gift-code.ts): off unless SELL_GIFT_CARDS is "true"; its own Stripe
 * checkout with nothing to ship; and one code per paid checkout, however often the thank-you page
 * is reloaded or the webhook delivered, never sent to Printful or the owner's order email.
 */

const read = (file: string) => readFileSync(file, "utf8");
const SESSION_ID = `cs_test_${"a1B2".repeat(8)}`;
const PAYMENT_ID = "pi_gift_card_1";
const CODE = "GIFT23456789ABCD";

// ---------------------------------------------------------------------------------------------
// A stand-in for the few Stripe calls the gift card makes. It behaves as Stripe does where it
// matters here: a repeat of a create with the same idempotency key returns the first answer, and
// a second live promotion code with the same letters is refused.

type Promo = Stripe.PromotionCode & { idempotencyKey?: string };
type State = {
  sessions: Map<string, Record<string, unknown>>;
  payments: Map<string, Record<string, any>>;
  coupons: Map<string, Record<string, unknown>>;
  promos: Promo[];
  idempotent: Map<string, Promo>;
  calls: string[];
};

const stripeError = (code: string, message = code) => Object.assign(new Error(message), { code, type: "StripeInvalidRequestError" });

function newState(): State {
  return { sessions: new Map(), payments: new Map(), coupons: new Map(), promos: [], idempotent: new Map(), calls: [] };
}

function fakeResources(state: State) {
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  return {
    sessions: {
      retrieve: async (id: string) => {
        state.calls.push("sessions.retrieve");
        await tick();
        const session = state.sessions.get(id);
        if (!session) throw stripeError("resource_missing");
        const payment = typeof session.payment_intent === "string" ? state.payments.get(session.payment_intent) : null;
        return { ...session, payment_intent: payment ?? session.payment_intent };
      },
      listLineItems: async () => {
        state.calls.push("sessions.listLineItems");
        return { data: [], has_more: false };
      },
      create: async () => {
        throw new Error("no checkout should open here");
      },
    },
    paymentIntents: {
      retrieve: async (id: string) => state.payments.get(id),
      update: async (id: string, params: { metadata?: Record<string, string>; receipt_email?: string }) => {
        state.calls.push(`paymentIntents.update:${Object.keys(params).join(",")}`);
        await tick();
        const payment = state.payments.get(id)!;
        if (params.metadata) payment.metadata = { ...payment.metadata, ...params.metadata };
        return payment;
      },
    },
    coupons: {
      retrieve: async (id: string) => {
        await tick();
        const coupon = state.coupons.get(id);
        if (!coupon) throw stripeError("resource_missing");
        return coupon;
      },
      create: async (params: Stripe.CouponCreateParams) => {
        state.calls.push("coupons.create");
        await tick();
        if (state.coupons.has(params.id!)) throw stripeError("resource_already_exists");
        const coupon = { id: params.id, amount_off: params.amount_off, currency: params.currency, percent_off: null, valid: true, duration: params.duration, redeem_by: null };
        state.coupons.set(params.id!, coupon);
        return coupon;
      },
    },
    promotionCodes: {
      create: async (params: Stripe.PromotionCodeCreateParams, options?: { idempotencyKey?: string }) => {
        state.calls.push("promotionCodes.create");
        await tick();
        const key = options?.idempotencyKey;
        if (key && state.idempotent.has(key)) return state.idempotent.get(key)!;
        if (state.promos.some((promo) => promo.active && promo.code.toLowerCase() === params.code!.toLowerCase())) {
          throw stripeError("", "An active promotion code with `code` already exists.");
        }
        const promo = {
          id: `promo_${state.promos.length + 1}`,
          object: "promotion_code",
          active: true,
          code: params.code!,
          max_redemptions: params.max_redemptions ?? null,
          times_redeemed: 0,
          expires_at: params.expires_at ?? null,
          metadata: params.metadata ?? {},
          promotion: params.promotion,
          restrictions: params.restrictions,
        } as unknown as Promo;
        state.promos.push(promo);
        if (key) state.idempotent.set(key, promo);
        return promo;
      },
      list: async (params: { code?: string }) => ({ data: state.promos.filter((promo) => promo.code === params.code) }),
      retrieve: async (id: string) => {
        const promo = state.promos.find((item) => item.id === id);
        if (!promo) throw stripeError("resource_missing");
        return promo;
      },
    },
  };
}

function fakeStripe(state: State): Stripe {
  const { sessions, ...rest } = fakeResources(state);
  return { checkout: { sessions }, ...rest } as unknown as Stripe;
}

/** A gift card checkout as the shop opens it, then as Stripe holds it once paid. */
function addPaidCheckout(state: State, cents: 2500 | 5000 | 10000 = 5000, changes: Record<string, unknown> = {}) {
  const params = giftCardCheckoutParams(cents, { baseUrl: "https://a-ok.ai", code: CODE });
  state.payments.set(PAYMENT_ID, {
    id: PAYMENT_ID,
    object: "payment_intent",
    metadata: { ...params.payment_intent_data!.metadata },
    latest_charge: { id: "ch_1", object: "charge", refunded: false, amount_refunded: 0, receipt_email: null },
  });
  state.sessions.set(SESSION_ID, {
    id: SESSION_ID,
    object: "checkout.session",
    status: "complete",
    payment_status: "paid",
    currency: "usd",
    amount_subtotal: cents,
    amount_total: cents,
    metadata: params.metadata,
    payment_intent: PAYMENT_ID,
    customer_details: { email: "buyer@example.com" },
    ...changes,
  });
}

const promoCreates = (state: State) => state.calls.filter((call) => call === "promotionCodes.create").length;

// ---------------------------------------------------------------------------------------------

test("the switch is off unless SELL_GIFT_CARDS is \"true\"", () => {
  for (const value of [undefined, "", "false", "0", "1", "yes", "on", "truee"]) assert.equal(giftCardsOn(value), false, String(value));
  for (const value of ["true", "TRUE", " True "]) assert.equal(giftCardsOn(value), true, value);
  // Off by default: nothing in the repository turns it on.
  for (const file of ["vercel.json", "next.config.js", "package.json"]) assert.doesNotMatch(read(file), /SELL_GIFT_CARDS/, file);
});

test("cards are sold at $25, $50 and $100 only", () => {
  assert.deepEqual([...GIFT_CARD_AMOUNTS_CENTS], [2500, 5000, 10000]);
  assert.equal(giftCardAmountsText(), "$25, $50 or $100");
  assert.equal(parseGiftCardCents(5000), 5000);
  assert.equal(parseGiftCardCents("10000"), 10000);
  for (const value of [0, 1, 2499, 3000, -2500, 2500.5, "25", "abc", null, undefined, {}, [2500]]) {
    assert.equal(parseGiftCardCents(value), null, JSON.stringify(value));
  }
});

test("a code is GIFT and 12 letters or digits, with none that misread off paper", () => {
  const seen = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const code = newGiftCode();
    assert.match(code, /^GIFT[23456789A-HJ-NP-Z]{12}$/);
    seen.add(code);
  }
  assert.equal(seen.size, 200, "codes don't repeat");
  assert.deepEqual(giftCodeGroups(CODE), ["GIFT", "2345", "6789", "ABCD"]);
});

test("the checkout holds one card, nothing to ship, cards only, and no discount code", () => {
  const params = giftCardCheckoutParams(5000, {
    baseUrl: "https://a-ok.ai",
    labels: { channel: "site", source_tag: "team-check", posthog_distinct_id: "visitor-123", cart_offer: undefined },
    code: CODE,
  });
  assert.equal(params.mode, "payment");
  assert.equal(params.line_items?.length, 1);
  const line = params.line_items![0];
  assert.equal(line.quantity, 1);
  assert.equal(line.price_data?.currency, "usd");
  assert.equal(line.price_data?.unit_amount, 5000);
  assert.equal(line.price_data?.product_data?.name, "A-OK gift card, $50");
  assert.deepEqual(params.payment_method_types, ["card"]);
  assert.equal(params.allow_promotion_codes, false);
  assert.equal(params.discounts, undefined);
  assert.equal(params.shipping_address_collection, undefined);
  assert.equal(params.shipping_options, undefined);
  assert.equal(params.automatic_tax, undefined);
  assert.equal(params.custom_fields, undefined, "no gift message field: nothing is packed");
  assert.equal(params.success_url, "https://a-ok.ai/checkout/gift-card?session_id={CHECKOUT_SESSION_ID}");
  assert.equal(params.cancel_url, "https://a-ok.ai/gift-card");
  assert.equal(params.client_reference_id, "visitor-123");
  assert.deepEqual(params.metadata, {
    channel: "site",
    source_tag: "team-check",
    posthog_distinct_id: "visitor-123",
    source: GIFT_CARD_SOURCE,
    gift_card_cents: "5000",
    gift_card_code: CODE,
  });
  assert.equal(params.payment_intent_data?.metadata?.source, GIFT_CARD_SOURCE);
  assert.ok(isGiftCardSession({ metadata: params.metadata as Stripe.Metadata }));
  assert.equal(isGiftCardSession({ metadata: { source: "a-ok-shop-catalog" } }), false);
  assert.equal(isGiftCardSession({ metadata: null }), false);
  // A label can't pass itself off as the card's own fields.
  const sneaky = giftCardCheckoutParams(2500, { baseUrl: "https://a-ok.ai", labels: { gift_card_cents: "10000", source: "x" } });
  assert.equal(sneaky.metadata?.gift_card_cents, "2500");
  assert.equal(sneaky.metadata?.source, GIFT_CARD_SOURCE);
  assert.match(String(sneaky.metadata?.gift_card_code), /^GIFT/);
});

test("the thank-you page takes a Checkout Session id and nothing else", () => {
  assert.ok(isCheckoutSessionId(SESSION_ID));
  assert.ok(isCheckoutSessionId(`cs_live_${"x".repeat(40)}`));
  for (const value of ["", "pi_123456789012345678901234", "cs_test_short", `cs_test_${"a".repeat(30)}/../x`, ["cs_test_x"], undefined]) {
    assert.equal(isCheckoutSessionId(value), false, JSON.stringify(value));
  }
});

describe("one code per paid checkout", () => {
  it("makes one single-use code worth the card, with no expiry, once Stripe shows it paid", async () => {
    const state = newState();
    addPaidCheckout(state, 5000);
    const answer = await issueGiftCode(fakeStripe(state), SESSION_ID);
    assert.deepEqual(answer, { status: "ready", code: CODE, cents: 5000 });

    assert.equal(state.promos.length, 1);
    const [promo] = state.promos;
    assert.equal(promo.code, CODE);
    assert.equal(promo.max_redemptions, 1);
    assert.equal(promo.expires_at, null);
    assert.deepEqual(promo.restrictions, { minimum_amount: 5000, minimum_amount_currency: "usd" });
    assert.deepEqual(promo.promotion, { type: "coupon", coupon: giftCardCouponId(5000) });
    assert.equal(promo.metadata?.checkout_session, SESSION_ID);

    const coupon = state.coupons.get(giftCardCouponId(5000))!;
    assert.equal(coupon.amount_off, 5000);
    assert.equal(coupon.currency, "usd");
    assert.equal(coupon.duration, "once");
    assert.equal(coupon.redeem_by, null);
    // The code's id is kept on the payment.
    assert.equal(state.payments.get(PAYMENT_ID)!.metadata[PROMOTION_CODE_KEY], promo.id);
  });

  it("reloads and repeats find the same code and make no other", async () => {
    const state = newState();
    addPaidCheckout(state);
    const stripe = fakeStripe(state);
    const first = await issueGiftCode(stripe, SESSION_ID);
    for (let i = 0; i < 3; i++) assert.deepEqual(await issueGiftCode(stripe, SESSION_ID), first);
    assert.equal(promoCreates(state), 1);
    assert.equal(state.promos.length, 1);
  });

  it("the page and the webhook asking at the same moment still make one code", async () => {
    const state = newState();
    addPaidCheckout(state);
    const stripe = fakeStripe(state);
    const answers = await Promise.all([issueGiftCode(stripe, SESSION_ID), issueGiftCode(stripe, SESSION_ID), issueGiftCode(stripe, SESSION_ID)]);
    for (const answer of answers) assert.deepEqual(answer, { status: "ready", code: CODE, cents: 5000 });
    assert.equal(state.promos.length, 1);
    assert.equal(state.coupons.size, 1);
  });

  it("a code made by a run that stopped before noting it is found again, days later, not made twice", async () => {
    const state = newState();
    addPaidCheckout(state);
    const stripe = fakeStripe(state);
    await issueGiftCode(stripe, SESSION_ID);
    // As if the run had stopped before writing the id, and Stripe had since forgotten the request.
    delete state.payments.get(PAYMENT_ID)!.metadata[PROMOTION_CODE_KEY];
    state.idempotent.clear();
    assert.deepEqual(await issueGiftCode(stripe, SESSION_ID), { status: "ready", code: CODE, cents: 5000 });
    assert.equal(state.promos.length, 1);
    assert.equal(state.payments.get(PAYMENT_ID)!.metadata[PROMOTION_CODE_KEY], state.promos[0].id);
  });

  it("a checkout not yet paid gets no code", async () => {
    for (const changes of [{ payment_status: "unpaid" }, { status: "open", payment_status: "unpaid" }, { status: "expired" }]) {
      const state = newState();
      addPaidCheckout(state, 5000, changes);
      assert.deepEqual(await issueGiftCode(fakeStripe(state), SESSION_ID), { status: "unpaid" }, JSON.stringify(changes));
      assert.equal(promoCreates(state), 0);
    }
  });

  it("a payment refunded before its code was made gets none", async () => {
    const state = newState();
    addPaidCheckout(state);
    state.payments.get(PAYMENT_ID)!.latest_charge.amount_refunded = 5000;
    state.payments.get(PAYMENT_ID)!.latest_charge.refunded = true;
    assert.deepEqual(await issueGiftCode(fakeStripe(state), SESSION_ID), { status: "refunded" });
    assert.equal(promoCreates(state), 0);
  });

  it("anything but a gift card checkout the shop opened gets nothing", async () => {
    const quiet = console.error;
    console.error = () => {};
    try {
      const cases: Array<Record<string, unknown>> = [
        { metadata: { source: "a-ok-shop-catalog" } },
        { metadata: null },
        { amount_subtotal: 2500 }, // paid less than the card
        { currency: "cad" },
        { metadata: { ...giftCardCheckoutParams(5000, { baseUrl: "x", code: CODE }).metadata, gift_card_cents: "7500" } },
        { metadata: { ...giftCardCheckoutParams(5000, { baseUrl: "x", code: CODE }).metadata, gift_card_code: "SAVE100" } },
      ];
      for (const changes of cases) {
        const state = newState();
        addPaidCheckout(state, 5000, changes);
        assert.equal(await issueGiftCode(fakeStripe(state), SESSION_ID), null, JSON.stringify(changes));
        assert.equal(promoCreates(state), 0);
      }
      assert.equal(await issueGiftCode(fakeStripe(newState()), SESSION_ID), null, "unknown checkout");
    } finally {
      console.error = quiet;
    }
  });

  it("says when a code has been used, or turned off in Stripe", async () => {
    const state = newState();
    addPaidCheckout(state, 2500);
    const stripe = fakeStripe(state);
    await issueGiftCode(stripe, SESSION_ID);
    state.promos[0].times_redeemed = 1;
    assert.deepEqual(await issueGiftCode(stripe, SESSION_ID), { status: "used", code: CODE, cents: 2500 });
    state.promos[0].active = false;
    assert.equal((await issueGiftCode(stripe, SESSION_ID))?.status, "off");
  });

  it("refuses to sell the wrong value if a card's coupon was edited by hand", async () => {
    const state = newState();
    addPaidCheckout(state, 5000);
    state.coupons.set(giftCardCouponId(5000), { id: giftCardCouponId(5000), amount_off: 500, currency: "usd", percent_off: null, valid: true });
    await assert.rejects(issueGiftCode(fakeStripe(state), SESSION_ID), /isn't \$50 off/);
    assert.equal(promoCreates(state), 0);
  });
});

describe("the gift card's checkout route", () => {
  const savedEnv = { ...process.env };
  const created: Stripe.Checkout.SessionCreateParams[] = [];

  beforeEach(() => {
    process.env.STRIPE_SECRET_KEY = "sk_test_gift_card_stand_in";
    delete process.env.SELL_GIFT_CARDS;
    delete process.env.SITE_URL;
    delete process.env.NEXT_PUBLIC_SITE_URL;
    delete process.env.VERCEL_URL;
    delete process.env.VERCEL_ENV;
    created.length = 0;
    const stripe = getStripeClient()!;
    Object.assign(stripe.checkout.sessions, {
      create: async (params: Stripe.Checkout.SessionCreateParams) => {
        created.push(params);
        return { id: SESSION_ID, url: `https://checkout.stripe.com/c/pay/${SESSION_ID}`, metadata: params.metadata };
      },
    });
  });

  afterEach(() => {
    process.env = { ...savedEnv };
  });

  const ask = (body: unknown) =>
    checkoutPost(
      new NextRequest("https://a-ok.ai/api/gift-card/checkout", {
        method: "POST",
        body: JSON.stringify(body),
        headers: { "content-type": "application/json", host: "a-ok.ai", "x-vercel-ip-country": "US" },
      })
    );

  it("answers not found, and opens nothing, while the switch is off", async () => {
    for (const setting of [undefined, "false", "1"]) {
      if (setting === undefined) delete process.env.SELL_GIFT_CARDS;
      else process.env.SELL_GIFT_CARDS = setting;
      const response = await ask({ cents: 5000 });
      assert.equal(response.status, 404, String(setting));
      assert.equal(checkoutGet().status, 404);
    }
    assert.equal(created.length, 0);
  });

  it("opens the card's checkout while the switch is on, labelled like the cart's", async () => {
    process.env.SELL_GIFT_CARDS = "true";
    const response = await ask({ cents: 10000, source_tag: "team-check", analytics_id: "visitor-abcdef12" });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { url: `https://checkout.stripe.com/c/pay/${SESSION_ID}` });
    assert.equal(created.length, 1);
    const [params] = created;
    assert.equal(params.line_items?.[0].price_data?.unit_amount, 10000);
    assert.equal(params.metadata?.source, GIFT_CARD_SOURCE);
    assert.equal(params.metadata?.source_tag, "team-check");
    assert.equal(params.metadata?.posthog_distinct_id, "visitor-abcdef12");
    assert.equal(params.success_url, "https://a-ok.ai/checkout/gift-card?session_id={CHECKOUT_SESSION_ID}");
    assert.ok(params.branding_settings, "the shop's own name and colours on Stripe's page");
    // GET still answers nothing.
    assert.equal(checkoutGet().status, 404);
  });

  it("refuses an amount the shop doesn't sell", async () => {
    process.env.SELL_GIFT_CARDS = "true";
    for (const body of [{ cents: 3000 }, { cents: "lots" }, {}, null, { cents: 1 }]) {
      assert.equal((await ask(body)).status, 400, JSON.stringify(body));
    }
    assert.equal(created.length, 0);
  });
});

describe("the payment webhook", () => {
  const WEBHOOK_SECRET = "whsec_gift_card_test";
  const savedEnv = { ...process.env };
  const savedFetch = globalThis.fetch;
  let fetched: string[];
  let state: State;

  beforeEach(() => {
    process.env.STRIPE_SECRET_KEY = "sk_test_gift_card_stand_in";
    process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET;
    // Set as on a live server, so an order email or Printful call would go out if the card took that path.
    process.env.RESEND_API_KEY = "re_test_gift_card";
    process.env.ORDER_NOTIFICATION_EMAIL = "owner@example.com";
    process.env.PRINTFUL_API_TOKEN = "printful_test_token";
    delete process.env.STRIPE_WEBHOOK_SECRET_1;
    delete process.env.STRIPE_WEBHOOK_SECRET_2;
    delete process.env.REDIS_URL;
    delete process.env.SELL_GIFT_CARDS; // a card already paid for gets its code with the switch off
    fetched = [];
    globalThis.fetch = (async (url: string | URL) => {
      fetched.push(String(url));
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    state = newState();
    const stripe = getStripeClient()!;
    const fake = fakeResources(state);
    Object.assign(stripe.checkout.sessions, fake.sessions);
    Object.assign(stripe.paymentIntents, fake.paymentIntents);
    Object.assign(stripe.coupons, fake.coupons);
    Object.assign(stripe.promotionCodes, fake.promotionCodes);
  });

  afterEach(() => {
    process.env = { ...savedEnv };
    globalThis.fetch = savedFetch;
  });

  async function deliver(type: string, eventId: string) {
    const payload = JSON.stringify({
      id: eventId,
      object: "event",
      type,
      created: Math.floor(Date.now() / 1000),
      data: { object: state.sessions.get(SESSION_ID) },
    });
    const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
    const { POST } = await import("../app/api/stripe/webhook/route");
    const quiet = console.log;
    console.log = () => {};
    try {
      return await POST(
        new NextRequest("https://a-ok.ai/api/stripe/webhook", {
          method: "POST",
          body: payload,
          headers: { "stripe-signature": signature, "content-type": "application/json" },
        })
      );
    } finally {
      console.log = quiet;
    }
  }

  it("makes the card's code once, and sends nothing to Printful or the owner's order email", async () => {
    addPaidCheckout(state, 5000);
    assert.equal((await deliver("checkout.session.completed", "evt_gift_1")).status, 200);
    // Stripe delivers again, and retries.
    assert.equal((await deliver("checkout.session.completed", "evt_gift_1")).status, 200);
    assert.equal((await deliver("checkout.session.completed", "evt_gift_2")).status, 200);

    assert.equal(state.promos.length, 1);
    assert.equal(state.promos[0].code, CODE);
    assert.deepEqual(fetched, [], "no Printful order, no owner email");
    assert.ok(!state.calls.includes("sessions.listLineItems"), "never read as an order to print");
    assert.ok(state.calls.includes("paymentIntents.update:receipt_email"), "the buyer gets Stripe's receipt");
  });

  it("makes no code for a checkout not yet paid", async () => {
    addPaidCheckout(state, 5000, { payment_status: "unpaid" });
    assert.equal((await deliver("checkout.session.completed", "evt_gift_3")).status, 200);
    assert.equal(state.promos.length, 0);
    assert.deepEqual(fetched, []);
  });
});

// The pages are TSX, which the test loader can't run, so they are read: each stops at the switch
// before anything else. Checked on a local build too (see the pull request).
test("while the switch is off, the pages answer not found and the gift guide shows no link", () => {
  const buyPage = read("app/gift-card/page.tsx");
  assert.match(buyPage, /export default function GiftCardPage\(\) \{\n  if \(!giftCardsOn\(\)\) notFound\(\);/);
  assert.match(buyPage, /export async function generateMetadata\(\): Promise<Metadata> \{\n  if \(!giftCardsOn\(\)\) return \{\};/);

  const thanks = read("app/checkout/gift-card/page.tsx");
  const body = thanks.slice(thanks.indexOf("export default async function GiftCardThanksPage"));
  assert.match(body, /^export default async function GiftCardThanksPage\([^)]*\) \{\n  if \(!giftCardsOn\(\)\) notFound\(\);/);
  // Nothing is asked of Stripe, and no lookup counted, before the switch and the id are checked.
  const switchAt = body.indexOf("if (!giftCardsOn()) notFound();");
  const idAt = body.indexOf("if (!isCheckoutSessionId(sessionId)) notFound();");
  assert.ok(switchAt >= 0 && idAt > switchAt);
  assert.ok(body.indexOf("giftCardLookupAllowed(") > idAt);
  assert.ok(body.indexOf("issueGiftCode(") > body.indexOf("giftCardLookupAllowed("));
  assert.match(thanks, /export const dynamic = "force-dynamic";/);
  assert.match(thanks, /robots: \{ index: false, follow: false \}/);
  assert.match(thanks, /referrer: "no-referrer"/);
  assert.match(thanks, /className=\{`ph-no-capture /, "the code stays out of analytics");

  const guide = read("app/gift-guide/page.tsx");
  const link = guide.indexOf("href={GIFT_CARD_PATH}");
  assert.ok(link > 0);
  assert.equal(guide.match(/GIFT_CARD_PATH/g)?.length, 2, "imported once and linked once");
  assert.match(guide.slice(guide.lastIndexOf("{giftCardsOn() && (", link), link), /^\{giftCardsOn\(\) && \(\s*<p/);
});

test("the gift card's words follow the brand: plain, no hype, and the terms shown before paying", () => {
  const pages = ["app/gift-card/page.tsx", "app/checkout/gift-card/page.tsx", "app/gift-card/BuyGiftCard.tsx"].map(read).join("\n");
  const words = [pages, ...GIFT_CARD_TERMS].join("\n");
  assert.doesNotMatch(words, /!\s*<|!"|perfect gift|hurry|last chance|don't miss|amazing|banana/i);
  assert.match(read("app/gift-card/page.tsx"), /GIFT_CARD_TERMS\.map/);
  // The minimum the page states is the one each code carries.
  assert.match(GIFT_CARD_TERMS[0], /at least the card's value/);
  assert.match(read("app/lib/gift-code.ts"), /restrictions: \{ minimum_amount: cents, minimum_amount_currency: "usd" \}/);
  assert.match(GIFT_CARD_TERMS[1], /doesn't expire/);
});
