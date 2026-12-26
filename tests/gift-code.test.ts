import { afterEach, beforeEach, describe, it, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import Stripe from "stripe";
import { NextRequest } from "next/server";
import { getStripeClient } from "@/app/lib/stripe-client";
import {
  GIFT_CARD_AMOUNTS_CENTS,
  GIFT_CARD_CHECKOUT_SECONDS,
  GIFT_CARD_COUNTRY_NOTE,
  GIFT_CARD_SOURCE,
  GIFT_CARD_TERMS,
  GIFT_CARD_TERMS_PATH,
  PROMOTION_CODE_KEY,
  TURNED_OFF_KEY,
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
  recheckGiftCodeOfPayment,
} from "@/app/lib/gift-code";
import * as checkoutRoute from "@/app/api/gift-card/checkout/route";

const checkoutPost = checkoutRoute.POST;
/** Every way to ask the checkout route other than POST. */
const otherAsks = () => [checkoutRoute.GET, checkoutRoute.PUT, checkoutRoute.PATCH, checkoutRoute.DELETE, checkoutRoute.OPTIONS].map((ask) => ask().status);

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
// matters here: a repeat of a create with the same idempotency key returns the first answer, or
// is refused while the first is still running; a second live promotion code with the same
// letters is refused; and a code is turned off once it has had its one use (redeem).

type Promo = Stripe.PromotionCode & { idempotencyKey?: string };
type State = {
  sessions: Map<string, Record<string, unknown>>;
  payments: Map<string, Record<string, any>>;
  coupons: Map<string, Record<string, unknown>>;
  promos: Promo[];
  idempotent: Map<string, Promo>;
  running: Set<string>;
  /** When set, the next promotion code create fails with it. */
  failCreate?: Error;
  /** When set, runs as a promotion code is made, before Stripe answers (a refund landing then). */
  whileCreating?: () => void;
  calls: string[];
};

const stripeError = (code: string, message = code, type = "StripeInvalidRequestError") => Object.assign(new Error(message), { code, type });

function newState(): State {
  return { sessions: new Map(), payments: new Map(), coupons: new Map(), promos: [], idempotent: new Map(), running: new Set(), calls: [] };
}

/** An order spends the code, as at Stripe: one use, and it turns off. */
function redeem(promo: Promo) {
  promo.times_redeemed = 1;
  promo.active = false;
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
        // A copy, as over the network: a later change at Stripe isn't seen without reading again.
        return { ...session, payment_intent: payment ? structuredClone(payment) : session.payment_intent };
      },
      list: async (params: { payment_intent?: string }) => {
        state.calls.push("sessions.list");
        return { data: Array.from(state.sessions.values()).filter((session) => session.payment_intent === params.payment_intent) };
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
      retrieve: async (id: string) => {
        state.calls.push("paymentIntents.retrieve");
        const payment = state.payments.get(id);
        return payment && structuredClone(payment);
      },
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
        const coupon = { id: params.id, amount_off: params.amount_off, currency: params.currency, percent_off: null, valid: true, duration: params.duration, redeem_by: null, max_redemptions: null };
        state.coupons.set(params.id!, coupon);
        return coupon;
      },
    },
    promotionCodes: {
      create: async (params: Stripe.PromotionCodeCreateParams, options?: { idempotencyKey?: string }) => {
        state.calls.push("promotionCodes.create");
        const key = options?.idempotencyKey;
        if (key && state.running.has(key)) {
          throw stripeError("idempotency_key_in_use", "Another request with this key is running.", "StripeIdempotencyError");
        }
        if (key) state.running.add(key);
        await tick();
        if (key) state.running.delete(key);
        if (key && state.idempotent.has(key)) return state.idempotent.get(key)!;
        state.whileCreating?.();
        state.whileCreating = undefined;
        if (state.failCreate) {
          const failure = state.failCreate;
          state.failCreate = undefined;
          throw failure;
        }
        if (state.promos.some((promo) => promo.active && promo.code.toLowerCase() === params.code!.toLowerCase())) {
          throw stripeError("", `An active promotion code with code ${params.code} already exists.`);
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
      update: async (id: string, params: Stripe.PromotionCodeUpdateParams) => {
        state.calls.push(`promotionCodes.update:${id}`);
        await tick();
        const promo = state.promos.find((item) => item.id === id);
        if (!promo) throw stripeError("resource_missing");
        if (params.active !== undefined) promo.active = params.active;
        if (params.metadata) promo.metadata = { ...promo.metadata, ...(params.metadata as Record<string, string>) };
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
    latest_charge: { id: "ch_1", object: "charge", refunded: false, amount_refunded: 0, disputed: false, receipt_email: null },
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
const promoUpdates = (state: State) => state.calls.filter((call) => call.startsWith("promotionCodes.update")).length;

/** Stripe's record of the card's charge after a refund (all of it, or the part given) or a dispute. */
function refund(state: State, cents = 5000) {
  const charge = state.payments.get(PAYMENT_ID)!.latest_charge;
  charge.amount_refunded = cents;
  charge.refunded = cents >= 5000;
}
function dispute(state: State) {
  state.payments.get(PAYMENT_ID)!.latest_charge.disputed = true;
}

// ---------------------------------------------------------------------------------------------

test("the switch is off unless SELL_GIFT_CARDS is \"true\"", () => {
  for (const value of [undefined, "", "false", "0", "1", "yes", "on", "truee"]) assert.equal(giftCardsOn(value), false, String(value));
  for (const value of ["true", "TRUE", " True "]) assert.equal(giftCardsOn(value), true, value);
  // Off by default: nothing in the repository turns it on, including the settings files Next loads.
  const settings = ["vercel.json", "next.config.js", "package.json", ".env", ".env.production", ".env.example"].filter((file) => existsSync(file));
  assert.ok(settings.length >= 3);
  for (const file of settings) assert.doesNotMatch(read(file), /SELL_GIFT_CARDS/, file);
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
  const now = Date.UTC(2026, 11, 12, 15, 0, 0);
  const params = giftCardCheckoutParams(5000, {
    baseUrl: "https://a-ok.ai",
    labels: { channel: "site", source_tag: "team-check", posthog_distinct_id: "visitor-123", cart_offer: undefined },
    code: CODE,
    now,
  });
  assert.equal(params.mode, "payment");
  assert.equal(params.line_items?.length, 1);
  const line = params.line_items![0];
  assert.equal(line.quantity, 1);
  assert.equal(line.price_data?.currency, "usd");
  assert.equal(line.price_data?.unit_amount, 5000);
  assert.equal(line.price_data?.product_data?.name, "A-OK gift card, $50");
  assert.match(String(line.price_data?.product_data?.description), /off an order of \$50 or more/, "the minimum order, on Stripe's page too");
  // Payable for an hour, so turning the switch off ends sales within the hour.
  assert.equal(GIFT_CARD_CHECKOUT_SECONDS, 3600);
  assert.equal(params.expires_at, now / 1000 + 3600);
  const unset = giftCardCheckoutParams(2500, { baseUrl: "https://a-ok.ai" }).expires_at!;
  assert.ok(Math.abs(unset - (Date.now() / 1000 + 3600)) < 60, "uses the clock when no time is given");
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
    const answers = await Promise.allSettled([issueGiftCode(stripe, SESSION_ID), issueGiftCode(stripe, SESSION_ID), issueGiftCode(stripe, SESSION_ID)]);
    // Stripe refuses a repeat while the first is still running: that ask fails, and its page says
    // to reload, or Stripe sends the webhook again. Every ask that answers gets the one code.
    const ready = answers.filter((answer) => answer.status === "fulfilled");
    assert.ok(ready.length >= 1);
    for (const answer of ready) assert.deepEqual(answer.value, { status: "ready", code: CODE, cents: 5000 });
    assert.equal(state.promos.length, 1);
    assert.equal(state.coupons.size, 1);
    assert.deepEqual(await issueGiftCode(stripe, SESSION_ID), { status: "ready", code: CODE, cents: 5000 }, "a reload");
    assert.equal(state.promos.length, 1);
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

  it("...and once that code is used, a reload shows it used and makes no live one in its place", async () => {
    const state = newState();
    addPaidCheckout(state);
    const stripe = fakeStripe(state);
    await issueGiftCode(stripe, SESSION_ID);
    delete state.payments.get(PAYMENT_ID)!.metadata[PROMOTION_CODE_KEY];
    state.idempotent.clear();
    // Spent and so turned off: Stripe would now take a second live code with the same letters.
    redeem(state.promos[0]);
    assert.deepEqual(await issueGiftCode(stripe, SESSION_ID), { status: "used", code: CODE, cents: 5000 });
    assert.equal(promoCreates(state), 1);
    assert.equal(state.promos.length, 1);
  });

  it("an error from Stripe while making a code never carries the code into the logs", async () => {
    const state = newState();
    addPaidCheckout(state);
    state.failCreate = stripeError("parameter_invalid_string", `Invalid code: ${CODE}`);
    const failure = await issueGiftCode(fakeStripe(state), SESSION_ID).then(
      () => assert.fail("should have thrown"),
      (error: Error) => error
    );
    assert.match(failure.message, /No gift code made for checkout cs_test_\w+ \(Stripe: parameter_invalid_string\)/);
    assert.ok(!failure.message.includes(CODE));
    assert.equal(state.promos.length, 0);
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

  it("says when a code has been used, or turned off in Stripe without being used", async () => {
    const state = newState();
    addPaidCheckout(state, 2500);
    const stripe = fakeStripe(state);
    await issueGiftCode(stripe, SESSION_ID);
    // Stripe turns a code off once used: that still reads as used, not as turned off.
    redeem(state.promos[0]);
    assert.deepEqual(await issueGiftCode(stripe, SESSION_ID), { status: "used", code: CODE, cents: 2500 });
    state.promos[0].times_redeemed = 0;
    assert.equal((await issueGiftCode(stripe, SESSION_ID))?.status, "off");
  });

  it("refuses to sell the wrong value, or a code with limits, if a card's coupon was edited by hand", async () => {
    const good = { id: giftCardCouponId(5000), amount_off: 5000, currency: "usd", percent_off: null, valid: true, redeem_by: null, max_redemptions: null };
    const cases: Array<[Record<string, unknown>, RegExp]> = [
      [{ amount_off: 500 }, /isn't \$50 off/],
      [{ redeem_by: 1798761600 }, /an end date, a use limit or a product limit/],
      [{ max_redemptions: 100 }, /an end date, a use limit or a product limit/],
      [{ applies_to: { products: ["prod_1"] } }, /an end date, a use limit or a product limit/],
    ];
    for (const [changes, message] of cases) {
      const state = newState();
      addPaidCheckout(state, 5000);
      state.coupons.set(giftCardCouponId(5000), { ...good, ...changes });
      await assert.rejects(issueGiftCode(fakeStripe(state), SESSION_ID), message, JSON.stringify(changes));
      assert.equal(promoCreates(state), 0);
    }
    // The coupon as the shop makes it passes.
    const state = newState();
    addPaidCheckout(state, 5000);
    state.coupons.set(giftCardCouponId(5000), { ...good, applies_to: { products: [] } });
    assert.equal((await issueGiftCode(fakeStripe(state), SESSION_ID))?.status, "ready");
  });
});

describe("a gift card refunded or disputed", () => {
  it("a refund after the code was made turns it off, notes why, and the page says refunded", async () => {
    const state = newState();
    addPaidCheckout(state);
    const stripe = fakeStripe(state);
    assert.equal((await issueGiftCode(stripe, SESSION_ID))?.status, "ready");
    refund(state);
    assert.deepEqual(await issueGiftCode(stripe, SESSION_ID), { status: "refunded" });
    assert.equal(state.promos[0].active, false);
    assert.equal(state.promos[0].metadata?.[TURNED_OFF_KEY], "refunded");
    // Asked again, nothing more changes.
    assert.deepEqual(await issueGiftCode(stripe, SESSION_ID), { status: "refunded" });
    assert.equal(promoUpdates(state), 1);
    assert.equal(state.promos.length, 1);
  });

  it("a code the owner turns back on afterwards (a dispute won) is left on", async () => {
    const state = newState();
    addPaidCheckout(state);
    const stripe = fakeStripe(state);
    await issueGiftCode(stripe, SESSION_ID);
    dispute(state);
    assert.deepEqual(await issueGiftCode(stripe, SESSION_ID), { status: "disputed" });
    // Stripe still marks the charge disputed once the shop wins; the owner turns the code back on.
    state.promos[0].active = true;
    assert.deepEqual(await issueGiftCode(stripe, SESSION_ID), { status: "ready", code: CODE, cents: 5000 });
    assert.deepEqual(await recheckGiftCodeOfPayment(stripe, PAYMENT_ID), { status: "ready", code: CODE, cents: 5000 });
    assert.equal(state.promos[0].active, true);
    assert.equal(promoUpdates(state), 1);
  });

  it("a dispute after a part refund turns off again a code the owner turned back on", async () => {
    const state = newState();
    addPaidCheckout(state);
    const stripe = fakeStripe(state);
    await issueGiftCode(stripe, SESSION_ID);
    refund(state, 1000);
    assert.deepEqual(await issueGiftCode(stripe, SESSION_ID), { status: "refunded" });
    assert.equal(state.promos[0].metadata?.[TURNED_OFF_KEY], "refunded");
    // The owner turns the code back on after the part refund; it stays on.
    state.promos[0].active = true;
    assert.deepEqual(await issueGiftCode(stripe, SESSION_ID), { status: "ready", code: CODE, cents: 5000 });
    // Then the buyer disputes the payment: a new reason, so it goes off once more.
    dispute(state);
    assert.deepEqual(await recheckGiftCodeOfPayment(stripe, PAYMENT_ID), { status: "disputed" });
    assert.equal(state.promos[0].active, false);
    assert.equal(state.promos[0].metadata?.[TURNED_OFF_KEY], "disputed,refunded");
    assert.deepEqual(await issueGiftCode(stripe, SESSION_ID), { status: "disputed" });
    assert.equal(promoUpdates(state), 2);
    // The owner wins the dispute and turns it on again: both reasons are noted, so it stays on.
    state.promos[0].active = true;
    assert.deepEqual(await issueGiftCode(stripe, SESSION_ID), { status: "ready", code: CODE, cents: 5000 });
    assert.equal(promoUpdates(state), 2);
  });

  it("a refund after a dispute turns off again a code the owner turned back on", async () => {
    const state = newState();
    addPaidCheckout(state);
    const stripe = fakeStripe(state);
    await issueGiftCode(stripe, SESSION_ID);
    dispute(state);
    assert.deepEqual(await issueGiftCode(stripe, SESSION_ID), { status: "disputed" });
    state.promos[0].active = true;
    refund(state, 1000);
    // The page names the dispute first, as the graver of the two.
    assert.deepEqual(await issueGiftCode(stripe, SESSION_ID), { status: "disputed" });
    assert.equal(state.promos[0].active, false);
    assert.equal(state.promos[0].metadata?.[TURNED_OFF_KEY], "disputed,refunded");
    assert.equal(promoUpdates(state), 2);
  });

  it("a part refund counts as a refund", async () => {
    const state = newState();
    addPaidCheckout(state);
    const stripe = fakeStripe(state);
    await issueGiftCode(stripe, SESSION_ID);
    refund(state, 1000);
    assert.deepEqual(await issueGiftCode(stripe, SESSION_ID), { status: "refunded" });
    assert.equal(state.promos[0].active, false);
  });

  it("a dispute turns the code off, and one before the code was made means none is made", async () => {
    const after = newState();
    addPaidCheckout(after);
    await issueGiftCode(fakeStripe(after), SESSION_ID);
    dispute(after);
    assert.deepEqual(await issueGiftCode(fakeStripe(after), SESSION_ID), { status: "disputed" });
    assert.equal(after.promos[0].active, false);
    assert.equal(after.promos[0].metadata?.[TURNED_OFF_KEY], "disputed");

    const before = newState();
    addPaidCheckout(before);
    dispute(before);
    assert.deepEqual(await issueGiftCode(fakeStripe(before), SESSION_ID), { status: "disputed" });
    assert.equal(promoCreates(before), 0);
  });

  it("a code already used is left alone, and still shows as used", async () => {
    const state = newState();
    addPaidCheckout(state);
    const stripe = fakeStripe(state);
    await issueGiftCode(stripe, SESSION_ID);
    redeem(state.promos[0]);
    refund(state);
    assert.deepEqual(await issueGiftCode(stripe, SESSION_ID), { status: "used", code: CODE, cents: 5000 });
    assert.equal(promoUpdates(state), 0);
    assert.equal(state.promos[0].metadata?.[TURNED_OFF_KEY], undefined);
  });

  it("a code whose id never reached the payment is found by its letters and turned off", async () => {
    const state = newState();
    addPaidCheckout(state);
    const stripe = fakeStripe(state);
    await issueGiftCode(stripe, SESSION_ID);
    delete state.payments.get(PAYMENT_ID)!.metadata[PROMOTION_CODE_KEY];
    refund(state);
    assert.deepEqual(await issueGiftCode(stripe, SESSION_ID), { status: "refunded" });
    assert.equal(state.promos[0].active, false);
    assert.equal(promoCreates(state), 1);
  });

  it("a refund that lands while the code is being made still turns it off", async () => {
    const state = newState();
    addPaidCheckout(state);
    // The payment was read unrefunded; the refund, and its webhook finding no code yet, happen here.
    state.whileCreating = () => refund(state);
    assert.deepEqual(await issueGiftCode(fakeStripe(state), SESSION_ID), { status: "refunded" });
    assert.equal(state.promos.length, 1);
    assert.equal(state.promos[0].active, false);
    assert.equal(state.promos[0].metadata?.[TURNED_OFF_KEY], "refunded");
  });

  it("by payment: a refunded gift card's code is turned off; any other payment is left as it is", async () => {
    const state = newState();
    addPaidCheckout(state);
    const stripe = fakeStripe(state);
    await issueGiftCode(stripe, SESSION_ID);
    refund(state);
    assert.deepEqual(await recheckGiftCodeOfPayment(stripe, PAYMENT_ID), { status: "refunded" });
    assert.equal(state.promos[0].active, false);

    // A tee order's checkout, and a payment with no checkout at all (an agent's order).
    const other = newState();
    addPaidCheckout(other, 5000, { metadata: { source: "a-ok-shop-catalog" } });
    refund(other);
    assert.equal(await recheckGiftCodeOfPayment(fakeStripe(other), PAYMENT_ID), null);
    assert.equal(await recheckGiftCodeOfPayment(fakeStripe(other), "pi_agent_order"), null);
    assert.deepEqual(other.calls, ["sessions.list", "sessions.list"], "nothing read or changed past the lookup");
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

  const ask = (body: unknown, address = "203.0.113.7", country: string | null = "US") =>
    checkoutPost(
      new NextRequest("https://a-ok.ai/api/gift-card/checkout", {
        method: "POST",
        body: JSON.stringify(body),
        headers: { "content-type": "application/json", host: "a-ok.ai", "x-real-ip": address, ...(country === null ? {} : { "x-vercel-ip-country": country }) },
      })
    );

  it("answers not found, to every kind of ask, and opens nothing, while the switch is off", async () => {
    for (const setting of [undefined, "false", "1"]) {
      if (setting === undefined) delete process.env.SELL_GIFT_CARDS;
      else process.env.SELL_GIFT_CARDS = setting;
      const response = await ask({ cents: 5000 });
      assert.equal(response.status, 404, String(setting));
      assert.deepEqual(otherAsks(), [404, 404, 404, 404, 404], "GET, PUT, PATCH, DELETE and OPTIONS");
    }
    assert.equal(created.length, 0);
  });

  it("lets one visitor open ten checkouts in ten minutes, then asks them to wait", async () => {
    process.env.SELL_GIFT_CARDS = "true";
    const address = "198.51.100.42";
    for (let i = 0; i < 10; i++) assert.equal((await ask({ cents: 2500 }, address)).status, 200, `checkout ${i + 1}`);
    const refused = await ask({ cents: 2500 }, address);
    assert.equal(refused.status, 429);
    assert.match((await refused.json()).error, /wait a few minutes/);
    assert.equal(created.length, 10);
    // Someone else isn't held up.
    assert.equal((await ask({ cents: 2500 }, "198.51.100.43")).status, 200);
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
    assert.ok(params.expires_at, "payable for an hour");
    // POST alone: every other ask still answers nothing.
    assert.deepEqual(otherAsks(), [404, 404, 404, 404, 404]);
  });

  it("sells in the US only: refuses a visitor elsewhere, or whose country isn't known, before anything opens", async () => {
    process.env.SELL_GIFT_CARDS = "true";
    const address = "198.51.100.77";
    // More often than the ten checkouts one visitor may open: a refused ask isn't counted, so keeps no address.
    for (const country of ["CA", "GB", "DE", "MX", "XX", "T1", "", "USA", "CA", "FR", "AU", null]) {
      const response = await ask({ cents: 5000 }, address, country);
      assert.equal(response.status, 403, String(country));
      assert.deepEqual(await response.json(), { error: GIFT_CARD_COUNTRY_NOTE }, String(country));
    }
    assert.equal(created.length, 0);
    assert.equal((await ask({ cents: 5000 }, address)).status, 200, "the same visitor, once in the US");
    assert.match(GIFT_CARD_COUNTRY_NOTE, /sold in the US only/);
    // While the switch is off, a visitor abroad learns no more than anyone else.
    delete process.env.SELL_GIFT_CARDS;
    assert.equal((await ask({ cents: 5000 }, address, "CA")).status, 404);
  });

  it("says so wherever a gift card is offered, on Stripe's page, and in the terms and the privacy page", () => {
    assert.match(read("app/gift-card/page.tsx"), /\{giftCardAmountsText\(\)\}, sold in the US only\./);
    assert.match(read("app/gift-guide/page.tsx"), /\{giftCardAmountsText\(\)\}, sold in the US only\./);
    const params = giftCardCheckoutParams(5000, { baseUrl: "https://a-ok.ai" });
    assert.match(String((params.custom_text?.submit as { message: string }).message), /^Sold in the US only\./);
    assert.match(read("app/terms/page.tsx"), /Gift cards are sold in the US, in US dollars, for use at a-ok\.ai\./);
    const privacy = read("app/privacy/page.tsx").replace(/\s+/g, " ");
    assert.match(privacy, /Check, when you start to buy a gift card, that your connection seems to be in the US, the only place we sell them/);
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

  async function deliver(type: string, eventId: string, object: unknown = state.sessions.get(SESSION_ID)) {
    const payload = JSON.stringify({
      id: eventId,
      object: "event",
      type,
      created: Math.floor(Date.now() / 1000),
      data: { object },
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

  // As Stripe sends them: the refunded charge, and the dispute, each naming the payment.
  const refundedCharge = () => ({ id: "ch_1", object: "charge", refunded: true, amount_refunded: 5000, payment_intent: PAYMENT_ID });
  const newDispute = () => ({ id: "dp_1", object: "dispute", charge: "ch_1", payment_intent: PAYMENT_ID, status: "needs_response" });

  it("turns a card's code off when Stripe reports a refund, once, and sends nothing", async () => {
    addPaidCheckout(state, 5000);
    await deliver("checkout.session.completed", "evt_gift_4");
    refund(state);
    assert.equal((await deliver("charge.refunded", "evt_refund_1", refundedCharge())).status, 200);
    assert.equal(state.promos[0].active, false);
    assert.equal(state.promos[0].metadata?.[TURNED_OFF_KEY], "refunded");
    assert.equal((await deliver("charge.refunded", "evt_refund_1", refundedCharge())).status, 200);
    assert.equal(promoUpdates(state), 1, "a repeat changes nothing");
    assert.deepEqual(fetched, [], "no Printful order, no owner email");
  });

  it("turns a card's code off when Stripe reports a dispute", async () => {
    addPaidCheckout(state, 5000);
    await deliver("checkout.session.completed", "evt_gift_5");
    dispute(state);
    assert.equal((await deliver("charge.dispute.created", "evt_dispute_1", newDispute())).status, 200);
    assert.equal(state.promos[0].active, false);
    assert.equal(state.promos[0].metadata?.[TURNED_OFF_KEY], "disputed");
    assert.deepEqual(fetched, []);
  });

  it("a dispute after a part refund turns off once more a code the owner turned back on", async () => {
    addPaidCheckout(state, 5000);
    await deliver("checkout.session.completed", "evt_gift_6");
    refund(state, 1000);
    await deliver("charge.refunded", "evt_refund_3", refundedCharge());
    assert.equal(state.promos[0].metadata?.[TURNED_OFF_KEY], "refunded");
    state.promos[0].active = true;
    dispute(state);
    assert.equal((await deliver("charge.dispute.created", "evt_dispute_3", newDispute())).status, 200);
    assert.equal(state.promos[0].active, false);
    assert.equal(state.promos[0].metadata?.[TURNED_OFF_KEY], "disputed,refunded");
    assert.deepEqual(fetched, []);
  });

  it("counts a dispute from its event, before Stripe's charge shows it", async () => {
    addPaidCheckout(state, 5000);
    await deliver("checkout.session.completed", "evt_gift_7");
    // The charge isn't marked disputed yet when the event arrives.
    assert.equal((await deliver("charge.dispute.created", "evt_dispute_4", newDispute())).status, 200);
    assert.equal(state.promos[0].active, false);
    assert.equal(state.promos[0].metadata?.[TURNED_OFF_KEY], "disputed");
  });

  it("makes no code for a card whose dispute's event comes first", async () => {
    addPaidCheckout(state, 5000);
    assert.equal((await deliver("charge.dispute.created", "evt_dispute_5", newDispute())).status, 200);
    assert.equal(state.promos.length, 0);
  });

  it("a refund or dispute of a tee order changes nothing", async () => {
    addPaidCheckout(state, 5000, { metadata: { source: "a-ok-shop-catalog" } });
    refund(state);
    assert.equal((await deliver("charge.refunded", "evt_refund_2", refundedCharge())).status, 200);
    assert.equal((await deliver("charge.dispute.created", "evt_dispute_2", newDispute())).status, 200);
    assert.deepEqual(state.calls, ["sessions.list", "sessions.list"]);
    assert.deepEqual(fetched, []);
  });
});

// The pages are TSX, which the test loader can't run, so they are read. Checked on a local build
// too (see the pull request).
test("while the switch is off, the buying page answers not found and the gift guide shows no link", () => {
  const buyPage = read("app/gift-card/page.tsx");
  assert.match(buyPage, /export default function GiftCardPage\(\) \{\n  if \(!giftCardsOn\(\)\) notFound\(\);/);
  assert.match(buyPage, /export async function generateMetadata\(\): Promise<Metadata> \{\n  if \(!giftCardsOn\(\)\) return \{\};/);

  const guide = read("app/gift-guide/page.tsx");
  const start = guide.indexOf("{giftCardsOn() && (");
  assert.ok(start > 0);
  // The block ends at the first line holding only ")}".
  const close = /\n[ \t]*\)\}[ \t]*\n/.exec(guide.slice(start));
  assert.ok(close);
  const end = start + close.index + close[0].length;
  const shown = guide.slice(start, end);
  assert.match(shown, /href=\{GIFT_CARD_PATH\}/, "the link is inside the block the switch shows");
  // Outside that block the card's path is only imported: no other link, however written.
  const rest = guide.slice(0, start) + guide.slice(end);
  assert.equal(rest.match(/GIFT_CARD_PATH/g)?.length, 1, "imported once");
  assert.doesNotMatch(rest, /\/gift-card/i);
});

test("the thank-you page shows a paid card's code whatever the switch, and asks Stripe nothing until the address checks out", () => {
  const thanks = read("app/checkout/gift-card/page.tsx");
  const body = thanks.slice(thanks.indexOf("export default async function GiftCardThanksPage"));
  // It doesn't read the switch: off, nobody can open a checkout, and one paid before keeps its code.
  assert.doesNotMatch(thanks, /giftCardsOn/);
  // Not found for any address that isn't a Checkout Session's, before Stripe is asked or a lookup counted.
  assert.match(body, /^export default async function GiftCardThanksPage\([^)]*\) \{\n  const sessionId = \(await searchParams\)\.session_id;\n  if \(!isCheckoutSessionId\(sessionId\)\) notFound\(\);/);
  const idAt = body.indexOf("if (!isCheckoutSessionId(sessionId)) notFound();");
  assert.ok(body.indexOf("giftCardLookupAllowed(") > idAt);
  assert.ok(body.indexOf("issueGiftCode(") > body.indexOf("giftCardLookupAllowed("));
  // Anything issueGiftCode doesn't know as a card the shop sold is not found.
  assert.match(body, /if \(!answer\) notFound\(\);/);
  // A refunded or disputed card says so, and shows no code.
  assert.match(body, /answer\.status === "refunded"/);
  assert.match(body, /answer\.status === "disputed"/);
  assert.match(thanks, /export const dynamic = "force-dynamic";/);
  assert.match(thanks, /robots: \{ index: false, follow: false \}/);
  assert.match(thanks, /referrer: "no-referrer"/);
  assert.match(read("next.config.js"), /'\/checkout\/gift-card'/, "and the address goes no further as a referrer");
  assert.match(thanks, /className=\{`ph-no-capture /, "the code stays out of analytics");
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

test("the Terms page holds the full gift card terms, always shown, where the buying page links", () => {
  const terms = read("app/terms/page.tsx");
  const [path, anchor] = GIFT_CARD_TERMS_PATH.split("#");
  assert.equal(path, "/terms");
  const start = terms.indexOf(`<section id="${anchor}"`);
  assert.ok(start > 0, "the Terms page has a gift card section at the linked address");
  const section = terms.slice(start, terms.indexOf("</section>", start));
  // Shown whether or not cards are on sale: a code already sold keeps working after the switch goes off.
  assert.doesNotMatch(terms, /giftCardsOn/);
  assert.match(section, /Gift card terms/);
  assert.match(section, /sold by One-Off Dev, Inc, doing business as A-OK\./);
  // The amounts the terms name are the ones sold, and the rules match the short list on the buying page.
  assert.match(section, new RegExp(giftCardAmountsText().replace(/\$/g, "\\$")));
  assert.match(GIFT_CARD_TERMS[0], /at least the card's value/);
  assert.match(section, /at least the card&apos;s value/);
  assert.match(GIFT_CARD_TERMS[1], /doesn't expire/);
  assert.match(section, /doesn&apos;t expire, and there are no fees/);
  assert.match(GIFT_CARD_TERMS[2], /Once it has been used, it can't be refunded\./);
  assert.match(section, /Once a gift card has been used, it can&apos;t be refunded\./);
  // Section 6, on refunds in general, makes the same exception.
  assert.match(section, /we send a new code for the gift\s+card&apos;s part/);
  assert.match(terms, /original payment method; a gift card&apos;s part comes back as a new code \(see\s+section 16\)/);
  // The buying page points to them.
  assert.match(read("app/gift-card/page.tsx"), /<Link href=\{GIFT_CARD_TERMS_PATH\}>Terms page<\/Link>/);
});
