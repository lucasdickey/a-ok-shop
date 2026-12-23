import { test } from "node:test";
import assert from "node:assert/strict";
import type Stripe from "stripe";
import { NextRequest } from "next/server";
import { findCatalogVariant, getProductByHandle } from "@/app/lib/catalog";
import { CAP_OFFER_HANDLE, CAP_OFFER_TAG, cartOfferField } from "@/app/lib/cap-offer";
import { toGoesWithCard } from "@/app/lib/goes-with";
import { pickForCountry } from "@/app/lib/goes-with-card";
import { shareCardMadeLine } from "@/app/lib/share";
import { getStripeClient } from "@/app/lib/stripe-client";
import type { CartItemInput } from "@/app/lib/store-checkout";
import { isUsOnly } from "@/app/lib/us-only";
import { monthlyDealVariantId } from "@/app/lib/monthly-deal";
import { POST as dealCheckout } from "@/app/api/monthly-deals/create-checkout-session/route";
import { POST as catalogCheckout } from "@/app/api/catalog/checkout/route";

/*
 * The cap is US-only, and a cap added from the cart's offer is counted on its Stripe record. These
 * check that the cart's "goes with" picks don't offer US-only colours outside the US, that every
 * checkout route keeps the offer's tag, and that the cap's share card says it is embroidered.
 */

function line(handle: string, color: string, size?: string): CartItemInput {
  const product = getProductByHandle(handle);
  assert.ok(product, handle);
  const variant = product.variants.edges
    .map((edge) => edge.node)
    .find(
      (node) =>
        node.availableForSale &&
        node.selectedOptions?.some((option) => option.name.toLowerCase() === "color" && option.value === color) &&
        (!size || node.selectedOptions?.some((option) => option.name.toLowerCase() === "size" && option.value === size))
    );
  assert.ok(variant, `${handle} in ${color}`);
  return { variantId: variant.id, quantity: 1, ...(size ? { size } : {}), color };
}

function card(handle: string, reason: Parameters<typeof toGoesWithCard>[1] = { kind: "theme" }) {
  const product = getProductByHandle(handle);
  assert.ok(product, handle);
  return toGoesWithCard(product, reason, { withVariants: true });
}

/* ------------------------------------------------------------------ goes-with picks */

test("goes-with: the cap is offered to US carts only", () => {
  const cap = card(CAP_OFFER_HANDLE);
  assert.ok(cap.colors.length > 0);
  assert.equal(pickForCountry(cap, "US"), cap);
  assert.equal(pickForCountry(cap, "us"), cap);
  assert.equal(pickForCountry(cap, "CA"), null);
  assert.equal(pickForCountry(cap, null), null, "country not read yet");
});

test("goes-with: outside the US, a product's US-only colours are left out and the rest stay", () => {
  const tee = card("hallucination-club-2026-edition");
  assert.ok(tee.colors.includes("Oat") && tee.colors.length > 1);
  const forCanada = pickForCountry(tee, "CA");
  assert.ok(forCanada);
  assert.ok(!forCanada.colors.includes("Oat"));
  assert.deepEqual(forCanada.colors, tee.colors.filter((color) => color !== "Oat"));
  assert.ok(forCanada.variants && forCanada.variants.length > 0);
  assert.ok(forCanada.variants.every((variant) => !isUsOnly(tee.handle, variant.color)));
  assert.equal(pickForCountry(tee, "US"), tee);
  // Labelled "Also in Oat": nothing left to show a Canadian.
  assert.equal(pickForCountry(card("hallucination-club-2026-edition", { kind: "colour", colour: "Oat" }), "CA"), null);
});

test("goes-with: a product that ships to Canada is offered there as it is", () => {
  const tee = card("a-ok-auto-compact-tee");
  assert.equal(pickForCountry(tee, "CA"), tee);
});

/* ------------------------------------------------------------------ cart_offer on every checkout */

test("cart_offer: the browser sends it only when a line came from the offer", () => {
  assert.equal(cartOfferField([{ offer: undefined }, { offer: CAP_OFFER_TAG }]), CAP_OFFER_TAG);
  assert.equal(cartOfferField([{}, { offer: null }]), undefined);
  assert.equal(cartOfferField([]), undefined);
});

// The routes make their sessions with the shop's own Stripe client: give it a stand-in key, then
// swap its session calls for ones that only record what they are asked.
const savedKey = process.env.STRIPE_SECRET_KEY;
process.env.STRIPE_SECRET_KEY = "sk_test_stand_in_for_tests";
const stripe = getStripeClient();
if (savedKey === undefined) delete process.env.STRIPE_SECRET_KEY;
else process.env.STRIPE_SECRET_KEY = savedKey;
assert.ok(stripe);
const created: Stripe.Checkout.SessionCreateParams[] = [];
Object.assign(stripe.checkout.sessions, {
  create: async (params: Stripe.Checkout.SessionCreateParams) => {
    created.push(params);
    const now = Math.floor(Date.now() / 1000);
    return {
      id: `cs_test_${created.length}`,
      url: `https://checkout.stripe.com/c/pay/cs_test_${created.length}`,
      status: "open",
      created: now,
      expires_at: now + 24 * 60 * 60,
      metadata: params.metadata,
    };
  },
  list: async () => ({ data: [] }),
});

function post(url: string, body: unknown) {
  return new NextRequest(url, {
    method: "POST",
    headers: { "content-type": "application/json", "x-vercel-ip-country": "US" },
    body: JSON.stringify(body),
  });
}

async function session(route: (request: NextRequest) => Promise<Response>, url: string, body: unknown) {
  const before = created.length;
  const response = await route(post(url, body));
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
  assert.equal(created.length, before + 1);
  return created[created.length - 1];
}

const DEAL_URL = "https://a-ok.ai/api/monthly-deals/create-checkout-session";
const CATALOG_URL = "https://a-ok.ai/api/catalog/checkout";
const capLine = () => line(CAP_OFFER_HANDLE, "Black");
const dealLine = (): CartItemInput => ({ variantId: monthlyDealVariantId("M", "Black"), quantity: 1, size: "M", color: "Black" });

test("cart_offer: the monthly-deal checkout tags a cap from the offer", async () => {
  const params = await session(dealCheckout, DEAL_URL, { items: [dealLine(), capLine()], cart_offer: CAP_OFFER_TAG });
  assert.equal(params.metadata?.cart_offer, CAP_OFFER_TAG);
});

test("cart_offer: the monthly-deal checkout tags nothing without the cap, or without the offer", async () => {
  const noCap = await session(dealCheckout, DEAL_URL, { items: [dealLine()], cart_offer: CAP_OFFER_TAG });
  assert.equal(noCap.metadata?.cart_offer, undefined);
  const ownPage = await session(dealCheckout, DEAL_URL, { items: [dealLine(), capLine()] });
  assert.equal(ownPage.metadata?.cart_offer, undefined);
});

test("cart_offer: an agent's begin_checkout body keeps the tag", async () => {
  const items = [line("a-ok-auto-compact-tee", "Black", "M"), capLine()];
  const params = await session(catalogCheckout, CATALOG_URL, {
    items,
    channel: "agent_browser",
    analytics_id: "agent-cap-offer-test",
    cart_offer: cartOfferField([{}, { offer: CAP_OFFER_TAG }]),
  });
  assert.equal(params.metadata?.cart_offer, CAP_OFFER_TAG);
});

/* ------------------------------------------------------------------ share card */

test("share card: the cap says embroidered, printed products say printed", () => {
  const capPlacement = findCatalogVariant(capLine().variantId)?.product.printful?.placement;
  assert.equal(capPlacement, "embroidery_front");
  assert.equal(shareCardMadeLine(capPlacement), "Embroidered when you order");
  const teePlacement = findCatalogVariant(line("a-ok-auto-compact-tee", "Black", "M").variantId)?.product.printful?.placement;
  assert.equal(shareCardMadeLine(teePlacement), "Printed when you order");
  assert.equal(shareCardMadeLine(undefined), "Printed when you order");
});
