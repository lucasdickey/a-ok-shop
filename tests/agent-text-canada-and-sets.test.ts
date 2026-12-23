import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { POST as agentCheckout } from "@/app/api/acp/checkout/route";
import { POST as machinePurchase } from "@/app/api/mpp/purchase/route";
import { GET as openapi } from "@/app/openapi.json/route";
import { buildLlmsTxt, buildProductMarkdown, buildTerminalCatalog, describeProduct } from "@/app/lib/agent-docs";
import { buildAgentsGuide } from "@/app/lib/agents-page";
import { getAllProducts, getProductsByCategory, type SimpleProduct } from "@/app/lib/catalog";
import { SET_PERCENT_OFF } from "@/app/lib/sets";
import { machinePaymentSetLine, setKindOf } from "@/app/lib/sets-server";
import { isUsOnly, usOnlySizes } from "@/app/lib/us-only";

/*
 * What the shop's plain-text pages tell an AI assistant about two things it once got wrong for a
 * shopper (22 December 2026): which sizes and colors reach Canada (a Red tee in XS doesn't), and what
 * two tees cost together (two $30 tees are $54, not $60). Each claim is read back out of the text and
 * checked against what the real checkout routes answer to a dry run, for everything on sale.
 */

const products = getAllProducts();
const guide = buildAgentsGuide(new Date("2026-12-22T12:00:00Z"));
/** The three pages that speak for the whole shop, each on one line, so a wrapped sentence reads whole. */
const pages: Record<string, string> = Object.fromEntries(
  Object.entries({ "/agents.md": guide, "/llms.txt": buildLlmsTxt(), "/catalog.txt": buildTerminalCatalog() }).map(
    ([name, text]) => [name, text.replace(/\s+/g, " ")]
  )
);

type Sold = { product: SimpleProduct; color: string; size: string; variantId: string };

/** Every color and size of a garment on sale. */
function sold(product: SimpleProduct): Sold[] {
  const { colors, sizesByColor, variants } = describeProduct(product);
  return colors.flatMap((color) => {
    const forColor = variants.filter((variant) => variant.available && variant.color === color);
    return sizesByColor[color].map((size) => ({
      product,
      color,
      size,
      variantId: (forColor.find((variant) => variant.size === size) ?? forColor[0]).id,
    }));
  });
}
/** What comes in sizes: not the one-size cap, nor a download, which ships nothing. */
const garments = products.filter((product) => sold(product).length > 0);

type Quote = { subtotal_cents: number; shipping_countries: string[] };

/** What a checkout route answers to a dry run, with Stripe's key unset, so nothing can be opened. */
async function dryRun(route: typeof agentCheckout | typeof machinePurchase, body: Record<string, unknown>): Promise<Quote> {
  const saved = process.env.STRIPE_SECRET_KEY;
  const log = console.log;
  delete process.env.STRIPE_SECRET_KEY;
  console.log = () => {};
  try {
    const response = await route(
      new NextRequest("https://a-ok.ai/api", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...body, dry_run: true }),
      })
    );
    const answer = await response.json();
    assert.equal(response.status, 200, JSON.stringify(answer));
    return answer;
  } finally {
    console.log = log;
    if (saved !== undefined) process.env.STRIPE_SECRET_KEY = saved;
  }
}

const names = (list: string) => list.split(/, | and /);

/** The sizes a text says reach Canada only in some colors, each with those colors (none: the US only). */
function sizeClaims(text: string): Map<string, string[]> {
  const claims = new Map<string, string[]>();
  for (const [, size, colors] of Array.from(text.matchAll(/\b[Ss]ize ([A-Z0-9]+) ships to (?:Canada in ([^.;()]+?) only|the US only)/g))) {
    claims.set(size, colors ? names(colors) : []);
  }
  return claims;
}

const shipsToLine = (product: SimpleProduct): string => {
  const line = buildProductMarkdown(product.handle)?.split("\n").find((text) => text.startsWith("- Ships to: "));
  assert.ok(line, `${product.handle}'s page has a "Ships to" line`);
  return line;
};

/** Whether a product page's "Ships to" line says this color and size reaches Canada. */
function saysCanada(line: string, color: string, size: string): boolean {
  if (line.startsWith("- Ships to: the US only")) return false;
  const usOnly = line.match(/, but (.+?) ships? to the US only/);
  if (usOnly && names(usOnly[1]).includes(color)) return false;
  const claimed = sizeClaims(line).get(size);
  return !claimed || claimed.includes(color);
}

test("each product page says Canada for a color and size exactly when checkout ships it there", async () => {
  let keptToUs = 0;
  for (const product of garments) {
    const line = shipsToLine(product);
    for (const { color, size, variantId } of sold(product)) {
      const where = `${product.handle} in ${color}, ${size}: ${line}`;
      assert.equal(saysCanada(line, color, size), !isUsOnly(product.handle, color, size), where);
      if (usOnlySizes(product.handle, color, [size]).length === 0) continue;
      // The pairs the pages once got wrong: ask the checkout itself.
      keptToUs += 1;
      const quote = await dryRun(agentCheckout, { cart: { items: [{ variantId, color, size, quantity: 1 }] } });
      assert.deepEqual(quote.shipping_countries, ["US"], where);
    }
  }
  assert.ok(keptToUs > 0, "some size is kept to the US in a color that otherwise reaches Canada");
});

test("a product page says nothing about sizes when every size goes where its color goes", () => {
  for (const product of garments) {
    const line = shipsToLine(product);
    const short = sold(product).some(({ color, size }) => usOnlySizes(product.handle, color, [size]).length > 0);
    assert.equal(sizeClaims(line).size > 0, short, `${product.handle}: ${line}`);
  }
});

test("the guide, llms.txt and the terminal catalog say which sizes reach Canada in some colors only, truly for all on sale", () => {
  // A color kept to the US in every size (Natural) is named where its product is; the sentence is about the rest.
  const rest = garments.flatMap(sold).filter(({ product, color }) => !isUsOnly(product.handle, color));
  const short = new Set(rest.filter(({ product, color, size }) => isUsOnly(product.handle, color, size)).map(({ size }) => size));
  assert.ok(short.size > 0);
  for (const [name, text] of Object.entries(pages)) {
    const claims = sizeClaims(text);
    assert.deepEqual(Array.from(claims.keys()).sort(), Array.from(short).sort(), name);
    for (const { product, color, size } of rest) {
      const says = !claims.has(size) || claims.get(size)!.includes(color);
      assert.equal(says, !isUsOnly(product.handle, color, size), `${name}: ${product.handle} in ${color}, ${size}`);
    }
  }
});

const line = ({ variantId, color, size }: Sold, quantity: number) => ({ variantId, color, size, quantity });
const cents = (dollars: string) => Math.round(parseFloat(dollars) * 100);
const priceCents = (product: SimpleProduct) => cents(product.priceRange.minVariantPrice.amount);
const setPrice = (full: number) => Math.round((full * (100 - SET_PERCENT_OFF)) / 100);
const first = (product: SimpleProduct) => sold(product)[0];
const tees = getProductsByCategory("t-shirts");
const setTee = tees.find((product) => setKindOf(product) === "tee")!;

test("the guide, llms.txt and the terminal catalog give the price of two tees that checkout charges", async () => {
  for (const [name, text] of Object.entries(pages)) {
    const said = text.match(
      /Two tees in one order \(the same design or two different ones\), or a tee and the cap, cost (\d+)% less each, taken off at checkout: two \$(\d+\.\d\d) tees come to \$(\d+\.\d\d)\./
    );
    assert.ok(said, `${name} says what two tees cost`);
    assert.equal(Number(said[1]), SET_PERCENT_OFF, name);
    const unit = cents(said[2]);
    const tee = tees.find((product) => setKindOf(product) === "tee" && priceCents(product) === unit);
    assert.ok(tee, `${name}: a tee on sale costs $${said[2]}`);
    const two = await dryRun(agentCheckout, { cart: { items: [line(first(tee), 2)] } });
    assert.equal(two.subtotal_cents, cents(said[3]), name);
    assert.match(text, /an item left over, like a third tee, keeps its full price/, name);
    const three = await dryRun(agentCheckout, { cart: { items: [line(first(tee), 3)] } });
    assert.equal(three.subtotal_cents, two.subtotal_cents + unit, name);
  }
});

test("every tee on sale counts toward the price of two, or is named as one that doesn't; the cap counts too", async () => {
  for (const tee of tees) {
    const quote = await dryRun(agentCheckout, { cart: { items: [line(first(tee), 1), line(first(setTee), 1)] } });
    const counts = quote.subtotal_cents === setPrice(priceCents(tee)) + setPrice(priceCents(setTee));
    if (!counts) assert.equal(quote.subtotal_cents, priceCents(tee) + priceCents(setTee), tee.handle);
    for (const [name, text] of Object.entries(pages)) {
      const left = text.match(/These tees don't count: ([^.]+)\./)?.[1].split(", ") ?? [];
      assert.equal(left.includes(tee.title), !counts, `${name}: ${tee.title}`);
    }
  }
  const cap = products.find((product) => setKindOf(product) === "cap");
  const capVariant = cap?.variants.edges.map(({ node }) => node).find((node) => node.availableForSale);
  assert.ok(capVariant, "the cap is on sale");
  const withCap = await dryRun(agentCheckout, {
    cart: { items: [line(first(setTee), 1), { variantId: capVariant.id, quantity: 1 }] },
  });
  assert.equal(withCap.subtotal_cents, setPrice(priceCents(setTee)) + setPrice(cents(capVariant.price.amount)));
});

test("llms.txt says the machine-payment purchase charges two tees in full, as that route does", async () => {
  const { variantId, size } = first(setTee);
  const quote = await dryRun(machinePurchase, {
    items: [{ handle: setTee.handle, variantId, size, quantity: 2 }],
    shipping: {
      name: "Test Buyer",
      address: { line1: "1 Test St", city: "Austin", state: "TX", postal_code: "78701", country: "US" },
    },
  });
  assert.equal(quote.subtotal_cents, 2 * priceCents(setTee));
  assert.match(
    pages["/llms.txt"],
    /in the shop's cart and the ACP checkout; the machine-payment purchase charges every item's full price/
  );
  // /openapi.json and the developers page give both prices in one sentence.
  const said = machinePaymentSetLine()?.match(/two \$(\d+\.\d\d) tees cost \$(\d+\.\d\d), and \$(\d+\.\d\d) in the shop's cart or hosted checkout\.$/);
  assert.ok(said, "the sentence gives both prices");
  const tee = tees.find((product) => setKindOf(product) === "tee" && priceCents(product) === cents(said[1]))!;
  assert.equal(cents(said[2]), 2 * priceCents(tee));
  const hosted = await dryRun(agentCheckout, { cart: { items: [line(first(tee), 2)] } });
  assert.equal(hosted.subtotal_cents, cents(said[3]));
  assert.ok((await openapi().json()).info.description.endsWith(said.input!));
  assert.match(readFileSync(new URL("../app/agents/developers/page.tsx", import.meta.url), "utf8"), /<li>\{setLine\}<\/li>/);
  // The guide leads only to checkouts that take it off.
  assert.doesNotMatch(guide, /mpp/);
});

test("the guide tells an assistant that only reads pages to say so before it starts", () => {
  assert.match(
    guide.split("\n## ")[0],
    /If you can only read pages, you can't open a checkout: say so in your first reply, and see "If you can only read pages" below/
  );
  assert.match(guide, /\n## If you can only read pages\n/);
});

test("the browser tool get_product lists the sizes of a color that don't reach Canada", () => {
  // The tools are in a .tsx file, which the tests can't load: this reads the call, then checks the rule it uses.
  const tools = readFileSync(new URL("../app/components/WebMcpTools.tsx", import.meta.url), "utf8");
  assert.match(tools, /us_only_sizes: usOnlySizes\(product\.handle, c\.name, c\.sizes \?\? product\.sizes\)/);
  assert.deepEqual(usOnlySizes("a-ok-out-of-distribution-tee", "Red", ["XS", "S", "M"]), ["XS"]);
  assert.deepEqual(usOnlySizes("a-ok-out-of-distribution-tee", "Black", ["XS", "S", "M"]), []);
  // Oat ships to the US only in every size: ships_to says so already.
  assert.deepEqual(usOnlySizes("hallucination-club-2026-edition", "Oat", ["XS", "S", "M"]), []);
});
