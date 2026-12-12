import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import Stripe from "stripe";
import { getProductByHandle } from "@/app/lib/catalog";
import {
  CHECKOUT_BRANDING,
  CHECKOUT_ICON_PATH,
  createBrandedCheckoutSession,
  isBrandingRefusal,
  resetBrandingRefusalLog,
} from "@/app/lib/checkout-branding";
import { SITE_URL } from "@/app/lib/site";
import { SITE_DISPLAY_NAME } from "@/app/lib/site-jsonld";
import { createStoreCheckoutSession, type CartItemInput } from "@/app/lib/store-checkout";

type Call = { params: Stripe.Checkout.SessionCreateParams; idempotencyKey?: string };

/** A Stripe stand-in whose create answers each call in turn: an error to throw, or a session. */
function fakeStripe(answers: Array<Error | "ok"> = []) {
  const calls: Call[] = [];
  const stripe = {
    checkout: {
      sessions: {
        create: async (params: Stripe.Checkout.SessionCreateParams, options?: { idempotencyKey?: string }) => {
          calls.push({ params, idempotencyKey: options?.idempotencyKey });
          const answer = answers[calls.length - 1] ?? "ok";
          if (answer instanceof Error) throw answer;
          return { id: `cs_test_${calls.length}`, url: "https://checkout.stripe.com/c/pay/x", status: "open" } as Stripe.Checkout.Session;
        },
        list: async () => ({ data: [] }),
      },
    },
  } as unknown as Stripe;
  return { stripe, calls };
}

/** How Stripe's package raises a refused parameter. */
function refusal(param: string, message = `Invalid ${param}`): Error {
  return new Stripe.errors.StripeInvalidRequestError({ type: "invalid_request_error", message, param });
}

function teeLine(): CartItemInput {
  const product = getProductByHandle("a-ok-key-rotation-tee");
  assert.ok(product);
  const variant = product.variants.edges.find(({ node }) => node.availableForSale)!.node;
  const color = variant.selectedOptions?.find((o) => o.name.toLowerCase() === "color")?.value;
  return { variantId: variant.id, quantity: 1, size: "M", color };
}

function withoutBranding(params: Stripe.Checkout.SessionCreateParams) {
  const copy = { ...params };
  delete copy.branding_settings;
  return copy;
}

afterEach(() => resetBrandingRefusalLog());

describe("the shop's branding on Stripe's payment page", () => {
  it("names the shop as the site does, with its badge and colours", () => {
    assert.equal(CHECKOUT_BRANDING.display_name, SITE_DISPLAY_NAME);
    assert.deepEqual(CHECKOUT_BRANDING.icon, { type: "url", url: `${SITE_URL}${CHECKOUT_ICON_PATH}` });
    assert.match(CHECKOUT_BRANDING.icon?.url ?? "", /^https:\/\//, "Stripe fetches the picture over https");
    // Stripe takes a logo or an icon, not both; the icon keeps the name beside it.
    assert.equal(CHECKOUT_BRANDING.logo, undefined);
    for (const color of [CHECKOUT_BRANDING.background_color, CHECKOUT_BRANDING.button_color]) {
      assert.match(String(color), /^#[0-9A-F]{6}$/i);
    }
    const tailwind = readFileSync("tailwind.config.js", "utf8");
    assert.match(tailwind, new RegExp(`'${CHECKOUT_BRANDING.button_color}'`), "button is the site's red");
    assert.match(tailwind, new RegExp(`'${CHECKOUT_BRANDING.background_color}'`), "page is the site's paper");
  });

  it("uses a badge picture that meets Stripe's image rules", () => {
    const file = `public${CHECKOUT_ICON_PATH}`;
    const bytes = readFileSync(file);
    assert.equal(bytes.subarray(1, 4).toString("ascii"), "PNG");
    const width = bytes.readUInt32BE(16);
    const height = bytes.readUInt32BE(20);
    assert.equal(width, height, "square");
    assert.ok(width >= 128, "at least 128px");
    assert.ok(statSync(file).size <= 512 * 1024, "at most 512 KB");
  });

  it("goes with every checkout the shop opens, and changes nothing else", async () => {
    const { stripe, calls } = fakeStripe();
    const result = await createStoreCheckoutSession(stripe, [teeLine()], { baseUrl: "https://a-ok.ai", idempotencyKey: "cart-1" });
    assert.ok(!("error" in result));
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].params.branding_settings, CHECKOUT_BRANDING);
    assert.equal(calls[0].idempotencyKey, "cart-1");
    assert.equal(calls[0].params.mode, "payment");
    assert.equal(calls[0].params.allow_promotion_codes, true);
  });

  it("opens the checkout without it when Stripe refuses it, logging once", async () => {
    const logs: string[] = [];
    const { stripe, calls } = fakeStripe([refusal("branding_settings[icon][url]"), "ok", refusal("branding_settings[button_color]"), "ok"]);
    const params: Stripe.Checkout.SessionCreateParams = { mode: "payment", line_items: [{ price: "price_x", quantity: 1 }] };

    const first = await createBrandedCheckoutSession(stripe, params, "cart-1", (m) => logs.push(m));
    assert.equal(first.id, "cs_test_2");
    assert.deepEqual(calls[0].params.branding_settings, CHECKOUT_BRANDING);
    assert.equal(calls[1].params.branding_settings, undefined);
    assert.deepEqual(calls[1].params, withoutBranding(calls[0].params), "the second try is the same checkout");
    assert.equal(calls[0].idempotencyKey, "cart-1");
    assert.equal(calls[1].idempotencyKey, "cart-1-plain");

    const second = await createBrandedCheckoutSession(stripe, params, undefined, (m) => logs.push(m));
    assert.equal(second.id, "cs_test_4");
    assert.equal(calls[3].idempotencyKey, undefined);
    assert.equal(logs.length, 1, "logged once");
    assert.match(logs[0], /branding/);
  });

  it("falls back the same way through the shop's own checkout", async () => {
    const { stripe, calls } = fakeStripe([refusal("branding_settings", "Received unknown parameter: branding_settings")]);
    const result = await createStoreCheckoutSession(stripe, [teeLine()], { baseUrl: "https://a-ok.ai" });
    assert.ok(!("error" in result));
    assert.equal(result.session.id, "cs_test_2");
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1].params, withoutBranding(calls[0].params));
  });

  it("passes on any other error unchanged, without a second try", async () => {
    const other = refusal("line_items[0][price]");
    const { stripe, calls } = fakeStripe([other]);
    await assert.rejects(
      createBrandedCheckoutSession(stripe, { mode: "payment" }, "cart-1", () => {}),
      (error) => error === other
    );
    assert.equal(calls.length, 1);

    const down = new Error("socket hang up");
    const second = fakeStripe([down]);
    await assert.rejects(createBrandedCheckoutSession(second.stripe, { mode: "payment" }), (error) => error === down);
    assert.equal(second.calls.length, 1);
  });

  it("tells a branding refusal from other errors", () => {
    assert.equal(isBrandingRefusal(refusal("branding_settings[logo]")), true);
    assert.equal(isBrandingRefusal(refusal("x", "branding_settings is not supported")), true);
    assert.equal(isBrandingRefusal(refusal("customer_email")), false);
    assert.equal(isBrandingRefusal(new Error("branding_settings")), false, "only Stripe's refusals");
    assert.equal(isBrandingRefusal(undefined), false);
  });
});
