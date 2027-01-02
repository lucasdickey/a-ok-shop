import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NextRequest } from "next/server";
import type Stripe from "stripe";
import { getAllProducts, type SimpleProduct } from "@/app/lib/catalog";
import { designOf } from "@/app/lib/catalog";
import { colorsOf, isPickable } from "@/app/lib/goes-with";
import { loadPaidOrderLines } from "@/app/lib/gift-card";
import { MONTHLY_DEAL, monthlyDealVariantId } from "@/app/lib/monthly-deal";
import { MAX_ORDER_PICKS, MIN_ORDER_PICKS, orderedProducts, pickForOrder } from "@/app/lib/order-picks";
import { isUsOnly } from "@/app/lib/us-only";
import { pickColor, pickImage, pickPageHref, type GoesWithCard } from "@/app/lib/goes-with-card";

/*
 * "Goes with" picks on the thank-you pages (app/components/OrderPicks.tsx, app/api/order-picks,
 * app/lib/order-picks.ts). These checks hold them to: two to four picks that suit what was bought,
 * none of them already in the order; none a buyer outside the US can't get within two weeks; open
 * only for a paid order, by the same check as the gift card; and nothing about the order (its
 * reference, the session id) in a pick's link, the click event or the answer from the server.
 */

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

const catalog = getAllProducts();
const byHandle = (handle: string): SimpleProduct => {
  const product = catalog.find((p) => p.handle === handle);
  assert.ok(product, `${handle} is in the catalog`);
  return product;
};
const firstVariant = (product: SimpleProduct) => product.variants.edges[0].node;

const SESSION_ID = "cs_live_a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0";

function lineItem(metadata: Record<string, string>): Stripe.LineItem {
  return {
    id: `li_${Math.random().toString(36).slice(2)}`,
    object: "item",
    quantity: 1,
    price: { product: { id: "prod_x", deleted: undefined, metadata } },
  } as unknown as Stripe.LineItem;
}

function fakeStripe(session: Partial<Stripe.Checkout.Session>, lines: Stripe.LineItem[]) {
  const missing = () => Object.assign(new Error("No such object"), { code: "resource_missing", statusCode: 404 });
  return {
    checkout: {
      sessions: {
        retrieve: async (id: string) => {
          if (id === session.id) return session as Stripe.Checkout.Session;
          throw missing();
        },
        listLineItems: async () => ({ data: lines, has_more: false }),
      },
    },
    paymentIntents: {
      retrieve: async () => {
        throw missing();
      },
    },
  };
}

const paid = (country: string | null): Partial<Stripe.Checkout.Session> =>
  ({
    id: SESSION_ID,
    status: "complete",
    payment_status: "paid",
    collected_information: country ? { shipping_details: { name: "x", address: { country } } } : null,
  }) as unknown as Partial<Stripe.Checkout.Session>;

test("a paid order's lines and shipping country come back; unpaid, refunded and unknown orders get nothing", async () => {
  const tee = byHandle("a-ok-drift-tee");
  const lines = [lineItem({ variantId: firstVariant(tee).id, color: "Black" })];

  const order = await loadPaidOrderLines(fakeStripe(paid("CA"), lines), SESSION_ID);
  assert.deepEqual(order, { lines: [{ variantId: firstVariant(tee).id, color: "Black", quantity: 1 }], country: "CA" });
  assert.equal((await loadPaidOrderLines(fakeStripe(paid(null), lines), SESSION_ID))?.country, null);

  const unpaid = { ...paid("US"), payment_status: "unpaid" } as Partial<Stripe.Checkout.Session>;
  assert.equal(await loadPaidOrderLines(fakeStripe(unpaid, lines), SESSION_ID), null);
  const refunded = {
    ...paid("US"),
    payment_intent: { status: "succeeded", latest_charge: { refunded: true, amount: 3000, amount_refunded: 3000 } },
  } as unknown as Partial<Stripe.Checkout.Session>;
  assert.equal(await loadPaidOrderLines(fakeStripe(refunded, lines), SESSION_ID), null);
  assert.equal(await loadPaidOrderLines(fakeStripe(paid("US"), lines), "cs_live_unknownUnknownUnknown1234"), null);
  assert.equal(await loadPaidOrderLines(fakeStripe(paid("US"), lines), "12345"), null);
});

test("an order's products are found from its catalog variants, once each; the monthly deal counts as its catalog twin", () => {
  const tee = byHandle("a-ok-drift-tee");
  const hoodie = byHandle("a-ok-drift-hoodie");
  const bought = orderedProducts([
    { variantId: firstVariant(tee).id, quantity: 1 },
    { variantId: tee.variants.edges[1]?.node.id ?? firstVariant(tee).id, quantity: 2 },
    { variantId: "", handle: hoodie.handle, quantity: 1 },
    { variantId: "gid://nothing/0", quantity: 1 },
  ]);
  assert.deepEqual(bought.map((p) => p.handle), ["a-ok-drift-tee", "a-ok-drift-hoodie"]);

  const deal = orderedProducts([{ variantId: monthlyDealVariantId("M", "Navy"), color: "Navy", quantity: 1 }]);
  assert.equal(deal.length, 1);
  assert.equal(designOf(deal[0]), designOf(MONTHLY_DEAL), "the deal maps to the catalog product with its design");
  assert.equal(pickForOrder(deal, "US").length >= MIN_ORDER_PICKS, true, "a monthly deal order gets picks too");
});

test("every order gets two to four picks, or none, and never something already in it", () => {
  for (const product of catalog.filter(isPickable)) {
    for (const country of ["US", "CA", null]) {
      const picks = pickForOrder([product], country);
      assert.ok(picks.length === 0 || (picks.length >= MIN_ORDER_PICKS && picks.length <= MAX_ORDER_PICKS), product.handle);
      assert.ok(!picks.some((pick) => pick.handle === product.handle), `${product.handle} picks itself`);
      for (const pick of picks) assert.equal(pick.variants, undefined, "picks are opened, not added, from here");
    }
  }
  assert.deepEqual(pickForOrder([], "US"), []);
});

test("an order shipping outside the US never gets a pick, or a pick's colour, that can't reach it in two weeks", () => {
  // Real cases from the catalog, so this isn't checking nothing: the Hallucinated Keystrokes tee's US picks
  // include the US-only embroidered cap, and the Drift tee's include the Drift hoodie, whose Yellow is US-only. (The
  // Blueprint sweatshirt's included the US-only Fuzzy Spectrum sweatshirt until it was archived, 14 December 2026.)
  // The Self-Replicating and Black Box tees (18 December 2026), the Emergent tee (19 December 2026), the Shape
  // Mismatch tee (20 December 2026) and the Off By One tee (21 December 2026) each tie the cap on colour and win as
  // the newer, so the cap's case is checked on the catalog without them.
  const keystrokes = [byHandle("a-ok-the-typewriter")];
  const newerTees = new Set([
    "a-ok-self-replicating-tee",
    "a-ok-black-box-tee",
    "a-ok-emergent-tee",
    "a-ok-shape-mismatch-tee",
    "a-ok-off-by-one-tee",
  ]);
  const withoutNewerTees = catalog.filter((product) => !newerTees.has(product.handle));
  assert.ok(
    pickForOrder(keystrokes, "US", withoutNewerTees).some((pick) => isUsOnly(pick.handle)),
    "US orders may get US-only picks"
  );
  const drift = [byHandle("a-ok-drift-tee")];
  const driftHoodieUs = pickForOrder(drift, "US").find((pick) => pick.handle === "a-ok-drift-hoodie");
  assert.ok(driftHoodieUs?.colors.includes("Yellow"), "a US order sees every colour");

  for (const country of ["CA", "ca", null]) {
    for (const product of catalog.filter(isPickable)) {
      for (const pick of pickForOrder([product], country)) {
        assert.ok(!isUsOnly(pick.handle), `${pick.handle} is US-only but offered to a ${country} order`);
        for (const color of pick.colors) assert.ok(!isUsOnly(pick.handle, color), `${pick.handle} in ${color}`);
        for (const image of pick.images) {
          assert.ok(!image.color || !isUsOnly(pick.handle, image.color), `${pick.handle} shows a ${image.color} photo`);
        }
      }
    }
    const driftHoodie = pickForOrder(drift, country).find((pick) => pick.handle === "a-ok-drift-hoodie");
    assert.ok(driftHoodie, "the hoodie stays, in the colours that can go");
    assert.ok(!driftHoodie.colors.includes("Yellow"));
    assert.ok(driftHoodie.colors.length > 0);
  }
});

test("a pick's link is its plain product page: no order reference or session id", () => {
  assert.equal(pickPageHref({ handle: "a-ok-drift-hoodie" }, "Black"), "/products/a-ok-drift-hoodie?color=Black");
  assert.equal(pickPageHref({ handle: "a-ok-drift-hoodie" }, undefined), "/products/a-ok-drift-hoodie");
  for (const pick of pickForOrder([byHandle("a-ok-drift-tee")], "US")) {
    for (const color of [undefined, ...pick.colors]) {
      assert.doesNotMatch(pickPageHref(pick, color), /cs_|pi_|session|order|ref/i);
    }
  }
});

test("a pick labelled by colour (\"Also in Black\") shows and links to that colour", () => {
  let labelled = 0;
  for (const country of ["US", "CA", null]) {
    for (const product of catalog.filter(isPickable)) {
      for (const pick of pickForOrder([product], country)) {
        if (pick.reason.kind !== "colour") continue;
        labelled += 1;
        const named = pick.reason.colour;
        const where = `${pick.handle} for ${product.handle} (${country})`;
        assert.ok(pick.colors.includes(named), `${where} is labelled ${named} but not sold in it`);
        // The thank-you block passes no shopper colour; the label alone must decide.
        const color = pickColor(pick, []);
        assert.equal(color, named, where);
        assert.equal(pickPageHref(pick, color), `/products/${encodeURIComponent(pick.handle)}?color=${encodeURIComponent(named)}`);
        if (pick.images.some((image) => image.color === named)) assert.equal(pickImage(pick, color).color, named, where);
      }
    }
  }
  assert.ok(labelled > 0, "no colour-labelled picks to check");
  // A real case: for the Typewriter, Same Vibes But More matches on Beige, which is US-only.
  const typewriter = [byHandle("a-ok-the-typewriter")];
  const vibesUs = pickForOrder(typewriter, "US").find((pick) => pick.handle === "same-vibes-but-more");
  assert.deepEqual(vibesUs?.reason, { kind: "colour", colour: "Beige" });
  const vibesCa = pickForOrder(typewriter, "CA").find((pick) => pick.handle === "same-vibes-but-more");
  assert.ok(vibesCa?.reason.kind === "colour" && vibesCa.reason.colour !== "Beige", "a Canada order is told of Beige");
});

test("a pick labelled by colour names the one that was bought, where it sells in it and ships it", async () => {
  // @types/node 20 doesn't describe mock.module yet (Node 22.3+, --experimental-test-module-mocks).
  const mocks = mock as unknown as { module: (name: string, options: { namedExports: object }) => void };
  let stripe: object;
  mocks.module("@/app/lib/stripe-client", { namedExports: { getStripeClient: () => stripe } });
  mocks.module("@/app/lib/gift-card-limit", { namedExports: { giftCardLookupAllowed: async () => true } });
  const { POST } = await import("@/app/api/order-picks/route");

  let renamed = 0;
  for (const country of ["US", "CA", null]) {
    for (const product of catalog.filter(isPickable)) {
      const before = pickForOrder([product], country);
      for (const bought of colorsOf(product)) {
        stripe = fakeStripe(paid(country), [lineItem({ variantId: firstVariant(product).id, color: bought })]);
        const request = new NextRequest("https://a-ok.ai/api/order-picks", { method: "POST", body: JSON.stringify({ ref: SESSION_ID }) });
        const { picks } = (await (await POST(request)).json()) as { picks: GoesWithCard[] };
        const expected = before.map((pick) => {
          const sends = pick.colors.includes(bought) && (country === "US" || !isUsOnly(pick.handle, bought));
          if (pick.reason.kind !== "colour" || !sends || pick.reason.colour === bought) return pick;
          renamed += 1;
          return { ...pick, reason: { kind: "colour", colour: bought } };
        });
        assert.deepEqual(picks, JSON.parse(JSON.stringify(expected)), `${product.handle} in ${bought} (${country})`);
      }
    }
  }
  assert.ok(renamed > 50, `only ${renamed} picks were renamed`);
});

test("both thank-you pages show the picks for their own order, below the receipt", () => {
  for (const file of ["app/checkout/success/page.tsx", "app/monthly-deals/success/page.tsx"]) {
    const page = read(file);
    assert.match(page, /import OrderPicks from "@\/app\/components\/OrderPicks";/, file);
    assert.match(page, /<OrderPicks orderRef=\{sessionId\} \/>/, file);
  }
});

test("the picks block sends the reference only in a request body, and its event says nothing of the order", () => {
  const block = read("app/components/OrderPicks.tsx");
  assert.match(block, /fetch\('\/api\/order-picks', \{\s*method: 'POST'/);
  assert.match(block, /body: JSON\.stringify\(\{ ref: orderRef \}\)/);
  assert.doesNotMatch(block, /order-picks\?/, "the reference must not go in an address");
  const event = block.slice(block.indexOf("track('goes_with_pick'"), block.indexOf("});", block.indexOf("track('goes_with_pick'")));
  assert.match(event, /placement: 'thank_you'/);
  assert.doesNotMatch(event, /orderRef|sessionId|from:|session|order/i, "the click event carries order data");
  assert.match(block, /href=\{href\}/);
  assert.match(block, /const href = pickPageHref\(pick, color\);/);
});

test("the picks' words stay quiet: no offer, discount, countdown or push", () => {
  const block = read("app/components/OrderPicks.tsx");
  const shown = (block.match(/>([^<>{}]*[A-Za-z][^<>{}]*)</g) ?? []).join(" ");
  assert.match(shown, /Goes with your order/);
  assert.doesNotMatch(shown, /%|off\b|discount|deal|sale|hurry|limited|only \d|left|today|now|don.t miss|last chance|free/i);
  assert.doesNotMatch(block, /setInterval|setTimeout|Date\.now|new Date/, "nothing on the block counts down");
});

test("the server answers with picks alone, never cached, after the shape check and the lookup limit", () => {
  const route = read("app/api/order-picks/route.ts");
  assert.match(route, /export async function POST/);
  assert.doesNotMatch(route, /export async function GET/, "a reference must not be sent in an address");
  assert.match(route, /"Cache-Control": "private, no-store"/);
  assert.match(route, /const picks = pickForOrder\(orderedProducts\(order\.lines\), order\.country\)\.map\(/);
  assert.match(route, /NextResponse\.json\(\{ picks \}, \{ headers: NO_STORE \}\)/);
  assert.doesNotMatch(route, /country:|lines:|customer|shipping_details|amount|email/, "the answer carries order details");
  const shape = route.indexOf("if (!isOrderRef(ref)) return none(400);");
  const limit = route.indexOf("if (!(await giftCardLookupAllowed(request.headers))) return none(429);");
  const lookup = route.indexOf("await loadPaidOrderLines(stripe, ref)");
  assert.ok(shape > 0 && limit > shape && lookup > limit, "the order must be: shape check, limit, Stripe lookup");
});

test("the thank-you pages still send only the site's address as a referrer", async () => {
  const config = createRequire(import.meta.url)(path.join(root, "next.config.js")) as {
    headers: () => Promise<{ source: string; headers: { key: string; value: string }[] }[]>;
  };
  const rules = await config.headers();
  const policies = rules.flatMap((rule) =>
    rule.headers.filter((header) => header.key === "Referrer-Policy").map((header) => [rule.source, header.value])
  );
  assert.deepEqual(policies, [["/:path*", "strict-origin"]], "the referrer rule covers every page");
});
