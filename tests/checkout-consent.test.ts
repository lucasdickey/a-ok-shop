import { mock, test } from "node:test";
import assert from "node:assert/strict";
import Stripe from "stripe";
import { getProductByHandle } from "@/app/lib/catalog";
import { createStoreCheckoutSession, type CartItemInput } from "@/app/lib/store-checkout";

/*
 * Stripe's "keep me updated" box (from the email sign-up) together with the checkout
 * labels and session reuse (from the shipping notice change): both must hold at once.
 */

const tee = getProductByHandle("a-ok-world-model-tee");
assert.ok(tee, "the World Model Tee is in the catalog");
const variant = tee.variants.edges.map((edge) => edge.node).find((node) => node.availableForSale);
assert.ok(variant, "the World Model Tee has a variant for sale");
const color = variant.selectedOptions?.find((option) => option.name.toLowerCase() === "color")?.value;
const oneTee = (): CartItemInput[] => [{ variantId: variant.id, quantity: 1, size: "M", color }];

/**
 * Stripe's refusal on the live account (14 Dec 2026), word for word: the account hasn't accepted
 * Stripe's terms for the box. It names no `param`, only the field in its message.
 */
const TERMS_REFUSAL =
  "To set `consent_collection.promotions`, please visit https://dashboard.stripe.com/settings/checkout to agree to the Terms of Service.";

/**
 * Stands in for Stripe. `refuseConsent` rejects the box as Stripe does on accounts that can't show
 * it: true with the field named in `param`, "terms" with the live account's refusal, which names
 * none. `failWith` rejects every session with that error instead.
 */
function fakeStripe(refuseConsent: boolean | "terms" = false, failWith?: Error) {
  const created: Stripe.Checkout.SessionCreateParams[] = [];
  const settings = { refuseConsent, boxesAsked: 0 };
  const sessions: Stripe.Checkout.Session[] = [];
  const stripe = {
    checkout: {
      sessions: {
        create: async (params: Stripe.Checkout.SessionCreateParams) => {
          if (failWith) throw failWith;
          if (params.consent_collection) settings.boxesAsked += 1;
          if (settings.refuseConsent === "terms" && params.consent_collection) {
            throw new Stripe.errors.StripeInvalidRequestError({
              type: "invalid_request_error",
              message: TERMS_REFUSAL,
              statusCode: 400,
            });
          }
          if (settings.refuseConsent && params.consent_collection) {
            throw Object.assign(new Error("consent_collection is not available"), {
              param: "consent_collection[promotions]",
            });
          }
          created.push(params);
          const now = Math.floor(Date.now() / 1000);
          const session = {
            id: `cs_test_${created.length}`,
            url: `https://checkout.stripe.com/c/pay/cs_test_${created.length}`,
            status: "open",
            created: now,
            expires_at: now + 24 * 60 * 60,
            metadata: params.metadata,
          } as unknown as Stripe.Checkout.Session;
          sessions.push(session);
          return session;
        },
        list: async () => ({ data: sessions.filter((session) => session.status === "open") }),
      },
    },
  } as unknown as Stripe;
  return { stripe, created, settings };
}

const labels = {
  channel: "site" as const,
  visitor_country: "US",
  ships_to_visitor_country: "yes" as const,
  posthog_distinct_id: "0193b7a2-1c2d-7e3f-8a9b-0c1d2e3f4a5b",
};
const options = { baseUrl: "https://a-ok.ai", labels, reuseKey: labels.posthog_distinct_id };

test("the shop's checkout carries the opt-in box, its labels and the reuse fingerprint together", async () => {
  const fake = fakeStripe();
  const first = await createStoreCheckoutSession(fake.stripe, oneTee(), { ...options, collectPromotionsConsent: true });
  const second = await createStoreCheckoutSession(fake.stripe, oneTee(), { ...options, collectPromotionsConsent: true });
  assert.ok(!("error" in first) && !("error" in second));

  const params = fake.created[0];
  assert.deepEqual(params.consent_collection, { promotions: "auto" });
  assert.equal(params.metadata?.channel, "site");
  assert.equal(params.metadata?.visitor_country, "US");
  assert.equal(params.metadata?.posthog_distinct_id, labels.posthog_distinct_id);
  assert.ok(params.metadata?.cart_fingerprint);

  // The same visitor and cart get the same open session back.
  assert.equal(second.reused, true);
  assert.equal(second.session.id, first.session.id);
  assert.equal(fake.created.length, 1);
});

test("a session without the box is never handed out for one with it, or the other way", async () => {
  const fake = fakeStripe();
  const without = await createStoreCheckoutSession(fake.stripe, oneTee(), options);
  const withBox = await createStoreCheckoutSession(fake.stripe, oneTee(), { ...options, collectPromotionsConsent: true });
  assert.ok(!("error" in without) && !("error" in withBox));
  assert.equal(withBox.reused, false);
  assert.notEqual(withBox.session.id, without.session.id);
  assert.equal(fake.created[0].consent_collection, undefined);
  assert.deepEqual(fake.created[1].consent_collection, { promotions: "auto" });
});

test("if Stripe refuses the box, checkout opens without it and keeps its labels", async () => {
  const fake = fakeStripe(true);
  const errors = console.error;
  console.error = () => {};
  try {
    const result = await createStoreCheckoutSession(fake.stripe, oneTee(), { ...options, collectPromotionsConsent: true });
    assert.ok(!("error" in result));
    assert.equal(result.reused, false);
  } finally {
    console.error = errors;
  }
  assert.equal(fake.created.length, 1);
  assert.equal(fake.created[0].consent_collection, undefined);
  assert.equal(fake.created[0].metadata?.channel, "site");
  assert.ok(fake.created[0].metadata?.cart_fingerprint);
});

test("if Stripe refuses the box because the account hasn't accepted its terms, checkout still opens", async () => {
  // The live refusal names no param: checking `param` alone let it through, and every checkout failed.
  const fake = fakeStripe("terms");
  const errors = console.error;
  console.error = () => {};
  try {
    const result = await createStoreCheckoutSession(fake.stripe, oneTee(), { ...options, collectPromotionsConsent: true });
    assert.ok(!("error" in result));
    assert.equal(result.reused, false);
    assert.match(result.session.url ?? "", /^https:\/\/checkout\.stripe\.com\//);
  } finally {
    console.error = errors;
  }
  assert.equal(fake.created.length, 1);
  assert.equal(fake.created[0].consent_collection, undefined);
  assert.equal(fake.created[0].metadata?.channel, "site");
  assert.ok(fake.created[0].metadata?.cart_fingerprint);
});

test("after a refusal, checkouts open without asking again for an hour; once Stripe allows the box, it comes back", async () => {
  const fake = fakeStripe("terms");
  const errors = console.error;
  console.error = () => {};
  mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-27T15:00:00Z") });
  const buy = (visitor: string) =>
    createStoreCheckoutSession(fake.stripe, oneTee(), { ...options, reuseKey: visitor, collectPromotionsConsent: true });
  try {
    const first = await buy("visitor-1");
    assert.equal(fake.settings.boxesAsked, 1);

    // The same visitor still gets the open checkout back, and others get theirs with one call.
    const again = await buy("visitor-1");
    assert.ok(!("error" in first) && !("error" in again));
    assert.equal(again.reused, true);
    assert.equal(again.session.id, first.session.id);
    await buy("visitor-2");
    mock.timers.tick(59 * 60 * 1000);
    await buy("visitor-3");
    assert.equal(fake.settings.boxesAsked, 1);

    // Still refused when asked an hour later: the wait starts over.
    mock.timers.tick(60 * 1000);
    await buy("visitor-4");
    await buy("visitor-5");
    assert.equal(fake.settings.boxesAsked, 2);
    assert.ok(fake.created.every((params) => params.consent_collection === undefined));

    // The terms are accepted: within the hour the box is there, on every checkout from then on.
    fake.settings.refuseConsent = false;
    mock.timers.tick(60 * 60 * 1000);
    await buy("visitor-6");
    await buy("visitor-7");
    assert.deepEqual(fake.created.slice(-2).map((params) => params.consent_collection), [{ promotions: "auto" }, { promotions: "auto" }]);
  } finally {
    mock.timers.reset();
    console.error = errors;
  }
});

test("any other refusal from Stripe still stops checkout, box or not", async () => {
  const other = new Stripe.errors.StripeInvalidRequestError({
    type: "invalid_request_error",
    message: "Invalid currency: xyz",
    statusCode: 400,
  });
  const fake = fakeStripe(false, other);
  await assert.rejects(
    createStoreCheckoutSession(fake.stripe, oneTee(), { ...options, collectPromotionsConsent: true }),
    other
  );
  assert.equal(fake.created.length, 0);
});

test("without the setting, as for agent checkout, no box is asked for", async () => {
  const fake = fakeStripe();
  const result = await createStoreCheckoutSession(fake.stripe, oneTee(), {
    baseUrl: "https://a-ok.ai",
    labels: { ...labels, channel: "agent_api" },
  });
  assert.ok(!("error" in result));
  assert.equal(fake.created[0].consent_collection, undefined);
  assert.equal(fake.created[0].metadata?.channel, "agent_api");
});

type Answer = { status: number; error: Record<string, unknown> } | "network fault" | "opens";

/**
 * Stripe's own package with a stand-in for the network, so its real sorting of errors is what is
 * tested. `answer` decides each request to open a checkout; `asked` records whether each wanted the
 * box, and its idempotency key.
 */
function stripeAnswering(answer: (withBox: boolean) => Answer) {
  const asked: { box: boolean; key: string | null }[] = [];
  let opened = 0;
  const network = async (_url: unknown, init?: RequestInit) => {
    if (init?.method !== "POST") return Response.json({ object: "list", data: [], has_more: false });
    const box = new URLSearchParams(String(init.body)).has("consent_collection[promotions]");
    asked.push({ box, key: new Headers(init.headers).get("idempotency-key") });
    const reply = answer(box);
    if (reply === "network fault") throw new TypeError("fetch failed");
    if (reply !== "opens") return Response.json({ error: reply.error }, { status: reply.status });
    opened += 1;
    return Response.json({ id: `cs_test_${opened}`, object: "checkout.session", status: "open", url: `https://checkout.stripe.com/c/pay/cs_test_${opened}` });
  };
  const stripe = new Stripe("sk_test_stand_in", {
    httpClient: Stripe.createFetchHttpClient(network as typeof fetch),
    maxNetworkRetries: 0,
    telemetry: false,
  });
  return { stripe, asked, opened: () => opened };
}

const refusal = (message: string, more: Record<string, unknown> = {}): Answer => ({
  status: 400,
  error: { type: "invalid_request_error", message, ...more },
});

/** Opens a checkout that asks for the box, and returns what was logged and thrown along the way. */
async function buyWithBox(stripe: Stripe, visitor: string, idempotencyKey?: string) {
  const logged: string[] = [];
  const errors = console.error;
  console.error = (...parts: unknown[]) => void logged.push(parts.join(" "));
  try {
    const result = await createStoreCheckoutSession(stripe, oneTee(), {
      ...options,
      reuseKey: visitor,
      collectPromotionsConsent: true,
      idempotencyKey,
    });
    assert.ok(!("error" in result));
    return { url: result.session.url, thrown: undefined, log: logged.join("\n") };
  } catch (thrown) {
    return { url: null, thrown: thrown as Stripe.errors.StripeError, log: logged.join("\n") };
  } finally {
    console.error = errors;
  }
}

for (const [wording, answer] of [
  ["words that don't name the field", refusal("To collect promotions consent, please visit https://dashboard.stripe.com/settings/checkout.")],
  ["no words at all", refusal("")],
  ["another field named", refusal("Accept the terms first.", { param: "promotions", code: "terms_not_accepted" })],
] as const) {
  test(`if Stripe refuses the box with ${wording}, one checkout opens without it and the refusal is logged`, async () => {
    const fake = stripeAnswering((withBox) => (withBox ? answer : "opens"));
    const first = await buyWithBox(fake.stripe, "visitor-1", "cart-1");
    assert.match(first.url ?? "", /^https:\/\/checkout\.stripe\.com\//);
    assert.equal(fake.opened(), 1);
    // Each try has its own idempotency key, or Stripe would refuse the second as a changed request.
    assert.deepEqual(fake.asked, [{ box: true, key: "cart-1:consent" }, { box: false, key: "cart-1" }]);
    assert.match(first.log, /marketing consent box/);
    if (answer !== "opens" && answer !== "network fault") assert.ok(first.log.includes(String(answer.error.message)));

    // The next visitor's checkout opens without asking again.
    await buyWithBox(fake.stripe, "visitor-2");
    assert.deepEqual(fake.asked.slice(2).map(({ box }) => box), [false]);
  });
}

test("a refusal that has nothing to do with the box stops checkout, and isn't taken for a refusal of the box", async () => {
  let broken = true;
  const fake = stripeAnswering(() => (broken ? refusal("Invalid currency: xyz", { param: "line_items[0][price_data][currency]" }) : "opens"));
  const { thrown } = await buyWithBox(fake.stripe, "visitor-1");
  assert.ok(thrown instanceof Stripe.errors.StripeInvalidRequestError);
  assert.equal(thrown.message, "Invalid currency: xyz");
  assert.equal(fake.opened(), 0);

  // Once that is mended, the box is asked for as before.
  broken = false;
  await buyWithBox(fake.stripe, "visitor-2");
  assert.equal(fake.asked.at(-1)?.box, true);
  assert.equal(fake.opened(), 1);
});

test("a refused box isn't remembered when the try without it fails too; both reasons are kept", async () => {
  let down = true;
  const fake = stripeAnswering((withBox) => (withBox ? refusal(TERMS_REFUSAL) : down ? "network fault" : "opens"));
  const { thrown, log } = await buyWithBox(fake.stripe, "visitor-1");
  assert.ok(thrown instanceof Stripe.errors.StripeConnectionError);
  assert.ok(log.includes(TERMS_REFUSAL));

  down = false;
  await buyWithBox(fake.stripe, "visitor-2");
  assert.deepEqual(fake.asked.map(({ box }) => box), [true, false, true, false]);
  assert.equal(fake.opened(), 1);
});

// In each of these Stripe hasn't said no to the request itself. After a network fault or a clash with
// an earlier copy of the request, a checkout may even be open already: a second try could open another.
for (const [name, answer, kind] of [
  ["a network fault", "network fault", Stripe.errors.StripeConnectionError],
  ["a wrong key", { status: 401, error: { type: "invalid_request_error", message: "Invalid API Key provided" } }, Stripe.errors.StripeAuthenticationError],
  ["a key without the right", { status: 403, error: { type: "invalid_request_error", message: "The provided key does not have the required permissions" } }, Stripe.errors.StripePermissionError],
  ["a clash with the same request still under way", { status: 409, error: { type: "invalid_request_error", code: "idempotency_key_in_use", message: "There is currently another in-progress request" } }, Stripe.errors.StripeInvalidRequestError],
  ["a reused idempotency key", { status: 400, error: { type: "idempotency_error", message: "Keys for idempotent requests can only be used with the same parameters" } }, Stripe.errors.StripeIdempotencyError],
  ["a rate limit", { status: 429, error: { type: "invalid_request_error", code: "rate_limit", message: "Too many requests" } }, Stripe.errors.StripeRateLimitError],
  ["a fault at Stripe", { status: 500, error: { type: "api_error", message: "Something went wrong" } }, Stripe.errors.StripeAPIError],
] as const) {
  test(`${name} isn't a refusal of the box: no second try, and nothing is remembered`, async () => {
    let failing = true;
    const fake = stripeAnswering(() => (failing ? answer : "opens"));
    const { thrown } = await buyWithBox(fake.stripe, "visitor-1");
    assert.ok(thrown instanceof kind, `got ${thrown?.type}`);
    assert.equal(fake.asked.length, 1);

    failing = false;
    await buyWithBox(fake.stripe, "visitor-2");
    assert.equal(fake.asked.at(-1)?.box, true);
  });
}
