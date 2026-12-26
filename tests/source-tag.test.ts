import { test } from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import type Stripe from "stripe";
import { getProductByHandle } from "@/app/lib/catalog";
import { buildCheckoutLabels } from "@/app/lib/checkout-labels";
import { ownerAlertEmail, toOrder } from "@/app/lib/paid-orders";
import {
  SOURCE_TAG_KEEP_DAYS,
  SOURCE_TAG_LASTING_KEY,
  SOURCE_TAG_MAX_LENGTH,
  SOURCE_TAG_STORAGE_KEY,
  GOOGLE_FREE_SOURCE_TAG,
  getSourceTag,
  hasGoogleListingMark,
  keepSourceTag,
  parseSourceTag,
  forgetLastingSourceTag,
  rememberSourceTag,
  rememberSourceTagIfNone,
  sourceTagFromParams,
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
    removeItem: (key: string) => void values.delete(key),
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

const DAY = 24 * 60 * 60 * 1000;
const LANDED = Date.UTC(2026, 11, 14, 9, 0);

test("a post's tag still counts when the visitor comes back later to buy", () => {
  // The visit from the post: one tab's storage, and the device's.
  const device = memoryStorage();
  rememberSourceTag("?src=x01", memoryStorage(), device, LANDED);

  // The tab is closed. Days later a new tab opens the shop with no tag; the cart is still there.
  const laterTab = memoryStorage();
  assert.equal(getSourceTag(laterTab, device, LANDED + 3 * DAY), "x01");
  assert.equal(getSourceTag(laterTab, device, LANDED + SOURCE_TAG_KEEP_DAYS * DAY), "x01");

  // Past the window it no longer counts.
  assert.equal(getSourceTag(laterTab, device, LANDED + SOURCE_TAG_KEEP_DAYS * DAY + 1), null);
});

test("a newer post's tag wins, on the visit and on the device", () => {
  const device = memoryStorage();
  rememberSourceTag("?src=x01", memoryStorage(), device, LANDED);
  const tab = memoryStorage();
  rememberSourceTag("?utm_source=reddit&utm_content=r1", tab, device, LANDED + DAY);
  assert.equal(getSourceTag(tab, device, LANDED + DAY), "r1");
  assert.equal(getSourceTag(memoryStorage(), device, LANDED + 2 * DAY), "r1");
});

test("the shop's own page tags last only for the visit, and never take an earlier post's credit", () => {
  const device = memoryStorage();
  rememberSourceTag("?src=gift-guide", memoryStorage(), device, LANDED);
  assert.equal(device.values.has(SOURCE_TAG_LASTING_KEY), false);
  assert.equal(getSourceTag(memoryStorage(), device, LANDED + DAY), null);

  // Came from a post last week, back today with no tag, then clicks through the gift guide.
  rememberSourceTag("?src=x08", memoryStorage(), device, LANDED);
  const today = memoryStorage();
  rememberSourceTagIfNone("gift-guide", today);
  rememberSourceTag("?src=gift-guide", today, device, LANDED + 7 * DAY); // a reload of that page
  assert.equal(getSourceTag(today, device, LANDED + 7 * DAY), "x08");
});

test("a newer post wins over an older one still open in another tab", () => {
  const device = memoryStorage();
  const tabA = memoryStorage();
  rememberSourceTag("?src=x01", tabA, device, LANDED);
  rememberSourceTag("?src=x02", memoryStorage(), device, LANDED + DAY); // tab B, closed after adding to the cart
  assert.equal(getSourceTag(tabA, device, LANDED + DAY), "x02");
});

test("a shop page's tag in one tab never wins over a post opened in another", () => {
  const device = memoryStorage();
  const tabA = memoryStorage();
  rememberSourceTag("?src=gift-guide", tabA, device, LANDED); // an organic visit to the gift guide
  rememberSourceTag("?src=x01", memoryStorage(), device, LANDED + 60_000); // then a post, in tab B
  assert.equal(getSourceTag(tabA, device, LANDED + 120_000), "x01");
});

test("a shop page's tag still counts if the post's tag runs out during the visit", () => {
  const device = memoryStorage();
  rememberSourceTag("?src=x01", memoryStorage(), device, LANDED);
  const tab = memoryStorage();
  const nearlyOut = LANDED + SOURCE_TAG_KEEP_DAYS * DAY - 10 * 60_000;
  rememberSourceTagIfNone("gift-guide", tab);
  assert.equal(getSourceTag(tab, device, nearlyOut), "x01");
  assert.equal(getSourceTag(tab, device, nearlyOut + 20 * 60_000), "gift-guide");
});

test("after a paid order the device forgets the post; the visit keeps its own tag", () => {
  const device = memoryStorage();
  const tab = memoryStorage();
  rememberSourceTag("?src=x01", tab, device, LANDED);
  forgetLastingSourceTag(device);
  assert.equal(device.values.has(SOURCE_TAG_LASTING_KEY), false);
  assert.equal(getSourceTag(memoryStorage(), device, LANDED + DAY), null); // a later visit, maybe someone else
  assert.equal(getSourceTag(tab, device, LANDED), "x01"); // the same visit, as before
  forgetLastingSourceTag(null); // no throw
  forgetLastingSourceTag({ getItem: () => null, setItem: () => undefined }); // no removeItem: no throw
});

test("ignores a broken, junk or future tag kept on the device", () => {
  for (const kept of [
    "not json",
    "null",
    "42",
    JSON.stringify({ tag: "x01" }),
    JSON.stringify({ tag: "x01", at: "yesterday" }),
    JSON.stringify({ tag: "<img src=x>", at: LANDED }),
    JSON.stringify({ tag: "x01", at: LANDED + DAY }),
  ]) {
    const device = memoryStorage({ [SOURCE_TAG_LASTING_KEY]: kept });
    assert.equal(getSourceTag(memoryStorage(), device, LANDED), null, `ignores ${kept}`);
    if (!kept.includes(String(LANDED + DAY))) {
      assert.equal(device.values.has(SOURCE_TAG_LASTING_KEY), false, `removes ${kept}`);
    }
  }

  // One past the window is removed, not only ignored.
  const old = memoryStorage({ [SOURCE_TAG_LASTING_KEY]: JSON.stringify({ tag: "x01", at: LANDED }) });
  assert.equal(getSourceTag(memoryStorage(), old, LANDED + (SOURCE_TAG_KEEP_DAYS + 1) * DAY), null);
  assert.equal(old.values.has(SOURCE_TAG_LASTING_KEY), false);
  const blocked = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
  };
  const tab = memoryStorage();
  rememberSourceTag("?src=x01", tab, blocked, LANDED); // no throw
  assert.equal(getSourceTag(tab, blocked, LANDED), "x01");
  assert.equal(getSourceTag(memoryStorage(), blocked, LANDED), null);
});

test("an off-sale product's redirect keeps the post's tag", () => {
  assert.equal(sourceTagFromParams({ src: "X01" }), "x01");
  assert.equal(sourceTagFromParams({ utm_source: "reddit", utm_content: "r3" }), "r3");
  assert.equal(sourceTagFromParams({ src: ["x02", "x03"] }), "x02");
  assert.equal(sourceTagFromParams({ src: "<b>" }), null);
  assert.equal(sourceTagFromParams({ color: "Red" }), null);

  assert.equal(keepSourceTag("/products?category=t-shirts", { src: "x20", color: "Red" }), "/products?category=t-shirts&src=x20");
  assert.equal(keepSourceTag("/products", { utm_content: "wo-thezvi" }), "/products?src=wo-thezvi");
  assert.equal(keepSourceTag("/products?category=hoodies", {}), "/products?category=hoodies");
  assert.equal(keepSourceTag("/products", { src: "https://evil.example" }), "/products");

  // The product page hands the address's own query to it.
  const page = readFileSync(join(process.cwd(), "app/products/[handle]/page.tsx"), "utf8");
  assert.match(page, /permanentRedirect\(keepSourceTag\(offSaleProductPath\([^)]*\), searchParams\)\)/);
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
const tee = getProductByHandle("a-ok-world-model-tee");
assert.ok(tee, "the World Model Tee is in the catalog");
const variant = tee.variants.edges.map((edge) => edge.node).find((node) => node.availableForSale);
assert.ok(variant, "the World Model Tee has a variant for sale");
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

// Google's free listings carry no tag of ours, only Google's own mark, srsltid.
const GOOGLE_LANDING = "?srsltid=AfmBOoq1Xy2Zclickid";

test("Google's free-listing mark alone gives the visit the google-free tag, never Google's click id", () => {
  assert.equal(GOOGLE_FREE_SOURCE_TAG, "google-free");
  assert.equal(hasGoogleListingMark(GOOGLE_LANDING), true);
  assert.equal(hasGoogleListingMark("?color=black&srsltid=abc"), true);
  for (const search of ["", "?srsltid=", "?srsltid=%20", "?src=x01", "?srsltid=abc&gclid=paid1"]) {
    assert.equal(hasGoogleListingMark(search), false, `no Google listing mark in ${search}`);
  }
  // The address's tag itself is still only src or utm_content.
  assert.equal(sourceTagFromSearch(GOOGLE_LANDING), null);

  const storage = memoryStorage();
  const lasting = memoryStorage();
  rememberSourceTag(GOOGLE_LANDING, storage, lasting, LANDED);
  assert.equal(getSourceTag(storage, lasting, LANDED), "google-free");
  assert.equal(storage.values.get(SOURCE_TAG_STORAGE_KEY), "google-free");
  assert.equal(JSON.parse(lasting.values.get(SOURCE_TAG_LASTING_KEY) ?? "{}").tag, "google-free");
  const kept = JSON.stringify([Array.from(storage.values), Array.from(lasting.values)]);
  assert.ok(!kept.includes("AfmBOoq1Xy2Zclickid"), `Google's click id was kept: ${kept}`);
});

test("a src tag wins over Google's mark, in the same address or kept from before", () => {
  // Same address: the team's own check stays a team check.
  const storage = memoryStorage();
  const lasting = memoryStorage();
  rememberSourceTag(`${GOOGLE_LANDING}&src=team-check`, storage, lasting, LANDED);
  assert.equal(getSourceTag(storage, lasting, LANDED), "team-check");

  // Kept from an earlier landing on this device or in this tab: Google's mark doesn't replace it.
  rememberSourceTag(GOOGLE_LANDING, storage, lasting, LANDED + 1000);
  assert.equal(getSourceTag(storage, lasting, LANDED + 1000), "team-check");
  const tabOnly = memoryStorage();
  rememberSourceTag("?src=x01", tabOnly, null, LANDED);
  rememberSourceTag(GOOGLE_LANDING, tabOnly, null, LANDED);
  assert.equal(getSourceTag(tabOnly, null, LANDED), "x01");

  // A shop page's own tag is weaker than any outside one, so Google's mark takes its place.
  const fromGiftGuide = memoryStorage({ [SOURCE_TAG_STORAGE_KEY]: "gift-guide" });
  rememberSourceTag(GOOGLE_LANDING, fromGiftGuide, memoryStorage(), LANDED);
  assert.equal(getSourceTag(fromGiftGuide, null, LANDED), "google-free");

  // Once a post's tag has run out, a later Google visit counts as Google's.
  const later = LANDED + (SOURCE_TAG_KEEP_DAYS + 1) * DAY;
  const freshTab = memoryStorage();
  rememberSourceTag(GOOGLE_LANDING, freshTab, lasting, later);
  assert.equal(getSourceTag(freshTab, lasting, later), "google-free");
});

test("a visit from a Google listing reaches the Stripe session as google-free, and a team check stays team-check", async () => {
  for (const [landing, expected] of [
    [GOOGLE_LANDING, "google-free"],
    [`${GOOGLE_LANDING}&src=team-check`, "team-check"],
  ] as const) {
    const storage = memoryStorage();
    const lasting = memoryStorage();
    rememberSourceTag(landing, storage, lasting, LANDED);
    // What the cart sends (app/components/cart/CartDrawer.tsx) and the checkout route checks.
    const params = await checkoutWithBody({ source_tag: getSourceTag(storage, lasting, LANDED) });
    assert.equal(params.metadata?.source_tag, expected, `landing on ${landing}`);
    assert.ok(!JSON.stringify(params).includes("AfmBOoq1Xy2Zclickid"), "Google's click id reached Stripe");
  }
});
