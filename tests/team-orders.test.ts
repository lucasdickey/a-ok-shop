import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type Stripe from "stripe";
import sitemap from "@/app/sitemap";
import { AGENTS_DELIVERY_LINES } from "@/app/lib/agents-page";
import { designOf, getAllProducts, type SimpleProduct } from "@/app/lib/catalog";
import { buildCheckoutLabels } from "@/app/lib/checkout-labels";
import { christmasOrderByLine, NO_DELIVERY_TIME } from "@/app/lib/christmas-delivery";
import { thankYouDeliverySteps } from "@/app/lib/delivery-time";
import { formatCents } from "@/app/lib/free-shipping";
import { ownerAlertEmail, toOrder } from "@/app/lib/paid-orders";
import { FLAT_SHIPPING_CENTS, FREE_SHIPPING_THRESHOLD_CENTS, SHIPPING_REGION } from "@/app/lib/shipping";
import { CLOTHING_SIZES, getClothingSizes } from "@/app/lib/sizes";
import { SET_PERCENT_OFF } from "@/app/lib/sets";
import { agentSetLine, setKindOf } from "@/app/lib/sets-server";
import { cartLineFor, lineInputs } from "@/app/lib/cart-line";
import { SITE_URL } from "@/app/lib/site";
import {
  IN_SHOP_SOURCE_TAGS,
  SOURCE_TAG_STORAGE_KEY,
  getSourceTag,
  isInShopSourceTag,
  parseSourceTag,
  rememberSourceTag,
  rememberSourceTagIfNone,
  sourceTagFromSearch,
  withSourceTag,
} from "@/app/lib/source-tag";
import { MAX_QUANTITY_PER_ITEM, parseCartItems, priceStoreCart } from "@/app/lib/store-checkout";
import {
  TEAM_DELIVERY_LINES,
  TEAM_LINE_LIMIT,
  TEAM_ORDER_LIMITS,
  TEAM_ORDER_STEPS,
  TEAM_ORDERS_DESCRIPTION,
  TEAM_ORDERS_PATH,
  TEAM_ORDERS_SOURCE_TAG,
  TEAM_ORDERS_TITLE,
  TEAM_PICK_MIN_COLORS,
  TEAM_PICKS,
  sizeRange,
  teamCardColor,
  teamItems,
  teamShippingLine,
  teamSizesLine,
} from "@/app/lib/team-orders";
import { isUsOnly } from "@/app/lib/us-only";

// Team orders (/team-orders): every fact the page states comes from the rule checkout uses, and its
// visit tag reaches the owner's order email without taking a post's credit.

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

const onSale = new Map(getAllProducts().map((product) => [product.handle, product]));

type Variant = SimpleProduct["variants"]["edges"][number]["node"];
const optionOf = (variant: Variant, name: string) =>
  variant.selectedOptions?.find((option) => option.name.toLowerCase() === name)?.value;

/** A variant of `product` in `color` that is on sale, as the product page sends it. */
function variantIn(product: SimpleProduct, color: string): Variant | undefined {
  const variants = product.variants.edges.map((edge) => edge.node).filter((node) => node.availableForSale);
  return variants.find((node) => optionOf(node, "color") === color) ?? variants[0];
}

/** Whether checkout takes this product in this color and size. */
function checkoutTakes(product: SimpleProduct, color: string, size: string): boolean {
  const variant = variantIn(product, color);
  if (!variant) return false;
  return !("error" in priceStoreCart([{ variantId: variant.id, color, size, quantity: 1 }]));
}

test("every pick is on sale today, with a delivery time on record, once, in enough colors", () => {
  for (const { handle } of TEAM_PICKS) {
    assert.ok(onSale.has(handle), `${handle} is not on sale: replace it in app/lib/team-orders.ts`);
    assert.ok(!NO_DELIVERY_TIME.has(handle), `${handle} has no delivery time on record`);
  }
  const designs = TEAM_PICKS.map((pick) => designOf(onSale.get(pick.handle)!));
  assert.equal(new Set(designs).size, designs.length, "a design appears twice");
  const items = teamItems();
  assert.equal(items.length, TEAM_PICKS.length);
  for (const item of items) {
    // The page says each comes in several colors, so people can each wear one of their own.
    assert.ok(item.colors.length >= TEAM_PICK_MIN_COLORS, `${item.product.handle} has ${item.colors.length} colors`);
  }
});

test("a product taken off sale drops out of the picks", () => {
  const withoutOne = getAllProducts().filter((product) => product.handle !== TEAM_PICKS[0].handle);
  assert.equal(teamItems(withoutOne).length, TEAM_PICKS.length - 1);
});

test("the most of one line is checkout's own limit, and the cart's", () => {
  assert.equal(TEAM_LINE_LIMIT, MAX_QUANTITY_PER_ITEM);
  // The cart caps a line at the same number (a client module, so read as text).
  assert.match(read("app/components/cart/CartProvider.tsx"), new RegExp(`MAX_QUANTITY_PER_ITEM = ${MAX_QUANTITY_PER_ITEM};`));
  const product = onSale.get(TEAM_PICKS[0].handle)!;
  const variant = variantIn(product, "Black")!;
  const line = (quantity: number) => [{ variantId: variant.id, color: "Black", size: "M", quantity }];
  assert.ok(parseCartItems(line(TEAM_LINE_LIMIT)), "checkout takes the limit");
  assert.equal(parseCartItems(line(TEAM_LINE_LIMIT + 1)), null, "checkout refuses one more");
  assert.ok(TEAM_ORDER_STEPS.some((step) => step.includes(`up to ${TEAM_LINE_LIMIT} of each line`)));
});

test("several designs, colors and sizes go in one cart and one checkout, each size its own line", () => {
  const sharded = onSale.get("a-ok-sharded-tee")!;
  const hoodie = onSale.get("a-ok-deepfake-hoodie")!;
  const priced = priceStoreCart([
    { variantId: variantIn(sharded, "Black")!.id, color: "Black", size: "S", quantity: 3 },
    { variantId: variantIn(sharded, "Black")!.id, color: "Black", size: "L", quantity: 4 },
    { variantId: variantIn(sharded, "Navy")!.id, color: "Navy", size: "XL", quantity: 2 },
    { variantId: variantIn(hoodie, "Black")!.id, color: "Black", size: "M", quantity: 5 },
  ]);
  assert.ok(!("error" in priced), "error" in priced ? priced.error : "");
  // Nine tees make four sets (app/lib/sets.ts), 10% off each; the ninth, an XL, keeps its full price on
  // a line of its own, for the same item. No line mixes two sizes.
  assert.equal(priced.lineItems.length, 5);
  const sizes = priced.lineItems.map((line) => line.price_data?.product_data?.metadata?.size);
  assert.deepEqual(sizes, ["S", "L", "XL", "XL", "M"]);
  assert.deepEqual(
    priced.lineItems.map((line) => [line.price_data?.unit_amount, line.quantity]),
    [[2700, 3], [2700, 4], [2700, 1], [3000, 1], [6000, 5]]
  );
  // The product page keys a cart line by variant, size and color (app/lib/cart-line.ts), so a second
  // size is a new line.
  assert.match(read("app/products/[handle]/ProductPageClient.tsx"), /cartLineFor\(\{[\s\S]*?color: selectedColor,\s+size: chosenSize,/);
  const lineOf = (size: string, color: string) => cartLineFor({ product: sharded, ...lineInputs(sharded), color, size }).line.id;
  assert.notEqual(lineOf("S", "Black"), lineOf("L", "Black"));
  assert.notEqual(lineOf("L", "Black"), lineOf("L", "Navy"));
  assert.equal(lineOf("L", "Black"), lineOf("L", "Black"));
});

test("each pick's sizes are exactly the ones checkout takes, color by color", () => {
  for (const item of teamItems()) {
    const line = item.sizes;
    assert.ok(line, `${item.product.handle} lists its sizes`);
    for (const color of item.colors) {
      const taken = CLOTHING_SIZES.filter((size) => checkoutTakes(item.product, color, size));
      assert.ok(taken.length > 0, `${item.product.handle} in ${color} takes no size`);
      // The line names this color beside exactly the range checkout takes.
      const part: string | undefined = line.replace(/^Sizes /, "").replace(/\.$/, "").split("; ").find((entry) => new RegExp(`\\b${color}\\b`).test(entry.split(" in ")[1]));
      assert.ok(part, `${color} is missing from "${line}"`);
      assert.equal(part.split(" in ")[0], sizeRange(taken), `${item.product.handle} in ${color}`);
    }
  }
});

test("sizes read plainly: a run of sizes as a range, and XS off where checkout refuses it", () => {
  assert.equal(sizeRange(["XS", "S", "M", "L", "XL", "2XL"]), "XS–2XL");
  assert.equal(sizeRange(["S", "M", "L", "XL", "2XL"]), "S–2XL");
  assert.equal(sizeRange(["S", "M", "XL"]), "S, M and XL");
  assert.equal(sizeRange(["M"]), "M");

  // The Local Minimum tee: White is a Bella + Canvas 3001 color sold from S.
  const localMinimum = onSale.get("a-ok-local-minimum-tee")!;
  assert.equal(checkoutTakes(localMinimum, "White", "XS"), false);
  assert.equal(checkoutTakes(localMinimum, "Black", "XS"), true);
  assert.equal(
    teamSizesLine(localMinimum),
    // Blue and Yellow XS are off sale too, since 14 December 2026 (tests/us-only-sizes.test.ts).
    "Sizes XS–2XL in Red, Green, Black and Navy; S–2XL in Yellow, Blue and White."
  );
  // The hoodie's blank starts at S in every color.
  const hoodie = onSale.get("a-ok-deepfake-hoodie")!;
  assert.equal(checkoutTakes(hoodie, "Black", "XS"), false);
  assert.match(teamSizesLine(hoodie)!, /^Sizes S–2XL in /);
});

test("US-only notes follow app/lib/us-only.ts, and one US-only line makes the whole order US only, as the page says", () => {
  for (const item of teamItems()) {
    const slow = item.colors.filter((color) => isUsOnly(item.product.handle, color));
    assert.equal(item.shippingNote === null, slow.length === 0 && !isUsOnly(item.product.handle), item.product.handle);
  }
  const sharded = onSale.get("a-ok-sharded-tee")!;
  const blueprint = onSale.get("a-ok-blueprint-sweatshirt")!;
  const usOnlyVariant = blueprint.variants.edges.map((edge) => edge.node).find((node) => node.availableForSale)!;
  const mixed = priceStoreCart([
    { variantId: variantIn(sharded, "Black")!.id, color: "Black", size: "M", quantity: 2 },
    { variantId: usOnlyVariant.id, size: "M", quantity: 1 },
  ]);
  assert.ok(!("error" in mixed));
  assert.deepEqual(mixed.shippingCountries, ["US"]);
  assert.ok(TEAM_ORDER_STEPS.some((step) => step.startsWith("If anything in the cart ships to US addresses only, so does the whole order.")));
});

test("shipping is the shop's own: free from the threshold, a flat rate below it, once per order", () => {
  const line = teamShippingLine();
  assert.ok(line.includes(SHIPPING_REGION));
  assert.ok(line.includes(`free on orders from ${formatCents(FREE_SHIPPING_THRESHOLD_CENTS)}`));
  assert.ok(line.includes(`a flat ${formatCents(FLAT_SHIPPING_CENTS)} below that`));
  assert.equal(FREE_SHIPPING_THRESHOLD_CENTS, 5000);

  const sharded = onSale.get("a-ok-sharded-tee")!;
  const tee = (quantity: number) => [{ variantId: variantIn(sharded, "Red")!.id, color: "Red", size: "M", quantity }];
  const one = priceStoreCart(tee(1));
  const many = priceStoreCart(tee(12));
  assert.ok(!("error" in one) && !("error" in many));
  assert.equal(one.shippingCents, FLAT_SHIPPING_CENTS);
  assert.equal(many.shippingCents, 0);
});

test("delivery times are the thank-you page's, as the agents page states them", () => {
  assert.equal(TEAM_DELIVERY_LINES, AGENTS_DELIVERY_LINES);
  const thankYou = thankYouDeliverySteps().join(" ");
  assert.ok(thankYou.includes("within 1-2 business days"));
  assert.ok(thankYou.includes("delivery takes about 7-10 business days in the US and 6-10 in Canada, printing or embroidery included"));
  const text = TEAM_DELIVERY_LINES.join(" ");
  assert.ok(text.includes("within 1-2 business days"));
  assert.ok(text.includes("7-10 business days in the US and 6-10 in Canada"));
});

test("the Christmas line is the shop's own: on 9 December 2026 it says it may not arrive, and goes after Christmas", () => {
  const lines = teamItems().map((item) => ({ handle: item.product.handle }));
  assert.equal(christmasOrderByLine(lines, new Date("2026-12-09T15:00:00Z")), "Ordered now, this may not arrive by Christmas.");
  assert.equal(christmasOrderByLine(lines, new Date("2026-12-26T15:00:00Z")), null);
  assert.match(read("app/team-orders/page.tsx"), /<ChristmasOrderBy placement="team_orders" lines=\{lines\}/);
});

test("the page promises no team price, invoice, custom print or split shipping, and says so once", () => {
  assert.match(TEAM_ORDER_LIMITS, /no team price, no invoice, no custom print and no shipping to several addresses/);
  const page = read("app/team-orders/page.tsx");
  const words = [page, TEAM_ORDER_STEPS.join("\n"), TEAM_ORDERS_TITLE, TEAM_ORDERS_DESCRIPTION, teamShippingLine(), agentSetLine()].join("\n");
  for (const promise of [/discount/i, /% off/i, /\bbulk\b/i, /\binvoice/i, /custom logo/i, /\bwholesale/i, /\bquote\b/i]) {
    assert.equal(promise.test(words), false, `found ${promise} on the page`);
  }
});

test("beside \"no team price\" the page says what tees cost in pairs, and checkout charges its own designs that", () => {
  const page = read("app/team-orders/page.tsx");
  assert.match(page, /const sets = agentSetLine\(\);[\s\S]*\{TEAM_ORDER_LIMITS\}<\/p>\s*\{sets && <p [^>]*>\{sets\}<\/p>\}/);
  const line = agentSetLine();
  assert.ok(line);
  assert.match(line, new RegExp(`^Two tees in one order .* cost ${SET_PERCENT_OFF}% less each, taken off at checkout`));

  /** What checkout charges for this many of a design, and one at its full price, in cents. */
  const charged = (product: SimpleProduct, quantity: number) => {
    const variant = variantIn(product, "Black")!;
    const priced = priceStoreCart([{ variantId: variant.id, color: "Black", size: "M", quantity }]);
    assert.ok(!("error" in priced), "error" in priced ? priced.error : "");
    const cents = priced.lineItems.reduce((sum, item) => sum + (item.price_data?.unit_amount ?? 0) * (item.quantity ?? 0), 0);
    return { cents, full: Math.round(parseFloat(variant.price.amount) * 100) };
  };
  for (const { product } of teamItems()) {
    const isTee = product.handle.endsWith("-tee");
    // The sentence speaks of tees and the cap, so every tee here counts and the hoodie doesn't.
    assert.equal(setKindOf(product), isTee ? "tee" : null, product.handle);
    const { cents, full } = charged(product, 2);
    assert.equal(cents, isTee ? (2 * full * (100 - SET_PERCENT_OFF)) / 100 : 2 * full, product.handle);
    // "An item left over, like a third tee, keeps its full price."
    assert.equal(charged(product, 3).cents, cents + full, product.handle);
  }
});

test("the page's words stay calm: no hype or pressure", () => {
  const page = read("app/team-orders/page.tsx");
  const items = teamItems().map((item) => item.joke);
  const words = [page, ...items, ...TEAM_ORDER_STEPS, TEAM_ORDER_LIMITS, agentSetLine(), TEAM_ORDERS_TITLE, TEAM_ORDERS_DESCRIPTION].join("\n");
  for (const hype of [
    /!/,
    /\bamazing\b/i,
    /\bawesome\b/i,
    /\bperfect\b/i,
    /\bhurry\b/i,
    /\blimited time\b/i,
    /\bdon't miss\b/i,
    /\bbuy now\b/i,
    /\bunlock\b/i,
    /\bbest.?sell/i,
    /\bpopular\b/i,
    /\bloved\b/i,
    /\breview/i,
    /\bteams? (love|trust)/i,
  ]) {
    // "!" is allowed in code (!==, !x) but not in what a person reads.
    const text = hype.source === "!" ? words.replace(/!(==?|\w|\(|\[)/g, "") : words;
    assert.equal(hype.test(text), false, `found ${hype} in the page's words`);
  }
});

test("its own search title and description, and the site card", () => {
  assert.ok(TEAM_ORDERS_TITLE.length <= 60, `title is ${TEAM_ORDERS_TITLE.length} characters`);
  assert.ok(TEAM_ORDERS_DESCRIPTION.length <= 160, `description is ${TEAM_ORDERS_DESCRIPTION.length} characters`);
  assert.match(read("app/team-orders/page.tsx"), /path: TEAM_ORDERS_PATH,\s+title: TEAM_ORDERS_TITLE,\s+description: TEAM_ORDERS_DESCRIPTION,/);
});

test("the sitemap and the footer list it", () => {
  assert.equal(TEAM_ORDERS_PATH, "/team-orders");
  assert.ok(sitemap().some((entry) => entry.url === `${SITE_URL}${TEAM_ORDERS_PATH}`));
  assert.ok(read("app/components/layout/Footer.tsx").includes(`href="${TEAM_ORDERS_PATH}"`));
});

/** Stands in for the tab's session storage. */
function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
}

test("each card shows a color of its own, on sale in every size the design comes in", () => {
  const items = teamItems();
  const colors = items.map((item) => item.color);
  // Blue and Yellow lost XS on 14 December 2026, so tees sold in XS show other colours.
  assert.deepEqual(colors, ["Red", "Green", "Black", "Navy", "White"]);
  assert.equal(new Set(colors).size, items.length, "two cards show the same color");
  for (const item of items) {
    const { product, color } = item;
    assert.ok(color && item.colors.includes(color), `${product.handle}: ${color} isn't one of its colors`);
    assert.ok(product.images.edges.some((edge) => edge.node.color === color), `${product.handle}: no ${color} photo`);
    assert.ok(!isUsOnly(product.handle, color), `${product.handle}: ${color} ships to the US only`);
    // Every size any color of the design is sold in, checkout takes in the card's color.
    const everySize = Array.from(new Set(item.colors.flatMap((other) => getClothingSizes(product).filter((size) => checkoutTakes(product, other, size)))));
    for (const size of everySize) assert.ok(checkoutTakes(product, color, size), `${product.handle} ${color} ${size}`);
  }
});

test("a card's color gives way only when it must: with every color taken, it still shows one on sale", () => {
  const product = onSale.get("a-ok-deepfake-hoodie")!;
  const all = new Set(teamItems().flatMap((item) => item.colors));
  const color = teamCardColor(product, all);
  const sold = getClothingSizes(product).filter((size) => checkoutTakes(product, "Red", size));
  assert.ok(color && sold.length > 0 && sold.every((size) => checkoutTakes(product, color, size)));
  // With its other colors taken, the hoodie's next color on sale in all its sizes.
  assert.equal(teamCardColor(product, new Set(["Red", "Green", "Black", "Navy"])), "White");
});

test("a click on the page's links keeps its visit tag; the links themselves carry none", () => {
  assert.equal(TEAM_ORDERS_SOURCE_TAG, "team");
  assert.equal(parseSourceTag(TEAM_ORDERS_SOURCE_TAG), TEAM_ORDERS_SOURCE_TAG);
  const link = withSourceTag("/products/a-ok-sharded-tee?color=Black", TEAM_ORDERS_SOURCE_TAG);
  assert.equal(link, "/products/a-ok-sharded-tee?color=Black&src=team");
  assert.equal(sourceTagFromSearch(link.slice(link.indexOf("?"))), "team");
  const page = read("app/team-orders/page.tsx");
  assert.match(page, /sourceTag=\{TEAM_ORDERS_SOURCE_TAG\}/);
  assert.match(page, /color=\{item\.color\}/);
  assert.doesNotMatch(page, /withSourceTag|sourceTag=\{TEAM_ORDERS_SOURCE_TAG\}\s+\/>/);
  assert.match(page, /<Link href="\/products" className=\{LINK\}>/);
  assert.match(read("app/team-orders/TeamOrdersTracker.tsx"), /if \(href\.startsWith\('\/products'\)\) \{\s*rememberSourceTagIfNone\(sourceTag\);/);
  assert.match(page, /<TeamOrdersTracker sourceTag=\{TEAM_ORDERS_SOURCE_TAG\}>/);
});

test("the tag is one of the shop's own: a click or a reload never replaces a launch post's tag", () => {
  assert.ok(IN_SHOP_SOURCE_TAGS.has(TEAM_ORDERS_SOURCE_TAG));
  assert.equal(isInShopSourceTag(TEAM_ORDERS_SOURCE_TAG), true);
  const fromPage = withSourceTag("/products/a-ok-sharded-tee", TEAM_ORDERS_SOURCE_TAG);
  const search = fromPage.slice(fromPage.indexOf("?"));

  // Landed from a launch post, clicked a design on the team page, then reloaded that product page.
  const fromPost = memoryStorage({ [SOURCE_TAG_STORAGE_KEY]: "x01" });
  rememberSourceTagIfNone(TEAM_ORDERS_SOURCE_TAG, fromPost); // the click
  rememberSourceTag(search, fromPost); // the reload
  rememberSourceTag(search, fromPost); // and another
  assert.equal(getSourceTag(fromPost), "x01");

  // A visitor with no tag yet is credited to the team page, through a reload too.
  const fresh = memoryStorage();
  rememberSourceTagIfNone(TEAM_ORDERS_SOURCE_TAG, fresh);
  rememberSourceTag(search, fresh);
  assert.equal(getSourceTag(fresh), "team");

  // A later post's or ad's link still replaces it, as before.
  rememberSourceTag("?src=x02", fresh);
  assert.equal(getSourceTag(fresh), "x02");
});

test("an order from the team page says so in the owner's email", () => {
  const labels = buildCheckoutLabels({ channel: "site", country: "US", sourceTag: parseSourceTag(TEAM_ORDERS_SOURCE_TAG) });
  assert.equal(labels.source_tag, "team");
  const session = {
    id: "cs_test_team_orders",
    created: 1765180800,
    livemode: false,
    payment_intent: "pi_test_1",
    metadata: { source: "a-ok-shop-catalog", ...labels },
    customer_details: { name: "Ada Buyer", email: "ada@example.com", phone: "" },
    collected_information: {
      shipping_details: { name: "Ada Buyer", address: { line1: "1 Main St", line2: null, city: "Portland", state: "OR", postal_code: "97201", country: "US" } },
    },
    amount_subtotal: 36000,
    amount_total: 36000,
    total_details: { amount_shipping: 0, amount_tax: 0 },
  } as unknown as Stripe.Checkout.Session;
  const email = ownerAlertEmail(toOrder(session, []), { status: "nothing-to-ship" }, new Date());
  assert.match(email.text, /^Came from: team$/m);
});

test("the cards in a row end level, and the text under them starts level, however the names wrap", () => {
  const page = read("app/team-orders/page.tsx");
  // Each item takes two rows of the list's grid, the card and one block of text under it.
  assert.match(page, /<li key=\{item\.product\.id\} className="row-span-2 grid grid-rows-subgrid gap-y-0">/);
  const start = page.indexOf("<li key={item.product.id}");
  assert.ok(start > 0);
  const item = page.slice(start, page.indexOf("</li>", start));
  // Exactly two children: the card, then the block that holds the joke, the sizes and any shipping note.
  assert.match(item, /<ProductCard[\s\S]*?\/>\s*<div className="mb-10 mt-4">[\s\S]*\{item\.joke\}[\s\S]*\{item\.sizes\}[\s\S]*\{item\.shippingNote\}[\s\S]*<\/div>\s*$/);
  // The card stretches to fill its row: its own box takes the full height it is given.
  assert.match(read("app/components/product/ProductCard.tsx"), /<article className="group flex h-full min-w-0 flex-col/);
});
