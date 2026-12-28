import { describe, it, test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Stripe from "stripe";
import { NextRequest } from "next/server";
import { getAllProducts, getProductByHandle } from "@/app/lib/catalog";
import {
  EUROPE,
  EUROPE_COLORS,
  EUROPE_COUNTRIES,
  europeCountriesFor,
  fitsTwoWeeks,
  heldEuropeCountries,
  heldEuropeWarning,
  openEuropeCountries,
  parseShipTo,
  setPlacingDaysForTests,
  shipsToEurope,
  type EuropeCountry,
} from "@/app/lib/europe";
import { isUsOnly, US_ONLY } from "@/app/lib/us-only";
import { createStoreCheckoutSession, quoteStoreCheckout, type CartItemInput } from "@/app/lib/store-checkout";
import { checkoutDeliveryNote, deliveryTime, longestBusinessDays, thankYouDeliverySteps } from "@/app/lib/delivery-time";
import { loadOrderSummary } from "@/app/lib/order-summary";
import { fetchOrderShipsTo } from "@/app/lib/order-ships-to";
import { buildLlmsTxt, buildProductJsonLd, buildProductMarkdown, productJsonLdOffers } from "@/app/lib/agent-docs";
import { agentsShippingLine } from "@/app/lib/agents-page";
import { giftGuideShippingNote } from "@/app/lib/gift-guide";
import { teamShippingLine } from "@/app/lib/team-orders";
import { buildCheckoutLabels } from "@/app/lib/checkout-labels";
import { POST as catalogCheckout } from "@/app/api/catalog/checkout/route";
import { POST as agentCheckout } from "@/app/api/acp/checkout/route";
import { POST as mppPurchase } from "@/app/api/mpp/purchase/route";
import { GET as visitorCountry } from "@/app/api/visitor-country/route";
import { readSavedOutputs, shopOutputs } from "./support/shop-outputs";
import { paidAtStripe, standInPayment } from "./support/good-payment";

/*
 * With a European country's setting on (app/lib/europe.ts), only its allowed products and colors can
 * be ordered there, at its own shipping charge, with its own true delivery time, on every path: the
 * shop's checkout, Stripe's address form, the agent checkout, the agent payment route, the agent
 * guides and every delivery line. The US and Canada stay exactly as they were.
 */

const SETTINGS = EUROPE_COUNTRIES.map((country) => EUROPE[country].setting);

/** Whether the countries are checked as if orders reached Printful on their own (see withOpen). */
let automaticNow = false;

/**
 * Runs with exactly these countries' settings on. Norway opens only once orders reach Printful on
 * their own (two weeks: app/lib/europe.ts), so a test of an open Norway passes automatic: true, which
 * checks countries as if orders waited no days to be placed. The delivery lines still count today's
 * wait, so they read "up to 12 business days in Norway".
 */
async function withOpen<T>(
  countries: readonly EuropeCountry[],
  run: () => Promise<T> | T,
  { automatic = false }: { automatic?: boolean } = {}
): Promise<T> {
  const saved = SETTINGS.map((name) => process.env[name]);
  const savedAutomatic = automaticNow;
  for (const country of EUROPE_COUNTRIES) {
    if (countries.includes(country)) process.env[EUROPE[country].setting] = "true";
    else delete process.env[EUROPE[country].setting];
  }
  automaticNow = automatic;
  setPlacingDaysForTests(automatic ? 0 : undefined);
  try {
    return await run();
  } finally {
    SETTINGS.forEach((name, i) => {
      if (saved[i] === undefined) delete process.env[name];
      else process.env[name] = saved[i];
    });
    automaticNow = savedAutomatic;
    setPlacingDaysForTests(savedAutomatic ? 0 : undefined);
  }
}

type Option = { name: string; value: string };
const optionOf = (node: { selectedOptions?: Option[] | null }, name: string) =>
  node.selectedOptions?.find((option) => option.name.toLowerCase() === name)?.value;

function line(handle: string, color: string, size = "M", quantity = 1): CartItemInput {
  const product = getProductByHandle(handle);
  assert.ok(product, handle);
  const variant = product.variants.edges.map((e) => e.node).find((n) => n.availableForSale && optionOf(n, "color") === color);
  assert.ok(variant, `${handle} in ${color}`);
  return { variantId: variant.id, quantity, size, color };
}

function post(url: string, body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

function capturingStripe() {
  const sent: Stripe.Checkout.SessionCreateParams[] = [];
  const stripe = {
    checkout: {
      sessions: {
        create: async (params: Stripe.Checkout.SessionCreateParams) => {
          sent.push(params);
          return { id: "cs_test", url: "https://checkout.stripe.test/cs_test", status: "open" };
        },
        list: async () => ({ data: [] }),
      },
    },
  } as unknown as Stripe;
  return { stripe, sent };
}

async function withoutStripe<T>(run: () => Promise<T>): Promise<T> {
  const saved = process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_SECRET_KEY;
  try {
    return await run();
  } finally {
    if (saved !== undefined) process.env.STRIPE_SECRET_KEY = saved;
  }
}

const quietly = async <T>(run: () => Promise<T>) => {
  const log = console.log;
  const warn = console.warn;
  const error = console.error;
  console.log = () => {};
  console.warn = () => {};
  console.error = () => {};
  try {
    return await run();
  } finally {
    console.log = log;
    console.warn = warn;
    console.error = error;
  }
};

// ---------------------------------------------------------------------------------------------
// The list of what may go to Europe

/** Printful variant ids read for Europe on 9 December 2026: 5-8 business days to NL and DE, 4-8 to the UK, 7-10 to Norway. */
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const READ_FOR_EUROPE = new Set([
  // Bella + Canvas 3001 tee: White, Black, Kelly, Navy, Red, True Royal, Yellow (S-2XL and XS), Natural, Heather Dust.
  ...range(4011, 4020), ...range(4086, 4090), ...range(4111, 4115), ...range(4141, 4145), ...range(4171, 4175),
  ...range(4181, 4185), 9526, 9527, 9541, 9546, 9552, 9558, 9560, ...range(14681, 14686), ...range(10359, 10364),
  // Gildan 18500 hoodie: White, Black, Red, Irish Green, Dark Chocolate, Navy, Sand, Gold.
  ...range(5522, 5526), ...range(5530, 5534), ...range(5538, 5542), ...range(5546, 5550), ...range(5554, 5558),
  ...range(5594, 5598), ...range(12997, 13001), ...range(22118, 22122),
  // The Cotton Heritage M2480 in Team Royal (13869-13873) was read too; no product sells it since the
  // Blueprint sweatshirt moved to the Gildan 18000 (14 December 2026), whose Royal was not read.
]);

test("every product and color on the Europe list is on sale, and every size of it is a garment read for Europe", () => {
  const products = new Map(getAllProducts().map((product) => [product.handle, product]));
  for (const [handle, colors] of Object.entries(EUROPE_COLORS)) {
    const product = products.get(handle);
    assert.ok(product, `${handle} is on sale`);
    for (const color of colors) {
      const variants = product.variants.edges.map((e) => e.node).filter((n) => n.availableForSale && optionOf(n, "color") === color);
      assert.ok(variants.length > 0, `${handle} sells ${color}`);
      for (const variant of variants) {
        const id = /^printful-(\d+)$/.exec(variant.sku ?? "")?.[1];
        assert.ok(id && READ_FOR_EUROPE.has(Number(id)), `${handle} ${color} ${optionOf(variant, "size")}: ${variant.sku} was read for Europe`);
      }
    }
  }
});

test("what is too slow, or unknown, never goes to Europe", () => {
  const never = [
    // All-over prints: 11-19 business days.
    "a-ok-data-augmentation-tee", "a-ok-infinite-monkeys-tee", "a-ok-multithreaded-tee", "a-ok-caps-lock-tee",
    "a-ok-paperclip-maximizer-hoodie", "a-ok-multithreaded-hoodie",
    // Fuzzy Spectrum (Khaki, 16-23), Operator Turnaround (2XL 6-15; S and M unread) and Blueprint
    // (Gildan 18000 Royal, not read for Europe).
    "a-ok-fuzzy-spectrum-sweatshirt", "a-ok-operator-turnaround-hoodie", "a-ok-blueprint-sweatshirt",
    // The three older products (not read for Europe on their blanks), Mixture of Apes (Asphalt and
    // Sage have no Europe time read) and Baby Ape (on the 3001, not yet added for Europe).
    "a-ok-the-typewriter", "mixture-of-apes-finetuned-personalities-tee", "1984-ape",
    "ape-ocalypse-drip-dress-for-the-unknown", "a-ok-baby-ape-little-operator",
    // The monthly deal (garment unrecorded) and the sticker.
    "monthly-deal", "a-ok-machine-payable-sticker",
    // The embroidered cap (Comfort Colors Coastal Washed Cap): sold in the US only, and not read for Europe.
    "a-ok-cap",
  ];
  for (const handle of never) {
    assert.equal(handle in EUROPE_COLORS, false, handle);
    for (const country of EUROPE_COUNTRIES) assert.equal(shipsToEurope(country, handle, "Black"), false);
  }
  // Every product that ships to the US only in every color is one of them.
  for (const [handle, rule] of Object.entries(US_ONLY)) {
    if (rule.colors === "all") assert.ok(never.includes(handle), handle);
  }
  // The colors too slow for Canada, but made in Europe, do go.
  for (const [handle, color] of [
    ["a-ok-all-angles-tee", "Natural"],
    ["hallucination-club-2026-edition", "Oat"],
    ["same-vibes-but-more", "Beige"],
    ["a-ok-for-america", "Dark Chocolate"],
    ["a-ok-drift-hoodie", "Yellow"],
  ]) {
    for (const country of EUROPE_COUNTRIES) assert.ok(shipsToEurope(country, handle, color), `${handle} ${color} to ${country}`);
  }
  // A color is needed, and matched without regard to case.
  assert.equal(shipsToEurope("NO", "a-ok-sovereign-tee"), false);
  assert.equal(shipsToEurope("NO", "a-ok-sovereign-tee", "red"), true);
});

// ---------------------------------------------------------------------------------------------
// Settings

test("each country has its own setting, and only \"true\" opens it", () => {
  assert.deepEqual(
    EUROPE_COUNTRIES.map((country) => EUROPE[country].setting),
    ["NEXT_PUBLIC_SHIP_TO_UK", "NEXT_PUBLIC_SHIP_TO_NETHERLANDS", "NEXT_PUBLIC_SHIP_TO_GERMANY", "NEXT_PUBLIC_SHIP_TO_NORWAY"]
  );
  assert.deepEqual(openEuropeCountries({}), []);
  assert.deepEqual(openEuropeCountries({ GB: "true" }), ["GB"]);
  assert.deepEqual(openEuropeCountries({ GB: " TRUE " }), ["GB"]);
  assert.deepEqual(openEuropeCountries({ NO: "1", GB: "yes", DE: "on", NL: "false" }), []);
  assert.deepEqual(openEuropeCountries({ NO: "true", GB: "true", DE: "true", NL: "true" }), ["GB", "NL", "DE"]);
  // Once orders reach Printful on their own, Norway's setting opens it too.
  assert.deepEqual(openEuropeCountries({ NO: " TRUE " }, 0), ["NO"]);
  assert.deepEqual(openEuropeCountries({ NO: "true", GB: "true", DE: "true", NL: "true" }, 0), ["GB", "NL", "DE", "NO"]);
});

test("Norway stays closed while orders are placed by hand, even with its setting \"true\"", async () => {
  // Today: 2 business days to place an order by hand, then up to 10 from Printful, is 12: over two weeks.
  assert.equal(fitsTwoWeeks("NO"), false);
  assert.equal(fitsTwoWeeks("NO", 0), true);
  assert.deepEqual(EUROPE_COUNTRIES.filter((country) => fitsTwoWeeks(country)), ["GB", "NL", "DE"]);
  // The same answer as the delivery lines' own sum.
  for (const country of EUROPE_COUNTRIES) {
    assert.equal(fitsTwoWeeks(country), longestBusinessDays(country) <= 10, country);
    assert.equal(fitsTwoWeeks(country, 0), longestBusinessDays(country, 0) <= 10, country);
  }
  assert.deepEqual(openEuropeCountries({ NO: "true" }), []);
  assert.deepEqual(heldEuropeCountries({ NO: "true", GB: "true" }), ["NO"]);
  assert.deepEqual(heldEuropeCountries({ NO: "true" }, 0), []);
  assert.deepEqual(heldEuropeCountries({ NO: "false" }), []);
  assert.equal(
    heldEuropeWarning(["NO"], 2),
    '[europe] NEXT_PUBLIC_SHIP_TO_NORWAY is "true", but Norway stays closed: orders wait up to 2 business days to be placed with Printful, then take up to 10 business days in Norway, over two weeks (10 business days). It opens at the first deploy after automatic Printful orders are fully on for every piece that ships to Europe (app/lib/placing-days.ts).'
  );

  // On every path: with only Norway's setting on, the shop is the US and Canada shop it always was.
  const saved = { key: process.env.STRIPE_SECRET_KEY, net: process.env.STRIPE_NETWORK_ID };
  process.env.STRIPE_SECRET_KEY = "sk_test_europe";
  process.env.STRIPE_NETWORK_ID = "net_europe";
  try {
    await withOpen(["NO"], () =>
      withoutStripe(() =>
        quietly(async () => {
          assert.deepEqual(openEuropeCountries(), []);
          const items = [line("a-ok-sovereign-tee", "Red")];
          const store = await (
            await catalogCheckout(post("https://a-ok.ai/api/catalog/checkout", { items, dry_run: true, ship_to: "NO" }))
          ).json();
          assert.deepEqual(store.shipping_countries, ["US", "CA"]);
          const agent = await (
            await agentCheckout(post("https://a-ok.ai/api/acp/checkout", { cart: { items }, dry_run: true, ship_to: "NO" }))
          ).json();
          assert.deepEqual(agent.shipping_countries, ["US", "CA"]);

          const oslo = await mppPurchase(
            post("https://a-ok.ai/api/mpp/purchase", { items: [mppLine("a-ok-sovereign-tee", "Red")], shipping: address("NO") })
          );
          assert.equal(oslo.status, 400);
          assert.equal((await oslo.json()).error, "We only ship to US and CA");

          const visitor = await visitorCountry(
            new NextRequest("https://a-ok.ai/api/visitor-country", { headers: { "x-vercel-ip-country": "NO" } })
          ).json();
          assert.deepEqual(visitor.shipping_countries, ["US", "CA"]);
          assert.doesNotMatch(buildLlmsTxt(), /Norway/);
          assert.doesNotMatch(buildProductMarkdown("a-ok-sovereign-tee") ?? "", /Norway/);
        })
      )
    );
  } finally {
    if (saved.key === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = saved.key;
    if (saved.net === undefined) delete process.env.STRIPE_NETWORK_ID;
    else process.env.STRIPE_NETWORK_ID = saved.net;
  }
});

test("ship_to: the US and Canada as before, an open country alone, anything else refused", () => {
  const open: EuropeCountry[] = ["GB", "NO"];
  assert.deepEqual(parseShipTo(undefined, open), {});
  assert.deepEqual(parseShipTo("", open), {});
  assert.deepEqual(parseShipTo("US", open), {});
  assert.deepEqual(parseShipTo("ca", open), {});
  assert.deepEqual(parseShipTo("no", open), { shipTo: "NO" });
  assert.deepEqual(parseShipTo("UK", open), { shipTo: "GB" });
  assert.deepEqual(parseShipTo("GB", open), { shipTo: "GB" });
  const closed = parseShipTo("DE", open);
  assert.ok("error" in closed);
  assert.equal(closed.error, "We can't ship to Germany yet. We ship to the US and Canada, and to the UK and Norway: set ship_to to US, CA, GB, NO");
  assert.ok("error" in parseShipTo("FR", open));
  assert.ok("error" in parseShipTo(7, open));
});

// ---------------------------------------------------------------------------------------------
// Prices, shipping and delivery per country

const CASES: Array<{
  country: EuropeCountry;
  oneTee: number;
  twoTees: number;
  hoodie: number;
  printful: string;
  allowUpTo: number;
  automatic: number;
}> = [
  { country: "GB", oneTee: 999, twoTees: 0, hoodie: 0, printful: "about 4-8 business days in the UK", allowUpTo: 10, automatic: 8 },
  { country: "NL", oneTee: 999, twoTees: 0, hoodie: 0, printful: "about 5-8 business days in the Netherlands", allowUpTo: 10, automatic: 8 },
  { country: "DE", oneTee: 999, twoTees: 0, hoodie: 0, printful: "about 5-8 business days in Germany", allowUpTo: 10, automatic: 8 },
  { country: "NO", oneTee: 1599, twoTees: 1599, hoodie: 1599, printful: "about 7-10 business days in Norway", allowUpTo: 12, automatic: 10 },
];

for (const c of CASES) {
  describe(`with ${EUROPE[c.country].name} on`, () => {
    it("charges its own shipping, and Stripe takes addresses there only, with its own delivery time", async () => {
      await withOpen([c.country], async () => {
        for (const [items, expected] of [
          [[line("a-ok-sovereign-tee", "Red")], c.oneTee],
          [[line("a-ok-sovereign-tee", "Red", "M", 2)], c.twoTees],
          [[line("a-ok-drift-hoodie", "Yellow", "L")], c.hoodie],
        ] as const) {
          const quote = quoteStoreCheckout([...items], { country: c.country, shipTo: c.country });
          assert.ok(!("error" in quote), JSON.stringify(quote));
          assert.equal(quote.shipping_cents, expected);
          assert.deepEqual(quote.shipping_countries, [c.country]);
          assert.equal(quote.ships_to_visitor_country, true);
          assert.match(quote.note, new RegExp(`ships to addresses in ${EUROPE[c.country].name}`));
          assert.equal(quote.us_only_items, undefined);

          const { stripe, sent } = capturingStripe();
          const result = await createStoreCheckoutSession(stripe, [...items], { baseUrl: "https://a-ok.ai", shipTo: c.country });
          assert.ok(!("error" in result));
          const params = sent[0];
          assert.deepEqual(params.shipping_address_collection?.allowed_countries, [c.country]);
          const rate = params.shipping_options?.[0]?.shipping_rate_data;
          assert.equal(rate?.fixed_amount?.amount, expected);
          const submit = params.custom_text?.submit;
          const note = submit ? submit.message : "";
          assert.ok(note.includes(c.printful), note);
          assert.ok(note.includes(`allow up to ${c.allowUpTo} business days in ${EUROPE[c.country].name}`), note);
          assert.doesNotMatch(note, /Canada|the US/);
          // No "US addresses only" note on a European order, even for a color too slow for Canada.
          assert.equal(params.custom_text?.shipping_address, undefined);
        }
      }, { automatic: true });
    });

    it("takes only its allowed products and colors, and says which can't go", async () => {
      await withOpen([c.country], async () => {
        const ok = quoteStoreCheckout([line("a-ok-all-angles-tee", "Natural")], { country: null, shipTo: c.country });
        assert.ok(!("error" in ok), "Natural, too slow for Canada, is made in Europe");
        // The all-over prints were here until 10 December 2026, when they were archived (taken off sale), and the
        // Operator Turnaround hoodie (Khaki Green) until 13 December 2026, archived until its art is redrawn, and the
        // Fuzzy Spectrum sweatshirt (Khaki) until 14 December 2026, archived until its original art and a fair-made
        // blank are in: the Blueprint sweatshirt, not read for Europe, takes its place.
        for (const [handle, color] of [
          ["a-ok-blueprint-sweatshirt", "Team Royal"],
          ["1984-ape", "Black"],
        ]) {
          const quote = quoteStoreCheckout([line("a-ok-sovereign-tee", "Red"), line(handle, color, "L")], { country: null, shipTo: c.country });
          assert.ok("error" in quote, handle);
          const title = getProductByHandle(handle)!.title;
          assert.ok(quote.error.includes(`${title} in ${color}`), quote.error);
          assert.match(quote.error, new RegExp(`delivery to ${EUROPE[c.country].name} within two weeks`));
          const { stripe, sent } = capturingStripe();
          const result = await createStoreCheckoutSession(stripe, [line(handle, color, "L")], { baseUrl: "https://a-ok.ai", shipTo: c.country });
          assert.ok("error" in result);
          assert.equal(sent.length, 0, "no Stripe session for a refused cart");
        }
      }, { automatic: true });
    });

    it("states its true delivery time: within two weeks only where the sum allows", () => {
      assert.equal(longestBusinessDays(c.country), c.allowUpTo, "with the wait to place orders by hand");
      assert.equal(longestBusinessDays(c.country, 0), c.automatic, "once orders reach Printful automatically");
      assert.equal(
        deliveryTime(undefined, [c.country]),
        `We place your order with our print partner within 1-2 business days; from then, delivery takes ${c.printful}. In all, allow up to ${c.allowUpTo} business days in ${EUROPE[c.country].name}.`
      );
      assert.equal(deliveryTime(0, [c.country]), `Delivery takes ${c.printful}.`);
      assert.deepEqual(thankYouDeliverySteps(undefined, [c.country]), [
        "We place your order with our print partner within 1-2 business days",
        `From then, delivery takes ${c.printful}, printing or embroidery included`,
      ]);
      assert.ok(checkoutDeliveryNote(undefined, [c.country]).length <= 1200);
    });
  });
}

test("two weeks: the UK, the Netherlands and Germany fit today; Norway only once orders are placed automatically", () => {
  // 10 business days is two calendar weeks.
  const fitsToday = EUROPE_COUNTRIES.filter((country) => longestBusinessDays(country) <= 10);
  const fitsAutomatic = EUROPE_COUNTRIES.filter((country) => longestBusinessDays(country, 0) <= 10);
  assert.deepEqual(fitsToday, ["GB", "NL", "DE"]);
  assert.deepEqual(fitsAutomatic, ["GB", "NL", "DE", "NO"]);
});

// ---------------------------------------------------------------------------------------------
// The US and Canada stay exactly as they were, with countries on

test("with all four countries on, every US and Canada quote and Stripe session is exactly as before", async () => {
  const before = readSavedOutputs();
  await withOpen(EUROPE_COUNTRIES, async () => {
    const now = await quietly(() => shopOutputs());
    const homeKeys = Object.keys(before).filter(
      (key) => key.startsWith("quote:") || key.startsWith("session:") || key.startsWith("delivery:") || /^route:(store|agent):.*:plain$/.test(key)
    );
    assert.ok(homeKeys.length > 300, `${homeKeys.length} outputs`);
    const changed = homeKeys.filter((key) => now[key] !== before[key]);
    assert.deepEqual(changed, [], `changed: ${changed.join(", ")}`);
    // US and Canadian agent payments are charged as before. (The address rule an order without an
    // address is shown now names the open countries too, as it should.)
    for (const key of ["route:mpp:teeUS", "route:mpp:teeCA", "route:mpp:slowCA"]) {
      assert.equal(now[key], before[key], key);
    }
  }, { automatic: true });
});

// ---------------------------------------------------------------------------------------------
// The routes: the shop's checkout, the agent checkout, the agent payment route

test("the store and agent checkouts open a Norway-only checkout when asked, and refuse a closed country", async () => {
  await withOpen(["NO"], () =>
    withoutStripe(async () => {
      const items = [line("a-ok-sovereign-tee", "Red")];
      const store = await catalogCheckout(post("https://a-ok.ai/api/catalog/checkout", { items, dry_run: true, ship_to: "NO" }));
      assert.equal(store.status, 200);
      const storeQuote = await store.json();
      assert.deepEqual(storeQuote.shipping_countries, ["NO"]);
      assert.equal(storeQuote.shipping_cents, 1599);

      const agent = await agentCheckout(post("https://a-ok.ai/api/acp/checkout", { cart: { items }, dry_run: true, ship_to: "NO" }));
      assert.equal(agent.status, 200);
      const agentQuote = await agent.json();
      assert.deepEqual(agentQuote.shipping_countries, ["NO"]);
      assert.equal(agentQuote.total_before_tax_cents, 3000 + 1599);

      // Asked plainly, both are the usual US and Canada checkout.
      const plain = await (await catalogCheckout(post("https://a-ok.ai/api/catalog/checkout", { items, dry_run: true }))).json();
      assert.deepEqual(plain.shipping_countries, ["US", "CA"]);
      assert.equal(plain.shipping_cents, 999);

      // A closed country, and a slow product to an open one, are refused with the reason.
      const closed = await quietly(() => agentCheckout(post("https://a-ok.ai/api/acp/checkout", { cart: { items }, dry_run: true, ship_to: "DE" })));
      assert.equal(closed.status, 400);
      assert.match((await closed.json()).error, /We can't ship to Germany yet/);
      const slow = await catalogCheckout(
        post("https://a-ok.ai/api/catalog/checkout", { items: [line("a-ok-blueprint-sweatshirt", "Team Royal")], dry_run: true, ship_to: "NO" })
      );
      assert.equal(slow.status, 400);
      const reason = (await slow.json()).error as string;
      assert.match(reason, /Blueprint.*can't go there/i);
      // Most of what Europe turns away can't go to Canada either, so the note doesn't point there.
      assert.match(reason, /Remove it, or choose another place to ship to\.$/);
    }),
    { automatic: true }
  );
});

const address = (country: string) => ({
  name: "Test Buyer",
  address: { line1: "1 Test St", city: "Testville", state: "TS", postal_code: "0150", country },
});

function mppLine(handle: string, color: string, quantity = 1) {
  return { handle, variantId: line(handle, color).variantId, quantity, size: "M" };
}

test("the agent payment route charges an open country's shipping, and refuses what can't go there", async () => {
  const saved = { key: process.env.STRIPE_SECRET_KEY, net: process.env.STRIPE_NETWORK_ID };
  process.env.STRIPE_SECRET_KEY = "sk_test_europe";
  process.env.STRIPE_NETWORK_ID = "net_europe";
  try {
    await withOpen(["NO", "GB"], () =>
      quietly(async () => {
        const buy = async (body: unknown) => {
          const response = await mppPurchase(post("https://a-ok.ai/api/mpp/purchase", body));
          return { status: response.status, body: await response.json() };
        };
        const norway = await buy({ items: [mppLine("a-ok-sovereign-tee", "Red")], shipping: address("NO") });
        assert.equal(norway.status, 402);
        assert.equal(norway.body.amount, 3000 + 1599);

        // A European address needs no state or province; a US one still does, and a closed country's address
        // gets the same answer as before.
        const noState = (country: string) => {
          const { state: _unused, ...rest } = address(country).address;
          return { name: "Test Buyer", address: rest };
        };
        await withOpen([], async () => {
          const before = await buy({ items: [mppLine("a-ok-sovereign-tee", "Red")], shipping: noState("GB") });
          assert.equal(before.status, 400);
          assert.doesNotMatch(JSON.stringify(before.body), /US and CA/);
        });
        assert.equal((await buy({ items: [mppLine("a-ok-sovereign-tee", "Red")], shipping: noState("NO") })).status, 402);
        assert.equal((await buy({ items: [mppLine("a-ok-sovereign-tee", "Red")], shipping: noState("US") })).status, 400);

        const twoToUk = await buy({ items: [mppLine("a-ok-sovereign-tee", "Red", 2)], shipping: address("GB") });
        assert.equal(twoToUk.status, 402);
        assert.equal(twoToUk.body.amount, 6000, "free from $50 to the UK");

        const oneToUk = await buy({ items: [mppLine("a-ok-sovereign-tee", "Red")], shipping: address("GB") });
        assert.equal(oneToUk.body.amount, 3999);

        // Natural is too slow for Canada but made in Europe.
        const natural = await buy({ items: [mppLine("a-ok-all-angles-tee", "Natural")], shipping: address("NO") });
        assert.equal(natural.status, 402);

        const slow = await buy({ items: [mppLine("a-ok-blueprint-sweatshirt", "Team Royal")], shipping: address("NO") });
        assert.equal(slow.status, 400);
        assert.match(slow.body.error, /delivery to Norway within two weeks for A-OK Blueprint Sweatshirt in Team Royal/);

        const closed = await buy({ items: [mppLine("a-ok-sovereign-tee", "Red")], shipping: address("DE") });
        assert.equal(closed.status, 400);
        assert.equal(closed.body.error, "We only ship to US, CA, GB, and NO");

        // The US and Canada as before.
        const us = await buy({ items: [mppLine("a-ok-sovereign-tee", "Red")], shipping: address("US") });
        assert.equal(us.body.amount, 3999);
        const slowToCanada = await buy({ items: [mppLine("a-ok-all-angles-tee", "Natural")], shipping: address("CA") });
        assert.equal(slowToCanada.status, 400);
      }),
      { automatic: true }
    );
  } finally {
    if (saved.key === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = saved.key;
    if (saved.net === undefined) delete process.env.STRIPE_NETWORK_ID;
    else process.env.STRIPE_NETWORK_ID = saved.net;
  }
});

test("the agent payment route reads a country only as an exact two-letter code, never its first two letters", async () => {
  const saved = { key: process.env.STRIPE_SECRET_KEY, net: process.env.STRIPE_NETWORK_ID };
  process.env.STRIPE_SECRET_KEY = "sk_test_europe";
  process.env.STRIPE_NETWORK_ID = "net_europe";
  const buy = async (country: unknown) => {
    const shipping = { ...address("US"), address: { ...address("US").address, country } };
    const response = await mppPurchase(post("https://a-ok.ai/api/mpp/purchase", { items: [mppLine("a-ok-sovereign-tee", "Red")], shipping }));
    return { status: response.status, body: await response.json() };
  };
  try {
    await quietly(async () => {
      // The US and Canada, every European setting off: "Canada" used to pass as CA by luck, and "Cambodia" as CA too.
      await withOpen([], async () => {
        for (const country of ["Canada", "Cambodia", "United States", "U.S.A.", "C A", "MEX", "USAA", 12, ["US"]]) {
          const refused = await buy(country);
          assert.equal(refused.status, 400, String(country));
          assert.equal(refused.body.error, "`shipping.address.country` must be a two-letter country code, not a name: US or CA");
        }
        // Two-letter codes, and the three-letter codes of the countries we ship to (USA, CAN), as agents send.
        for (const country of ["US", " us ", "ca", "CA", "USA", " usa ", "CAN", "can"]) {
          const taken = await buy(country);
          assert.equal(taken.status, 402, String(country));
          assert.equal(taken.body.amount, 3999, String(country));
        }
        // A real code we don't ship to gets the usual answer.
        assert.equal((await buy("MX")).body.error, "We only ship to US and CA");
        // A closed European country's three-letter code too: it is read, then refused as closed.
        assert.equal((await buy("NOR")).body.error, "We only ship to US and CA");
        assert.equal((await buy("GBR")).body.error, "We only ship to US and CA");
        // No country at all is the address rule, as before.
        assert.equal((await buy(undefined)).status, 400);
      });

      // Norway and the UK open: a Belfast address written "Northern Ireland" was charged as Norway.
      await withOpen(
        ["NO", "GB"],
        async () => {
          for (const country of ["Northern Ireland", "North Macedonia", "Norway", "Great Britain", "NORW", "NO."]) {
            const refused = await buy(country);
            assert.equal(refused.status, 400, String(country));
            assert.equal(
              refused.body.error,
              "`shipping.address.country` must be a two-letter country code, not a name: US, CA, GB or NO"
            );
          }
          assert.equal((await buy("no")).body.amount, 3000 + 1599);
          // "UK" is what people type; it means GB, as ship_to reads it.
          assert.equal((await buy("uk")).body.amount, 3999);
          assert.equal((await buy("GB")).body.amount, 3999);
          // Their three-letter codes, now that they are open.
          assert.equal((await buy("NOR")).body.amount, 3000 + 1599);
          assert.equal((await buy("gbr")).body.amount, 3999);
        },
        { automatic: true }
      );

      // Germany open: "Denmark" was read as DE.
      await withOpen(["DE"], async () => {
        for (const country of ["Denmark", "Deutschland"]) {
          assert.equal((await buy(country)).status, 400, country);
        }
        assert.equal((await buy("DK")).body.error, "We only ship to US, CA, and DE");
        assert.equal((await buy("de")).status, 402);
        assert.equal((await buy("DEU")).status, 402);
        // Denmark's own three-letter code is no country we ship to.
        assert.equal((await buy("DNK")).status, 400);
      });
    });
  } finally {
    if (saved.key === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = saved.key;
    if (saved.net === undefined) delete process.env.STRIPE_NETWORK_ID;
    else process.env.STRIPE_NETWORK_ID = saved.net;
  }
});

// ---------------------------------------------------------------------------------------------
// Delivery lines after the order: the thank-you page and the agent buyer's email

test("the thank-you page reads a Norway order's own time", async () => {
  const session = {
    id: "cs_live_e1U2r3O4p5E6n7O8r9W0a1Y2o3R4d5E6r7T8e9S0t1",
    status: "complete",
    payment_status: "paid",
    currency: "usd",
    amount_subtotal: 3000,
    amount_total: 4599,
    total_details: { amount_shipping: 1599, amount_tax: 0 },
    shipping_address_collection: { allowed_countries: ["NO"] },
    payment_intent: {
      id: "pi_3QeuropeDEFghiJKLmnoPQRs",
      status: "succeeded",
      latest_charge: { id: "ch_1", object: "charge", refunded: false, amount_refunded: 0, amount: 4599 },
    },
  };
  const stripe = {
    checkout: {
      sessions: {
        retrieve: async () => session,
        listLineItems: async () => ({ data: [], has_more: false }),
      },
    },
  } as unknown as Parameters<typeof loadOrderSummary>[0];
  const order = await loadOrderSummary(stripe, "cs_live_e1U2r3O4p5E6n7O8r9W0a1Y2o3R4d5E6r7T8e9S0t1");
  assert.ok(order);
  assert.deepEqual(order.shipsTo, ["NO"]);

  const fetcher = async () => new Response(JSON.stringify({ order: { shipsTo: ["NO"] } }), { status: 200 });
  assert.deepEqual(await fetchOrderShipsTo("cs_live_e1U2r3O4p5E6n7O8r9W0a1Y2o3R4d5E6r7T8e9S0t1", fetcher), ["NO"]);
  assert.match(thankYouDeliverySteps(undefined, ["NO"]).join(" "), /7-10 business days in Norway/);
});

describe("the email to an agent buyer in Norway", () => {
  const WEBHOOK_SECRET = "whsec_test_europe";
  const savedEnv = { ...process.env };
  const savedFetch = globalThis.fetch;
  let emails: Array<{ to: unknown; text: string; html: string }>;

  beforeEach(() => {
    process.env.STRIPE_SECRET_KEY = "sk_test_europe";
    standInPayment();
    process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET;
    process.env.RESEND_API_KEY = "re_test_europe";
    process.env.ORDER_NOTIFICATION_EMAIL = "owner@example.com";
    process.env.NEXT_PUBLIC_SHIP_TO_NORWAY = "true";
    delete process.env.STRIPE_WEBHOOK_SECRET_1;
    delete process.env.STRIPE_WEBHOOK_SECRET_2;
    delete process.env.REDIS_URL;
    delete process.env.PRINTFUL_API_TOKEN;
    emails = [];
    globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
      assert.equal(String(url), "https://api.resend.com/emails", "only Resend should be called");
      emails.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ id: "email_1" }), { status: 200 });
    }) as typeof fetch;
  });

  afterEach(() => {
    process.env = { ...savedEnv };
    globalThis.fetch = savedFetch;
  });

  it("names Norway's delivery time, not the US or Canada's", async () => {
    const paymentIntent = {
      id: "pi_europe_1",
      object: "payment_intent",
      amount: 4599,
      created: Math.floor(Date.now() / 1000),
      livemode: false,
      receipt_email: "buyer@example.com",
      metadata: {
        source: "mpp-agent",
        agentId: "test-agent",
        customerEmail: "buyer@example.com",
        items: JSON.stringify([{ handle: "a-ok-sovereign-tee", variantId: line("a-ok-sovereign-tee", "Red").variantId, quantity: 1, size: "M" }]),
      },
      shipping: {
        name: "Test Buyer",
        phone: null,
        address: { line1: "1 Test Street", line2: null, city: "Oslo", state: "Oslo", postal_code: "0150", country: "NO" },
      },
    };
    const payload = JSON.stringify({
      id: "evt_europe_1",
      object: "event",
      type: "payment_intent.succeeded",
      created: Math.floor(Date.now() / 1000),
      data: { object: paidAtStripe(paymentIntent) },
    });
    const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
    const request = new NextRequest("https://a-ok.ai/api/stripe/webhook", {
      method: "POST",
      body: payload,
      headers: { "stripe-signature": signature, "content-type": "application/json" },
    });

    const { POST } = await import("../app/api/stripe/webhook/route");
    await quietly(async () => assert.equal((await POST(request)).status, 200));

    const buyer = emails.find((email) => email.to === "buyer@example.com");
    assert.ok(buyer, "the buyer gets a confirmation");
    assert.match(buyer.text, /about 7-10 business days in Norway\. In all, allow up to 12 business days in Norway\./);
    assert.doesNotMatch(buyer.text, /Canada|the US/);
    assert.match(buyer.html, /7-10 business days in Norway/);
  });
});

// ---------------------------------------------------------------------------------------------
// What agents and pages are told

test("with Norway on, the agent guides say which pieces go there, at what charge, and how to ask", async () => {
  await withOpen(["NO"], () => {
    const tee = buildProductMarkdown("a-ok-sovereign-tee") ?? "";
    assert.match(tee, /- Also ships to Norway, in every color: send `"ship_to":"NO"` at checkout\. Shipping \$15\.99 on every order\./);
    assert.match(tee, /allow up to 12 business days in Norway/);
    const slowGuide = buildProductMarkdown("a-ok-blueprint-sweatshirt") ?? "";
    assert.ok(slowGuide.length > 0);
    assert.doesNotMatch(slowGuide, /Norway/);

    const llms = buildLlmsTxt();
    assert.match(llms, /orders ship to the US and Canada, and most tees and hoodies to Norway too/);
    assert.match(llms, /We ship to the US and Canada, and most tees and hoodies to Norway\./);
    assert.match(llms, /\*\*Shipping to Norway\.\*\*.*"ship_to":"NO".*Norway \$15\.99 on every order/);
    assert.doesNotMatch(llms, /Canada only/);

    const line = agentsShippingLine();
    assert.match(line, /^We ship to the US and Canada, and a few pieces/);
    assert.match(line, /a few pieces not to Canada: their pages say so\./);
    assert.match(line, / Norway: shipping \$15\.99 on every order\. Allow up to 12 business days\. In the cart, pick the country/);
    assert.doesNotMatch(line, /US addresses only/);

    // "US only" means "not Canada": once a country is open, a page never says it beside "Also ships to".
    const forAmerica = buildProductMarkdown("a-ok-for-america") ?? "";
    assert.match(forAmerica, /but Dark Chocolate ships to the US, not Canada,/);
    assert.match(forAmerica, /- Also ships to Norway/);
    assert.doesNotMatch(forAmerica, /US only/);
    assert.equal(giftGuideShippingNote(getProductByHandle("a-ok-for-america")!), "Dark Chocolate ships to the US, not Canada.");
    assert.match(teamShippingLine(), /Norway: shipping \$15\.99 on every order\. Allow up to 12 business days\./);

    const countryOf = (detail: { shippingDestination: { addressCountry: string }[] }) => detail.shippingDestination[0].addressCountry;
    // Every colour and size of the tee goes to Norway, at its rate, and its return policy names Norway.
    const offers = productJsonLdOffers(buildProductJsonLd(getProductByHandle("a-ok-sovereign-tee")!));
    assert.ok(offers.length > 0);
    for (const offer of offers) {
      const norway = offer.shippingDetails.filter((detail) => countryOf(detail) === "NO");
      assert.equal(norway.length, 1);
      assert.equal(norway[0].shippingRate.value, "15.99");
      // Some sizes ship to the US, not Canada (Red XS: US_ONLY_SIZES, app/lib/us-only.ts); every other one goes to both.
      const chosen = new URL(offer.url).searchParams;
      const home = isUsOnly("a-ok-sovereign-tee", chosen.get("color"), chosen.get("size")) ? ["US"] : ["US", "CA"];
      if (offer.url.endsWith("color=Red&size=XS")) assert.deepEqual(home, ["US"]);
      assert.deepEqual(offer.hasMerchantReturnPolicy.applicableCountry, [...home, "NO"]);
    }
    const slow = productJsonLdOffers(buildProductJsonLd(getProductByHandle("a-ok-blueprint-sweatshirt")!));
    assert.ok(slow.every((offer) => offer.shippingDetails.every((detail) => countryOf(detail) !== "NO")));
  }, { automatic: true });
});

test("with Norway on, the visitor answer and the checkout label count Norway as a place we ship", async () => {
  await withOpen(["NO"], async () => {
    const response = visitorCountry(new NextRequest("https://a-ok.ai/api/visitor-country", { headers: { "x-vercel-ip-country": "NO" } }));
    const body = await response.json();
    assert.equal(body.ships_to_country, true);
    assert.deepEqual(body.shipping_countries, ["US", "CA", "NO"]);
    assert.equal(buildCheckoutLabels({ channel: "site", country: "NO" }).ships_to_visitor_country, "yes");
    assert.equal(buildCheckoutLabels({ channel: "site", country: "DE" }).ships_to_visitor_country, "no");
  }, { automatic: true });
});

test("a product's open countries follow its color", async () => {
  await withOpen(["NO", "GB"], () => {
    assert.deepEqual(europeCountriesFor("a-ok-sovereign-tee", "Red"), ["GB", "NO"]);
    assert.deepEqual(europeCountriesFor("a-ok-operator-turnaround-hoodie", "Khaki Green"), []);
    assert.deepEqual(europeCountriesFor("a-ok-sovereign-tee", null), []);
  }, { automatic: true });
});
