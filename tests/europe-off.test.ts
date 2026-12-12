import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { EUROPE, EUROPE_COUNTRIES, openEuropeCountries, parseShipTo } from "@/app/lib/europe";
import { shopOutputs } from "./support/shop-outputs";
import { POST as catalogCheckout } from "@/app/api/catalog/checkout/route";

/*
 * With every European setting off (the default), nothing changes for any shopper or agent.
 *
 * tests/fixtures/shop-outputs-before-europe.json holds a fingerprint of 548 outputs, taken from main
 * before the Europe settings existed: the dry-run quote and the exact Stripe session for every product
 * in every color on sale, mixed carts, the store and agent checkout routes (asked plainly, and asked
 * for Norway), the agent payment route's answers for US, Canadian, Norwegian, British and German
 * addresses, the visitor-country answer, every agent guide and product search data, and every delivery
 * line. Each must still be exactly the same.
 *
 * Refreshed once since, for a change of its own: the 184 Stripe sessions now carry each line's photo
 * and no longer ask for a phone number (tests/phone-purchase.test.ts). With those two put back, every
 * session matched the first fingerprints exactly; nothing else changed.
 *
 * Refreshed again when the Multithreaded tee and hoodie's text was corrected to describe the chip and
 * network-node print they carry: only those two products' agent guide and search data changed.
 *
 * Refreshed again when the Recursive Monk Hoodie and March of the Agents Tee names moved out of
 * capitals: only those two products' quotes, Stripe sessions, agent guide and search data, and
 * llms.txt (which lists every name), changed. 13 values; nothing else.
 *
 * Refreshed again when seven more names moved out of capitals (Hallucinated Keystrokes, 2034
 * Prophecy, Day 2 Monkey, Ape-ocalypse Drip, Mixture of Apes, Hallucination Club v0.0 and v1.0):
 * only those seven products' quotes, Stripe sessions, agent guide and search data, and llms.txt
 * changed. 59 values; with the old names put back, none.
 *
 * Refreshed again when twelve photo descriptions of five of those products moved out of capitals
 * too: only those five products' agent guides changed. 5 values; with the old wording put back, none.
 *
 * Refreshed again, later, when 43 photo descriptions on 16 products came to name the design, the
 * garment and the photo's colour, for image search (tests/photo-alt-text.test.ts): only those 16
 * products' agent guides, which list each photo with its description, changed. 16 values; nothing else.
 *
 * Refreshed again when eight products' descriptions dropped lines that broke the brand rules (company
 * and product names, banana jokes, hype): only those eight products' agent guides and search data
 * changed. 16 values; nothing else.
 *
 * Refreshed again when the six all-over prints were archived (taken off sale): their 24 values (quote,
 * Stripe session, agent guide and search data for each) left, the all-over sample cart's quote, session and
 * four route answers now say it is no longer available, and llms.txt (which lists every name) changed.
 * 7 values changed, 24 left; nothing else.
 *
 * Refreshed again when the Mixture of Apes tee was linked to Printful in every colour and size: each
 * of its Stripe sessions now carries the line's Printful SKU, its Gray quote and session start at S
 * (Printful's Asphalt, used for Gray, has no XS, so Gray XS is off sale), its agent guide lists each
 * size, and its Yellow and Red (6-9 business days to Canada on the Bella + Canvas 3001) now ship to
 * Canada too, so their quotes, sessions, agent guide and search data say so. Gray and Green stay US
 * only. 9 values; nothing else, and no price.
 *
 * Refreshed again when the Mixture of Apes tee's Gray (Printful's Asphalt, 5-8 business days to
 * Canada) opened to Canada: its Gray quote and Stripe session now allow Canada, and its agent guide
 * names only Green (Sage, 10-12) as US only. 3 values; nothing else, and no price.
 *
 * Grown since for the A-OK cap: its 8 outputs (quote, session, guide and product data) are added,
 * and the three agent pages that list products, or use the newest as an example, are refreshed.
 * Every other output still matches.
 *
 * Refreshed again when the Baby Ape tee was linked to Printful: its White XS went off sale, as on
 * every other Bella + Canvas 3001 White tee, and its lines now carry Printful SKUs. Only its White
 * quote, its two Stripe sessions and its agent guide changed. 4 values; nothing else.
 *
 * Refreshed again when the Baby Ape tee's White (Bella + Canvas 3001 White, 6-9 business days to
 * Canada) opened to Canada: its White quote and Stripe session now allow Canada, and its agent guide
 * and search data name only Natural (10-12) as US only. 4 values; nothing else.
 *
 * Refreshed again when two artwork photo descriptions were corrected to say only what the drawings
 * show (Mixture of Apes: caps and glasses, no headphones; Recursive Monk: no count of apes): only
 * those two products' agent guides changed. 2 values; with the old wording put back, none.
 *
 * Refreshed again when llms.txt began to list only fair-made products (isFairMade, app/lib/fair-made.ts),
 * as the topic pages do: it dropped the five on sale whose garment maker is on no labour list (the two
 * Cotton Heritage sweatshirts, Hallucinated Keystrokes, Ape-ocalypse Drip and 2034 Prophecy). Only
 * llms.txt changed. 1 value; nothing else.
 *
 * Refreshed again when llms.txt began to give each product's sizes on sale, US-only colors and web
 * page, the garment makers, the delivery, shipping and express lines the shipping page states, and
 * links to the catalog feeds and the press page (tests/llms-txt.test.ts). Only llms.txt changed.
 * 1 value; nothing else.
 *
 * Refreshed again when the delivery wording stopped saying every piece is printed, since the cap is
 * embroidered: "Made to order" above Stripe's Pay button and in the order email, "made for your order"
 * and "printing or embroidery included" in the delivery lines. Only the 180 Stripe sessions, the 24
 * delivery lines, the agents delivery lines and the agents guide changed. 206 values; no price, quote
 * or product text.
 *
 * Refreshed again when the agents guide's opening line said the shop's pieces are "made when it's
 * ordered", not "printed", since the cap is embroidered. Only the agents guide changed. 1 value;
 * nothing else.
 *
 * Refreshed again when checkout began offering paid express to US addresses beside standard shipping
 * (app/lib/shipping.ts): each Stripe session whose items all have a Printful delivery time on record,
 * bar the cap (Printful has no express for it), now carries the express rate, the optional phone field
 * and the express time above the Pay button. Only those 167 Stripe sessions changed; the sessions of
 * the cap and of the three products with no delivery time on record, and every quote, page, guide and
 * delivery line, are as before.
 *
 * Refreshed again when express moved into the cart (a tick box that opens a checkout for US addresses
 * only, with Stripe's required phone field): a checkout without it offers standard shipping alone, as
 * before express. The same 167 Stripe sessions changed, each back to its fingerprint from before
 * express exactly; nothing else.
 *
 * Refreshed again when each product's search data gave every shipping option one country and a
 * delivery time (handling and transit days from app/lib/delivery-time.ts), with a US express option
 * where checkout offers it (tests/product-search-data.test.ts): only the 53 search data values
 * changed; every quote, Stripe session, guide, page and delivery line is as before.
 *
 * Refreshed again when every checkout began to carry the shop's name, badge and colours for Stripe's
 * payment page (app/lib/checkout-branding.ts, tests/checkout-branding.test.ts): only the 180 Stripe
 * sessions that open changed (the archived all-over cart opens none). With the branding taken off,
 * every output matched the fingerprints before it exactly; nothing else changed.
 *
 * Grown since for the three long-sleeve tees (Long Context, Long-Running and Deepfake on the Bella + Canvas
 * 3501): their 32 outputs (a quote and Stripe session per colour, a guide and product data each) are added,
 * and the three agent pages that list products are refreshed. With main's catalog and this change's code,
 * every output matched; nothing else changed.
 *
 * Refreshed again when Long-Running's long sleeve dropped White (its cream art vanishes on a white shirt):
 * its White quote and Stripe session are gone, and its guide, product data, llms.txt and index.md now
 * say 3 colours. 6 values; nothing else.
 *
 * Refreshed when the long-sleeve change was brought up to date with main after express shipping: only
 * its own 30 tee outputs and the three agent pages were taken afresh. Their quotes, guides and product
 * data were unchanged; their Stripe sessions and the agents guide now carry main's "made to order"
 * wording. Every other value is main's, unchanged.
 *
 * Refreshed when the long-sleeve change was brought up to date with main after the search data change:
 * only the search data of its own three long-sleeve tees was taken afresh, and in each only the
 * shipping options changed, as on every other product. 3 values; nothing else.
 */

const SETTINGS = EUROPE_COUNTRIES.map((country) => EUROPE[country].setting);

async function withSettings<T>(value: string | undefined, run: () => Promise<T>): Promise<T> {
  const saved = SETTINGS.map((name) => process.env[name]);
  for (const name of SETTINGS) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  try {
    return await run();
  } finally {
    SETTINGS.forEach((name, i) => {
      if (saved[i] === undefined) delete process.env[name];
      else process.env[name] = saved[i];
    });
  }
}

const before: Record<string, string> = JSON.parse(readFileSync("tests/fixtures/shop-outputs-before-europe.json", "utf8"));

const quietly = async <T>(run: () => Promise<T>) => {
  const log = console.log;
  const warn = console.warn;
  console.log = () => {};
  console.warn = () => {};
  try {
    return await run();
  } finally {
    console.log = log;
    console.warn = warn;
  }
};

for (const [label, value] of [
  ["unset", undefined],
  ["set to false", "false"],
  ["empty", ""],
  ["set to yes, which isn't true", "yes"],
] as const) {
  test(`with every European setting ${label}, all ${Object.keys(before).length} outputs are exactly as before`, async () => {
    await withSettings(value, async () => {
      assert.deepEqual(openEuropeCountries(), []);
      const now = await quietly(() => shopOutputs());
      assert.deepEqual(Object.keys(now).sort(), Object.keys(before).sort());
      const changed = Object.keys(before).filter((key) => now[key] !== before[key]);
      assert.deepEqual(changed, [], `changed: ${changed.join(", ")}`);
    });
  });
}

test("while every setting is off, ship_to is ignored, whatever it says", async () => {
  await withSettings(undefined, async () => {
    for (const value of ["NO", "GB", "UK", "DE", "NL", "FR", "US", "", 42, null]) {
      assert.deepEqual(parseShipTo(value), {}, String(value));
    }
    // A shopper's checkout asking for Norway gets the usual US and Canada checkout, as before.
    const saved = process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_SECRET_KEY;
    try {
      const { getProductByHandle } = await import("@/app/lib/catalog");
      const tee = getProductByHandle("a-ok-sovereign-tee")!;
      const variant = tee.variants.edges.map((e) => e.node).find((n) => n.availableForSale)!;
      const response = await catalogCheckout(
        new NextRequest("https://a-ok.ai/api/catalog/checkout", {
          method: "POST",
          headers: { "content-type": "application/json", "x-vercel-ip-country": "NO" },
          body: JSON.stringify({ items: [{ variantId: variant.id, quantity: 1, size: "M", color: "Red" }], dry_run: true, ship_to: "NO" }),
        })
      );
      assert.equal(response.status, 200);
      const quote = await response.json();
      assert.deepEqual(quote.shipping_countries, ["US", "CA"]);
      assert.equal(quote.shipping_cents, 999);
      assert.equal(quote.ships_to_visitor_country, false);
    } finally {
      if (saved !== undefined) process.env.STRIPE_SECRET_KEY = saved;
    }
  });
});

test("the cart offers no Ship to choice and looks nothing up while every country is closed", () => {
  const cart = readFileSync("app/components/cart/CartDrawer.tsx", "utf8");
  // The choice shows only with an open country, outside the monthly deal; the visitor lookup waits for one too.
  assert.ok(cart.includes("const offerEurope = EUROPE_OPEN.length > 0 && !isMonthlyDeals;"));
  assert.ok(cart.includes("if (EUROPE_OPEN.length === 0) return;"));
  assert.ok(cart.includes("{offerEurope && ("));
  // The request body gains ship_to only for a chosen European country.
  assert.ok(cart.includes("...(destination ? { ship_to: destination } : {}),"));
  // The browser agent tool takes ship_to only once a country is open.
  const tools = readFileSync("app/components/WebMcpTools.tsx", "utf8");
  assert.ok(tools.includes("...(europe.length > 0 && {"));
  assert.ok(tools.includes('...(europe.length > 0 && typeof ship_to === "string" ? { ship_to } : {}),'));
});
