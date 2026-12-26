import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type Stripe from "stripe";
import { getProductByHandle } from "@/app/lib/catalog";
import { MONTHLY_DEAL, MONTHLY_DEAL_HANDLE, monthlyDealVariantId } from "@/app/lib/monthly-deal";
import { priceMonthlyDealLines } from "@/app/lib/monthly-deal-checkout";
import { createStoreCheckoutSession, quoteStoreCheckout, type CartItemInput } from "@/app/lib/store-checkout";
import { US_ONLY } from "@/app/lib/us-only";

/*
 * Why an order ships to the US only, as the buyer reads it. A color that is slow to Canada gives that
 * reason, because it is true. The hoodie deal would reach Canada in time and is simply a US offer
 * (app/lib/us-only.ts), so it says where it ships and gives no reason.
 */

const REASON = /can't yet promise|two weeks/;
const DEAL_ALONE = "A-OK Day 2 Monkey Hoodie in Navy ships to US addresses only, and so does this order.";
const SLOW_ALONE =
  "We can't yet promise delivery to Canada within two weeks for A-OK All Angles Tee in Natural, so this order ships to US addresses only.";

const deal = (color: string, size = "M"): CartItemInput => ({
  variantId: monthlyDealVariantId(size, color),
  quantity: 1,
  size,
  color,
});

function tee(handle: string, color: string, size = "M"): CartItemInput {
  const node = getProductByHandle(handle)
    ?.variants.edges.map((edge) => edge.node)
    .find((variant) => variant.availableForSale && variant.selectedOptions?.some((option) => option.value === color));
  assert.ok(node, `${handle} sells ${color}`);
  return { variantId: node.id, quantity: 1, size, color };
}

/** What Stripe's address step says for this cart, as the deal page's checkout makes it. */
async function addressNote(items: CartItemInput[]): Promise<string> {
  const priced = priceMonthlyDealLines(items);
  assert.ok(!("error" in priced));
  const created: Stripe.Checkout.SessionCreateParams[] = [];
  const stripe = {
    checkout: {
      sessions: {
        create: async (params: Stripe.Checkout.SessionCreateParams) => {
          created.push(params);
          return { id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1", status: "open" };
        },
        list: async () => ({ data: [] }),
      },
    },
  } as unknown as Stripe;
  const result = await createStoreCheckoutSession(stripe, priced.catalogItems, {
    baseUrl: "https://a-ok.ai",
    serverPricedLines: priced.dealLines,
  });
  assert.ok(!("error" in result));
  assert.equal(created.length, 1);
  // Where it ships doesn't depend on the words.
  assert.deepEqual(created[0].shipping_address_collection?.allowed_countries, ["US"]);
  const text = created[0].custom_text?.shipping_address;
  const message = text ? text.message : "";

  // A dry run gives the same sentence.
  const quote = quoteStoreCheckout(priced.catalogItems, { country: "CA", serverPricedLines: priced.dealLines });
  assert.ok(!("error" in quote));
  assert.ok(message && quote.note.includes(message), quote.note);
  return message;
}

test("the deal alone says where it ships and gives no reason, in every color", async () => {
  assert.equal(await addressNote([deal("Navy")]), DEAL_ALONE);
  for (const color of MONTHLY_DEAL.colors) assert.doesNotMatch(await addressNote([deal(color)]), REASON, color);
  assert.equal(
    await addressNote([deal("Navy"), deal("Black"), deal("Black", "L")]),
    "A-OK Day 2 Monkey Hoodie in Navy and A-OK Day 2 Monkey Hoodie in Black ship to US addresses only, and so does this order."
  );
});

test("a slow color alone keeps its reason", async () => {
  assert.equal(await addressNote([tee("a-ok-all-angles-tee", "Natural")]), SLOW_ALONE);
});

test("with both in one cart, the reason names the slow color and not the deal", async () => {
  const note = await addressNote([tee("a-ok-all-angles-tee", "Natural"), deal("Navy")]);
  assert.equal(note, `A-OK Day 2 Monkey Hoodie in Navy ships to US addresses only. ${SLOW_ALONE}`);
});

test("size XS in a color that is slow in XS keeps its reason, beside the deal too", async () => {
  const xs = tee("a-ok-local-minimum-tee", "Navy", "XS");
  const reason =
    "We can't yet promise delivery to Canada within two weeks for A-OK Local Minimum Tee in Navy, size XS, so this order ships to US addresses only.";
  assert.equal(await addressNote([xs]), reason);
  assert.equal(await addressNote([xs, deal("Black")]), `A-OK Day 2 Monkey Hoodie in Black ships to US addresses only. ${reason}`);
});

test("the deal's page gives no reason", () => {
  assert.doesNotMatch(readFileSync("app/monthly-deals/page.tsx", "utf8"), REASON);
});

test("the Terms give no reason, as they speak of the deal and the slow items together", () => {
  const terms = readFileSync("app/terms/page.tsx", "utf8").replace(/\s+/g, " ");
  assert.match(terms, /> A few items and colors ship to the US only\. Their product pages say so\. </);
  assert.doesNotMatch(terms, /reach Canada/);
});

test("the deal is the only US offer: every other entry is here because it is slow to Canada", () => {
  // A catalog product marked as an offer would still be given the reason on its own page, in its questions and
  // in the assistants' guide (ProductPageClient.tsx, product-questions.ts, agent-docs.ts): change those with it.
  const offers = Object.keys(US_ONLY).filter((handle) => US_ONLY[handle].offer);
  assert.deepEqual(offers, [MONTHLY_DEAL_HANDLE]);
});
