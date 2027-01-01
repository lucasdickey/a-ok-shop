import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type Stripe from "stripe";
import { NextRequest } from "next/server";
import { getProductByHandle } from "@/app/lib/catalog";
import { CAP_OFFER_HANDLE } from "@/app/lib/cap-offer";
import { checkoutProblem } from "@/app/lib/checkout-message";
import { expressFor } from "@/app/lib/delivery-time";
import { cartTotal, toCents } from "@/app/lib/free-shipping";
import { MONTHLY_DEAL, MONTHLY_DEAL_HANDLE, cartLineHandle, monthlyDealVariantId } from "@/app/lib/monthly-deal";
import { setSaving } from "@/app/lib/sets";
import { setKindsByHandle } from "@/app/lib/sets-server";
import { DEAL_ELSEWHERE_NOTE } from "@/app/lib/store-checkout";
import { getStripeClient } from "@/app/lib/stripe-client";
import { POST as dealCheckout } from "@/app/api/monthly-deals/create-checkout-session/route";
import { POST as storeCheckout } from "@/app/api/catalog/checkout/route";
import { POST as agentCheckout } from "@/app/api/acp/checkout/route";

/*
 * A cart holding the $50 hoodie deal checks out from every page. The cart picks the checkout by what it holds
 * (app/components/cart/CartDrawer.tsx): the deal's own, which also sells everything else in the cart. These
 * tests hold that checkout to what the cart shows: the same total, US addresses only and no express.
 */

type Line = { handle?: string; variantId: string; size?: string; color?: string; price: number; quantity: number };

/** A catalog product's cart line, as the browser keeps it, in size M (the cap has no sizes). */
function line(handle: string, quantity = 1, color?: string): Line {
  const product = getProductByHandle(handle);
  assert.ok(product, `${handle} is in the catalog`);
  const nodes = product.variants.edges.map((edge) => edge.node).filter((node) => node.availableForSale);
  const optionOf = (node: (typeof nodes)[number], name: string) =>
    node.selectedOptions?.find((entry) => entry.name.toLowerCase() === name)?.value;
  const inColor = nodes.filter((node) => !color || optionOf(node, "color") === color);
  const variant = inColor.find((node) => optionOf(node, "size") === "M") ?? inColor[0];
  assert.ok(variant, `${handle} is on sale`);
  return {
    handle,
    variantId: variant.id,
    ...(handle === CAP_OFFER_HANDLE ? {} : { size: "M" }),
    color: optionOf(variant, "color"),
    price: parseFloat(variant.price.amount),
    quantity,
  };
}

/** The deal's cart line, as its page adds it (app/monthly-deals/page.tsx). */
function deal(quantity = 1, color = "Navy", size = "M"): Line {
  return { handle: MONTHLY_DEAL_HANDLE, variantId: monthlyDealVariantId(size, color), size, color, price: MONTHLY_DEAL.price, quantity };
}

const TEE = "a-ok-sovereign-tee";
const HOODIE = "a-ok-escape-key-hoodie";
const savedWithoutHandle: Line = { ...deal(), handle: undefined };

const DEAL_CARTS: Array<[string, Line[]]> = [
  ["the deal alone", [deal()]],
  ["two deals in two colors", [deal(1, "Black", "S"), deal(1, "Heather Grey", "2XL")]],
  ["three of one deal", [deal(3)]],
  ["a deal line saved without a handle", [savedWithoutHandle]],
  ["the deal and a tee", [deal(), line(TEE)]],
  ["a tee added before the deal", [line(TEE), deal()]],
  ["the deal and a full-price hoodie", [deal(), line(HOODIE)]],
  ["the deal and the cap", [deal(), line(CAP_OFFER_HANDLE)]],
  ["the deal between two tees of a set", [line(TEE), deal(), line("hallucination-club-2026-edition", 1, "Navy")]],
  ["the deal, three tees and the cap", [deal(2), line(TEE, 3), line(CAP_OFFER_HANDLE)]],
];

// The routes open sessions with the shop's own Stripe client: given a stand-in key, its session calls only record.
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
    const id = `cs_test_${created.length}`;
    return { id, url: `https://checkout.stripe.com/c/pay/${id}`, status: "open", metadata: params.metadata };
  },
  list: async () => ({ data: [] }),
});

type Route = (request: NextRequest) => Promise<Response>;

function send(route: Route, body: Record<string, unknown>): Promise<Response> {
  return route(
    new NextRequest("https://a-ok.ai/api/checkout", {
      method: "POST",
      headers: { "content-type": "application/json", "x-vercel-ip-country": "US" },
      body: JSON.stringify(body),
    })
  );
}

/** What the route asks Stripe for. */
async function session(route: Route, items: Line[], extra: Record<string, unknown> = {}) {
  const before = created.length;
  const response = await send(route, { items, channel: "site", ...extra });
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal(created.length, before + 1);
  return created[created.length - 1];
}

/** What Stripe charges before any promotion code: the lines plus the one shipping rate. */
function charged(params: Stripe.Checkout.SessionCreateParams) {
  const subtotalCents = (params.line_items ?? []).reduce(
    (sum, item) => sum + (item.price_data?.unit_amount ?? 0) * (item.quantity ?? 0),
    0
  );
  assert.equal(params.shipping_options?.length, 1);
  const shippingCents = params.shipping_options?.[0].shipping_rate_data?.fixed_amount?.amount ?? NaN;
  return { subtotalCents, shippingCents, totalCents: subtotalCents + shippingCents };
}

/** The total the cart shows, worked out as CartProvider and the drawer do. */
const setKinds = setKindsByHandle();
function shown(lines: Line[]) {
  const listCents = lines.reduce((sum, item) => sum + Math.round(item.price * 100) * item.quantity, 0);
  const saving = setSaving(
    lines.map((item) => ({
      kind: item.handle ? setKinds[item.handle] : undefined,
      unitCents: Math.round(item.price * 100),
      quantity: item.quantity,
    }))
  );
  return cartTotal(toCents((listCents - saving.cents) / 100));
}

for (const [name, lines] of DEAL_CARTS) {
  test(`the cart's total is what Stripe charges, to the US only, without express: ${name}`, async () => {
    // Sent as a cart with Express ticked would: the deal's checkout must not take it.
    const params = await session(dealCheckout, lines, { express: true, ship_to: "GB" });
    assert.deepEqual(charged(params), shown(lines));
    assert.deepEqual(params.shipping_address_collection?.allowed_countries, ["US"]);
    assert.equal(params.shipping_options?.[0].shipping_rate_data?.display_name, "Free shipping");
    assert.equal(params.phone_number_collection, undefined);
    assert.equal(params.allow_promotion_codes, true, "a game code can be typed on Stripe's page");
    // The cart offers no express with the deal in it, whatever else it holds.
    assert.equal(expressFor(lines.map((item) => cartLineHandle(item))), false);
    // Every item is on the order, with the size and color Printful needs.
    const ordered = (params.line_items ?? []).reduce((sum, item) => sum + (item.quantity ?? 0), 0);
    assert.equal(ordered, lines.reduce((sum, item) => sum + item.quantity, 0));
    for (const item of lines) {
      assert.ok(
        params.line_items?.some(({ price_data }) => {
          const notes = price_data?.product_data?.metadata as Record<string, string> | undefined;
          return notes?.variantId === item.variantId && notes.color === item.color && notes.size === (item.size ?? "");
        }),
        `${item.variantId} is on the order`
      );
    }
  });
}

test("a few totals, in dollars", () => {
  assert.equal(shown([deal()]).totalCents, 5000);
  assert.equal(shown([deal(), line(TEE)]).totalCents, 8000);
  // Two tees make a set, 10% off each; the deal is never part of one.
  assert.equal(shown([deal(), line(TEE, 2)]).totalCents, 10400);
});

test("everything but the deal costs the same at the deal's checkout and the store's", async () => {
  for (const [name, lines] of DEAL_CARTS) {
    const others = lines.filter((item) => cartLineHandle(item) !== MONTHLY_DEAL_HANDLE);
    if (others.length === 0) continue;
    const prices = (params: Stripe.Checkout.SessionCreateParams) =>
      (params.line_items ?? [])
        .filter((item) => !String(item.price_data?.product_data?.metadata?.variantId).startsWith(MONTHLY_DEAL.id))
        .map((item) => [item.price_data?.product_data?.name, item.price_data?.unit_amount, item.quantity]);
    assert.deepEqual(prices(await session(dealCheckout, lines)), prices(await session(storeCheckout, others)), name);
  }
});

test("Stripe's Back arrow returns to the page Checkout was pressed on, else to the deal's page", async () => {
  const back = async (return_path?: unknown) => (await session(dealCheckout, [deal()], { return_path })).cancel_url;
  assert.match((await back("/products/hallucination-club-2026-edition")) ?? "", /\/products\/hallucination-club-2026-edition\?cart=open$/);
  assert.match((await back("/")) ?? "", /\/\?cart=open$/);
  assert.match((await back("/monthly-deals")) ?? "", /\/monthly-deals\?cart=open$/);
  for (const path of [undefined, "//evil.example", "https://evil.example", "/monthly-deals/success", 7]) {
    assert.match((await back(path)) ?? "", /\/monthly-deals$/, String(path));
  }
  // The order's own thank-you page, which empties the cart, is the same from every page.
  const params = await session(dealCheckout, [deal()], { return_path: "/" });
  assert.match(params.success_url ?? "", /\/monthly-deals\/success\?session_id=/);
});

test("the store's and the agents' checkouts still refuse the deal, and say where it is sold", async () => {
  // Only the fields the agent API takes: it refuses any other before it reads the cart.
  const items = [line(TEE), deal()].map(({ variantId, quantity, size, color }) => ({ variantId, quantity, size, color }));
  const before = created.length;
  for (const [route, body] of [
    [storeCheckout, { items, channel: "site" }],
    [storeCheckout, { items, channel: "agent_browser", delivery_country: "US" }],
    [storeCheckout, { items, channel: "agent_browser", dry_run: true }],
    [agentCheckout, { cart: { items }, dry_run: true }],
  ] as Array<[Route, Record<string, unknown>]>) {
    const response = await send(route, body);
    assert.equal(response.status, 400);
    assert.ok(JSON.stringify(await response.json()).includes(DEAL_ELSEWHERE_NOTE));
  }
  assert.equal(created.length, before, "nothing is opened in Stripe");
  // A shopper in a tab from before this change reads it as it is, not told to change the cart.
  assert.equal(checkoutProblem(new Error(DEAL_ELSEWHERE_NOTE)), DEAL_ELSEWHERE_NOTE);
});

test("the cart picks its checkout by what it holds, never by the page", () => {
  const cart = readFileSync("app/components/cart/CartDrawer.tsx", "utf8");
  assert.match(cart, /const isMonthlyDeals = cart\.some\(\(item\) => cartLineHandle\(item\) === MONTHLY_DEAL_HANDLE\);/);
  assert.match(cart, /isMonthlyDeals\s*\? "\/api\/monthly-deals\/create-checkout-session"\s*: "\/api\/catalog\/checkout"/);
  assert.doesNotMatch(cart, /usePathname/);
  // The browser agents' begin_checkout asks the store's checkout, which answers for the cart, on every page too.
  assert.doesNotMatch(readFileSync("app/components/WebMcpTools.tsx", "utf8"), /usePathname/);
});
