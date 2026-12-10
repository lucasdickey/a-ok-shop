import { test } from "node:test";
import assert from "node:assert/strict";
import type Stripe from "stripe";
import { getProductByHandle } from "@/app/lib/catalog";
import { buildCheckoutLabels } from "@/app/lib/checkout-labels";
import { ownerAlertEmail, toOrder } from "@/app/lib/paid-orders";
import {
  SOURCE_TAG_MAX_LENGTH,
  SOURCE_TAG_STORAGE_KEY,
  getSourceTag,
  parseSourceTag,
  rememberSourceTag,
  sourceTagFromSearch,
} from "@/app/lib/source-tag";
import { createStoreCheckoutSession, type CartItemInput } from "@/app/lib/store-checkout";

/** Stands in for the tab's session storage. */
function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
}

test("keeps a short tag of letters, digits, dashes and underscores, lower-cased", () => {
  assert.equal(parseSourceTag("x01"), "x01");
  assert.equal(parseSourceTag(" X-01 "), "x-01");
  assert.equal(parseSourceTag("x01\n"), "x01");
  assert.equal(parseSourceTag("reddit_r1"), "reddit_r1");
  assert.equal(parseSourceTag("a".repeat(SOURCE_TAG_MAX_LENGTH)), "a".repeat(SOURCE_TAG_MAX_LENGTH));
});

test("ignores a missing, junk, too long or unsafe tag", () => {
  for (const junk of [
    undefined,
    null,
    42,
    ["x01"],
    { tag: "x01" },
    "",
    "   ",
    "-x01", // must start with a letter or digit
    "a".repeat(SOURCE_TAG_MAX_LENGTH + 1), // ignored, not cut
    "x01<script>",
    "x01\"},{\"a",
    "x 01",
    "someone@example.com",
    "https://evil.example",
    "x01%20",
    "ü01",
  ]) {
    assert.equal(parseSourceTag(junk), null, `ignores ${JSON.stringify(junk)}`);
  }
});

test("reads src from a link, or utm_content from links written before it", () => {
  assert.equal(sourceTagFromSearch("?src=x01"), "x01");
  assert.equal(
    sourceTagFromSearch("?utm_source=x&utm_medium=social&utm_campaign=first-buyers&utm_content=x02"),
    "x02"
  );
  assert.equal(sourceTagFromSearch("?src=x03&utm_content=x02"), "x03");
  assert.equal(sourceTagFromSearch("?src=%3Cb%3E&utm_content=x02"), "x02");
  assert.equal(sourceTagFromSearch("?src=%3Cb%3E"), null);
  assert.equal(sourceTagFromSearch(""), null);
  assert.equal(sourceTagFromSearch("?size=M"), null);
});

test("remembers the landing link's tag for the visit", () => {
  const storage = memoryStorage();
  rememberSourceTag("?src=x01", storage);
  assert.equal(getSourceTag(storage), "x01");

  // A page with no tag, or a junk one, keeps the tag the visitor came in with.
  rememberSourceTag("", storage);
  rememberSourceTag("?src=<b>", storage);
  assert.equal(getSourceTag(storage), "x01");

  // A later post's link replaces it.
  rememberSourceTag("?src=x02", storage);
  assert.equal(getSourceTag(storage), "x02");
});

test("checks the stored tag again, and copes with no storage at all", () => {
  assert.equal(getSourceTag(memoryStorage({ [SOURCE_TAG_STORAGE_KEY]: "<img src=x>" })), null);
  assert.equal(getSourceTag(memoryStorage()), null);
  assert.equal(getSourceTag(null), null);
  rememberSourceTag("?src=x01", null); // no throw
  const blocked = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
  };
  rememberSourceTag("?src=x01", blocked);
  assert.equal(getSourceTag(blocked), null);
});

test("a checkout's labels carry the tag only when there is one", () => {
  assert.equal(
    buildCheckoutLabels({ channel: "site", country: "US", sourceTag: parseSourceTag("x01") }).source_tag,
    "x01"
  );
  for (const junk of [undefined, "", "x01<script>", "a".repeat(SOURCE_TAG_MAX_LENGTH + 1)]) {
    const labels = buildCheckoutLabels({ channel: "site", country: "US", sourceTag: parseSourceTag(junk) });
    assert.equal("source_tag" in labels, false, `no source_tag for ${JSON.stringify(junk)}`);
  }
});

// A real tee from the catalog, priced the way checkout does.
const tee = getProductByHandle("a-ok-sovereign-tee");
assert.ok(tee, "the Sovereign Tee is in the catalog");
const variant = tee.variants.edges.map((edge) => edge.node).find((node) => node.availableForSale);
assert.ok(variant, "the Sovereign Tee has a variant for sale");
const color = variant.selectedOptions?.find((option) => option.name.toLowerCase() === "color")?.value;
const oneTee: CartItemInput[] = [{ variantId: variant.id, quantity: 1, size: "M", color }];

/** Stands in for Stripe, keeping the sessions it is asked to create. */
function fakeStripe() {
  const created: Stripe.Checkout.SessionCreateParams[] = [];
  const stripe = {
    checkout: {
      sessions: {
        create: async (params: Stripe.Checkout.SessionCreateParams) => {
          created.push(params);
          return { id: `cs_test_${created.length}`, url: "https://checkout.stripe.com/c/pay/x", metadata: params.metadata };
        },
        list: async () => ({ data: [] }),
      },
    },
  } as unknown as Stripe;
  return { stripe, created };
}

/** What the checkout routes do with a browser's body: check the tag, then label the session. */
async function checkoutWithBody(body: Record<string, unknown>) {
  const fake = fakeStripe();
  const result = await createStoreCheckoutSession(fake.stripe, oneTee, {
    baseUrl: "https://a-ok.ai",
    labels: buildCheckoutLabels({ channel: "site", country: "US", sourceTag: parseSourceTag(body.source_tag) }),
  });
  assert.ok(!("error" in result));
  return fake.created[0];
}

test("the tag a browser sends reaches the Stripe session's metadata, beside the other labels", async () => {
  const params = await checkoutWithBody({ source_tag: "x01" });
  assert.equal(params.metadata?.source_tag, "x01");
  assert.equal(params.metadata?.source, "a-ok-shop-catalog");
  assert.equal(params.metadata?.channel, "site");
  assert.equal(params.metadata?.visitor_country, "US");
});

test("a missing or junk tag leaves the Stripe session without one, and checkout still works", async () => {
  for (const tag of [undefined, null, "", "x01<script>", "a".repeat(500), { $ne: "" }]) {
    const params = await checkoutWithBody({ source_tag: tag });
    assert.equal(params.metadata && "source_tag" in params.metadata, false, `no source_tag for ${JSON.stringify(tag)}`);
    assert.equal(params.metadata?.channel, "site");
  }
});

test("a caller's own notes can't set or overwrite the tag", async () => {
  const fake = fakeStripe();
  await createStoreCheckoutSession(fake.stripe, oneTee, {
    baseUrl: "https://a-ok.ai",
    metadata: { source_tag: "forged" },
    labels: buildCheckoutLabels({ channel: "site", country: "US", sourceTag: "x02" }),
  });
  assert.equal(fake.created[0].metadata?.source_tag, "x02");
});

const paidSession = (metadata: Record<string, string>) =>
  ({
    id: "cs_test_tagged",
    created: 1765180800,
    livemode: false,
    payment_intent: "pi_test_1",
    metadata,
    customer_details: { name: "Ada Buyer", email: "ada@example.com", phone: "" },
    collected_information: {
      shipping_details: { name: "Ada Buyer", address: { line1: "1 Main St", line2: null, city: "Portland", state: "OR", postal_code: "97201", country: "US" } },
    },
    amount_subtotal: 3000,
    amount_total: 3999,
    total_details: { amount_shipping: 999, amount_tax: 0 },
  }) as unknown as Stripe.Checkout.Session;

test("the owner's order email says which post brought the order", () => {
  const order = toOrder(paidSession({ source: "a-ok-shop-catalog", source_tag: "x01" }), []);
  assert.equal(order.sourceTag, "x01");
  const email = ownerAlertEmail(order, { status: "nothing-to-ship" }, new Date());
  assert.match(email.text, /^Came from: x01$/m);
  assert.match(email.html, /Came from: x01<br\/>/);
});

test("an order with no tag, or a junk one, has no 'Came from' line and no blank line", () => {
  const cases: Record<string, string>[] = [{ source: "a-ok-shop-catalog" }, { source: "a-ok-shop-catalog", source_tag: "<b>x</b>" }];
  for (const metadata of cases) {
    const order = toOrder(paidSession(metadata), []);
    assert.equal(order.sourceTag, "");
    const email = ownerAlertEmail(order, { status: "nothing-to-ship" }, new Date());
    assert.doesNotMatch(email.text, /Came from/);
    assert.doesNotMatch(email.text, /\n\n/);
    assert.doesNotMatch(email.html, /Came from/);
  }
});
