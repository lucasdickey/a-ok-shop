import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type Stripe from "stripe";
import { findCatalogVariant, getAllProducts, getProductByHandle, type SimpleProduct } from "@/app/lib/catalog";
import { getClothingSizes, isClothing, sizesInColor } from "@/app/lib/sizes";
import { GARMENTS, formatInches, garmentOf, sizeChartFor, type GarmentKey } from "@/app/lib/size-charts";
import { FLAT_SHIPPING_CENTS, FREE_SHIPPING_THRESHOLD_CENTS, productShippingLine } from "@/app/lib/free-shipping";
import { checkoutImages, createStoreCheckoutSession, priceStoreCart, type CartItemInput } from "@/app/lib/store-checkout";
import { CART_OPEN_PARAM, afterAdd, cartReturnUrl, takeCartOpenParam } from "@/app/lib/cart-open";

/*
 * What a phone walk-through of the shop (9 December 2026) found slowing a purchase, and the fixes:
 * a size chart and a visible size on the bar at the bottom of the screen, Stripe's Back arrow back to
 * the cart, pictures on Stripe's page, the shipping rule on the product page, no phone number field,
 * and a cart that covers the page less.
 */

const read = (path: string) => readFileSync(path, "utf8");
const optionOf = (variant: SimpleProduct["variants"]["edges"][number]["node"], name: string) =>
  variant.selectedOptions?.find((option) => option.name.toLowerCase() === name)?.value;
const placementOf = (product: SimpleProduct) =>
  findCatalogVariant(product.variants.edges[0]?.node.id ?? "")?.product.printful?.placement;

/** The chart the product page shows, worked out as app/products/[handle]/page.tsx does. */
function chartOf(handle: string) {
  // Kept records too: a garment's chart doesn't change while a product is off sale.
  const product = getProductByHandle(handle, { includeArchived: true });
  assert.ok(product, handle);
  const sold = sizesInColor(
    getClothingSizes(product),
    product.variants.edges.map(({ node }) => ({
      color: optionOf(node, "color"),
      size: optionOf(node, "size"),
      available: node.availableForSale,
    })),
    null
  );
  return { product, sold, chart: sizeChartFor(garmentOf(product, getAllProducts(), placementOf), sold) };
}

const clothing = () => getAllProducts().filter((product) => isClothing(product.productType, product.tags));

// --- 1. Size chart -------------------------------------------------------------------------------

test("every garment the shop sells gets a chart", () => {
  const without = clothing()
    .filter((product) => !chartOf(product.handle).chart)
    .map((product) => product.handle)
    .sort();
  // Hallucinated Keystrokes and 2034 Prophecy have a blank on record since 14 December 2026, and the
  // Ape-ocalypse hoodie (Gildan 18500) since its Printful link. The monthly deal isn't a catalog product.
  assert.deepEqual(without, []);
});

test("each product is matched to the garment its record names, older ones through their Printful variants", () => {
  const cases: Array<[string, GarmentKey]> = [
    ["a-ok-long-context-tee", "bc3001"], // copy names the Bella + Canvas 3001
    ["a-ok-march-of-the-agents-tee", "bc3001"], // no copy; sends the 3001's Printful variants
    ["hallucination-club-2026-edition", "bc3001"],
    ["a-ok-escape-key-hoodie", "gildan18500"],
    ["a-ok-recursive-monk-tee", "gildan18500"], // a hoodie despite its address
    ["a-ok-blueprint-sweatshirt", "gildan18000"], // "Gildan 18000 crewneck sweatshirt"
    ["a-ok-fuzzy-spectrum-sweatshirt", "m2480"], // "Cotton Heritage crewneck sweatshirt"
    ["1984-ape", "gildan18500"], // no copy; sends the 18500's Printful variants
    ["a-ok-the-typewriter", "bc3001"], // no copy; sends the 3001's Printful variants
    ["a-ok-operator-turnaround-hoodie", "chaser"],
    ["a-ok-caps-lock-tee", "aopTee"], // printed edge to edge; archived, read from its kept record
    ["a-ok-paperclip-maximizer-hoodie", "aopHoodie"],
    ["a-ok-cap", "ccCap"], // a hat whose copy names Comfort Colors; one size, so no chart
  ];
  for (const [handle, garment] of cases) {
    const product = getProductByHandle(handle, { includeArchived: true });
    assert.ok(product, handle);
    assert.equal(garmentOf(product, getAllProducts(), placementOf), garment, handle);
  }
});

test("a chart lists exactly the sizes the product sells, in inches and centimetres", () => {
  for (const product of clothing()) {
    const { sold, chart } = chartOf(product.handle);
    if (!chart) continue;
    assert.deepEqual(
      chart.rows.map((row) => row.size),
      sold,
      product.handle
    );
    for (const row of chart.rows) {
      for (const value of [row.chest, row.length, row.sleeve].filter(Boolean)) {
        assert.match(value!, /^\d+[⅛¼⅜½⅝¾⅞]? in \/ \d+(\.\d)? cm$/, `${product.handle} ${row.size}`);
      }
    }
    assert.match(chart.tolerance, /Printful says a garment can differ/, product.handle);
  }
  // The Virtual Machine tee comes only in White, which has no XS while Printful is out of it.
  assert.deepEqual(chartOf("a-ok-virtual-machine-tee").chart?.rows.map((row) => row.size), ["S", "M", "L", "XL", "2XL"]);
  // Hoodies on the Gildan 18500 sell S-2XL: that blank has no XS.
  assert.deepEqual(chartOf("a-ok-drift-hoodie").chart?.rows.map((row) => row.size), ["S", "M", "L", "XL", "2XL"]);
});

test("the figures are Printful's (read 9 December 2026)", () => {
  assert.deepEqual(chartOf("a-ok-long-context-tee").chart?.rows.find((row) => row.size === "M"), {
    size: "M",
    chest: "20 in / 50.8 cm",
    length: "29 in / 73.7 cm",
  });
  assert.deepEqual(chartOf("a-ok-operator-turnaround-hoodie").chart?.rows.find((row) => row.size === "S"), {
    size: "S",
    chest: "22½ in / 57.2 cm",
    length: "26¾ in / 68 cm",
    sleeve: "22¾ in / 57.8 cm",
  });
  assert.equal(GARMENTS.aopTee.sizes.S.chest[0], 17.375);
  assert.equal(formatInches(17.375), "17⅜ in");
  assert.equal(formatInches(24), "24 in");
  assert.equal(formatInches(26.5), "26½ in");
  // The 3001's chart gives no sleeve, so its chart has no sleeve column or note.
  const tee = chartOf("a-ok-long-context-tee").chart!;
  assert.equal(tee.rows.some((row) => row.sleeve), false);
  assert.equal(tee.sleeveFrom, undefined);
});

test("every chart says how to compare with a garment you own, and what to do between two sizes", () => {
  const kinds = { tee: 0, hoodie: 0, sweatshirt: 0 };
  for (const product of clothing()) {
    const { chart } = chartOf(product.handle);
    if (!chart) continue;
    const kind = /hoodie/i.test(chart.garment) ? "hoodie" : /sweatshirt/i.test(chart.garment) ? "sweatshirt" : "tee";
    kinds[kind] += 1;
    assert.equal(
      chart.choose,
      `To compare, lay a ${kind} that fits you flat and measure it from armpit to armpit. Between two sizes? Take the larger one.`,
      product.handle
    );
  }
  assert.ok(Object.values(kinds).every((count) => count > 0), JSON.stringify(kinds));
  // It is measured as the chart's chest is, and stands last, after how far a garment can differ.
  const chart = read("app/components/product/SizeChart.tsx");
  assert.match(chart, /measured flat across, armpit to armpit/);
  assert.ok(chart.indexOf("{chart.tolerance}") < chart.indexOf("{chart.choose}"));
});

test("Fuzzy Spectrum and Operator Turnaround say to order one size up; nothing else does", () => {
  const sizeUp = clothing()
    .filter((product) => chartOf(product.handle).chart?.sizeUp)
    .map((product) => product.handle)
    .sort();
  // The Operator Turnaround hoodie is off sale until its art is redrawn, and the Fuzzy Spectrum sweatshirt until its
  // original art and a fair-made blank are in; their kept records still say so. Blueprint left the Cotton Heritage
  // M2480 for the Gildan 18000, which Printful gives no such advice for. So nothing on sale says it today.
  assert.deepEqual(sizeUp, []);
  for (const handle of ["a-ok-fuzzy-spectrum-sweatshirt", "a-ok-operator-turnaround-hoodie"]) {
    assert.match(chartOf(handle).chart!.sizeUp!, /order(ing)? one size up/);
  }
});

test("the product page shows the fit note and the chart beside the size picker", () => {
  const page = read("app/products/[handle]/ProductPageClient.tsx");
  assert.match(page, /sizeChart\?\.sizeUp/);
  assert.match(page, /<SizeChart chart=\{sizeChart\}/);
  assert.match(read("app/products/[handle]/page.tsx"), /sizeChart=\{sizeChart\}/);
});

// --- 1b. The bar at the bottom of a phone's screen --------------------------------------------------

test("the bar at the bottom shows the chosen size in its own box, the same state as the page's picker", () => {
  const bar = read("app/components/product/AddToCartButton.tsx");
  const pinned = bar.slice(bar.indexOf("{showPinnedBar && ("));
  assert.match(pinned, /<select\s+value=\{sizePicker\.value\}/);
  assert.match(pinned, /sizePicker\.onChange\(e\.target\.value\)/);
  // 16px text, so an iPhone doesn't zoom the page when the box is tapped.
  assert.match(pinned, /font-mono text-base font-bold/);
  const page = read("app/products/[handle]/ProductPageClient.tsx");
  assert.match(page, /sizePicker=\{[\s\S]*?value: chosenSize, onChange: handleSizeSelect/);
  // The page's own picker shows the same size: it is controlled by the same state.
  assert.match(page, /onSizeSelect=\{handleSizeSelect\}\s+value=\{chosenSize\}/);
});

// --- 2. Stripe's Back arrow ------------------------------------------------------------------------

test("Stripe's Back arrow returns to the page the shopper left from, cart open", () => {
  assert.equal(cartReturnUrl("https://a-ok.ai", "/products/a-ok-long-context-tee"), "https://a-ok.ai/products/a-ok-long-context-tee?cart=open");
  assert.equal(cartReturnUrl("https://a-ok.ai/", "/"), "https://a-ok.ai/?cart=open");
  assert.equal(cartReturnUrl("https://a-ok.ai", "/team-orders"), "https://a-ok.ai/team-orders?cart=open");
  assert.equal(CART_OPEN_PARAM, "cart");
});

test("only a plain path on this site is taken as the Back address", () => {
  const refused = [
    "//evil.example/x",
    "/\\evil.example",
    "https://evil.example/",
    "products",
    "/products?src=x01",
    "/products#top",
    "/checkout/success",
    "/api/catalog/checkout",
    "/monthly-deals/success",
    `/${"a".repeat(250)}`,
    "/products/<script>",
    "",
    undefined,
    42,
    { path: "/" },
  ];
  for (const path of refused) assert.equal(cartReturnUrl("https://a-ok.ai", path), undefined, String(path));
  assert.equal(cartReturnUrl("not a url", "/products"), undefined);
});

test("the cart opens on return and drops the parameter, keeping the rest of the address", () => {
  assert.deepEqual(takeCartOpenParam("?cart=open"), { open: true, search: "" });
  assert.deepEqual(takeCartOpenParam("?color=Blue&cart=open"), { open: true, search: "?color=Blue" });
  assert.deepEqual(takeCartOpenParam("?cart=closed"), { open: false, search: "?cart=closed" });
  assert.deepEqual(takeCartOpenParam(""), { open: false, search: "" });
  // The cart sends its page; the store checkout route passes it on.
  assert.match(read("app/components/cart/CartDrawer.tsx"), /return_path: window\.location\.pathname/);
  assert.match(read("app/api/catalog/checkout/route.ts"), /cancelUrl: cartReturnUrl\(baseUrl, body\?\.return_path\)/);
});

// --- 3, 5. What goes to Stripe ---------------------------------------------------------------------

function fakeStripe() {
  const created: Stripe.Checkout.SessionCreateParams[] = [];
  const open: Stripe.Checkout.Session[] = [];
  const stripe = {
    checkout: {
      sessions: {
        create: async (params: Stripe.Checkout.SessionCreateParams) => {
          created.push(params);
          const session = {
            id: `cs_test_${created.length}`,
            url: `https://checkout.stripe.com/c/pay/cs_test_${created.length}`,
            status: "open",
            expires_at: Math.floor(Date.now() / 1000) + 24 * 3600,
            metadata: params.metadata,
          } as unknown as Stripe.Checkout.Session;
          open.push(session);
          return session;
        },
        list: async () => ({ data: open }),
      },
    },
  } as unknown as Stripe;
  return { stripe, created };
}

function teeLine(handle: string, color: string, size = "M"): CartItemInput {
  const product = getProductByHandle(handle);
  assert.ok(product, handle);
  const variant = product.variants.edges.find(
    ({ node }) => optionOf(node, "color") === color && (optionOf(node, "size") ?? size) === size && node.availableForSale
  )?.node;
  assert.ok(variant, `${handle} ${color} ${size}`);
  return { variantId: variant.id, quantity: 1, size, color };
}

test("each line carries its photo in the chosen colour to Stripe, as a full https address", () => {
  const priced = priceStoreCart(
    [teeLine("a-ok-long-context-tee", "White"), teeLine("a-ok-drift-hoodie", "Green")],
    [],
    undefined,
    "https://a-ok.ai"
  );
  assert.ok(!("error" in priced));
  for (const line of priced.lineItems) {
    const images = line.price_data?.product_data?.images ?? [];
    assert.equal(images.length, 1, line.price_data?.product_data?.name);
    assert.match(images[0], /^https:\/\/a-ok\.ai\/images\/products\//);
  }
  const tee = getProductByHandle("a-ok-long-context-tee")!;
  const white = tee.images.edges.find(({ node }) => node.color === "White" && !node.presentation)!.node.url;
  assert.equal(priced.lineItems[0].price_data?.product_data?.images?.[0], `https://a-ok.ai${white}`);
  // Every product on sale has a photo to send.
  for (const product of getAllProducts()) {
    assert.equal(checkoutImages(product, undefined, "https://a-ok.ai").length, 1, product.handle);
  }
});

test("no photo is sent where Stripe couldn't load it", () => {
  const product = { images: { edges: [{ node: { id: "1", url: "/images/x.webp", altText: "x" } }] } };
  assert.deepEqual(checkoutImages(product as never, undefined, "http://localhost:3000"), []);
  assert.deepEqual(checkoutImages(product as never, undefined, undefined), []);
  assert.deepEqual(checkoutImages({ images: { edges: [] } } as never, undefined, "https://a-ok.ai"), []);
  const protocolRelative = { images: { edges: [{ node: { id: "1", url: "//cdn.example/x.png", altText: "x" } }] } };
  assert.deepEqual(checkoutImages(protocolRelative as never, undefined, "https://a-ok.ai"), []);
  const full = { images: { edges: [{ node: { id: "1", url: "https://cdn.example/x.png", altText: "x" } }] } };
  assert.deepEqual(checkoutImages(full as never, undefined, "https://a-ok.ai"), ["https://cdn.example/x.png"]);
  // A dry run (no shop address) still prices the same, without photos.
  const priced = priceStoreCart([teeLine("a-ok-long-context-tee", "Black")]);
  assert.ok(!("error" in priced));
  assert.deepEqual(priced.lineItems[0].price_data?.product_data?.images, []);
});

test("the checkout asks for no phone number, sends the Back address, and still hands back an open checkout", async () => {
  const { stripe, created } = fakeStripe();
  const items = [teeLine("a-ok-long-context-tee", "Black")];
  const first = await createStoreCheckoutSession(stripe, items, {
    baseUrl: "https://a-ok.ai",
    cancelUrl: cartReturnUrl("https://a-ok.ai", "/products/a-ok-long-context-tee"),
    reuseKey: "visitor-1",
  });
  assert.ok(!("error" in first));
  assert.equal(created.length, 1);
  assert.equal(created[0].phone_number_collection, undefined);
  assert.equal(created[0].cancel_url, "https://a-ok.ai/products/a-ok-long-context-tee?cart=open");
  assert.ok(created[0].line_items?.[0].price_data?.product_data?.images?.[0]?.startsWith("https://a-ok.ai/"));

  // Back on the shop, the same visitor checks out the same cart from another page: same checkout.
  const again = await createStoreCheckoutSession(stripe, items, {
    baseUrl: "https://a-ok.ai",
    cancelUrl: cartReturnUrl("https://a-ok.ai", "/gift-guide"),
    reuseKey: "visitor-1",
  });
  assert.ok(!("error" in again));
  assert.equal(again.reused, true);
  assert.equal(created.length, 1);

  // With no Back address given (agents), the default stays the shop's product list.
  const agent = await createStoreCheckoutSession(stripe, items, { baseUrl: "https://a-ok.ai" });
  assert.ok(!("error" in agent));
  assert.equal(created[1].cancel_url, "https://a-ok.ai/products");
  assert.equal(created[1].phone_number_collection, undefined);
});

test("nothing after payment needs the phone number", () => {
  // The owner's order email and the Printful order leave it out when it is blank.
  assert.match(read("app/lib/paid-orders.ts"), /order\.customerPhone && `Phone: \$\{order\.customerPhone\}`/);
  assert.match(read("app/lib/printful.ts"), /\.\.\.\(order\.customerPhone \? \{ phone: order\.customerPhone \} : \{\}\)/);
});

// --- 4. Shipping on the product page --------------------------------------------------------------

test("the product page says what shipping costs, from the rule checkout charges", () => {
  assert.equal(FLAT_SHIPPING_CENTS, 999);
  assert.equal(FREE_SHIPPING_THRESHOLD_CENTS, 5000);
  assert.equal(productShippingLine(3000), "Shipping $9.99, free on orders from $50.");
  assert.equal(productShippingLine(4999), "Shipping $9.99, free on orders from $50.");
  assert.equal(productShippingLine(5000), "Ships free: every order from $50 does.");
  assert.equal(productShippingLine(6000), "Ships free: every order from $50 does.");
  // Named only when a European country's line follows it.
  assert.equal(productShippingLine(3000, "the US and Canada"), "The US and Canada: shipping $9.99, free on orders from $50.");
  assert.equal(productShippingLine(6000, "the US"), "The US: ships free: every order from $50 does.");
  // And checkout agrees: a lone $30 tee pays the flat rate.
  const lone = priceStoreCart([teeLine("a-ok-long-context-tee", "Black")]);
  assert.ok(!("error" in lone));
  assert.equal(lone.subtotalCents, 3000);
  assert.equal(lone.shippingCents, FLAT_SHIPPING_CENTS);
  assert.match(read("app/products/[handle]/ProductPageClient.tsx"), /productShippingLine\(\s*Math\.round\(price \* 100\)/);
});

// --- 6. The cart ------------------------------------------------------------------------------------

test("the visit's first add opens the cart; later adds show a short note and leave the page in view", () => {
  assert.equal(afterAdd({ addedThisVisit: false, linesBefore: 0, isOpen: false }), "open");
  assert.equal(afterAdd({ addedThisVisit: false, linesBefore: 2, isOpen: false }), "open");
  assert.equal(afterAdd({ addedThisVisit: true, linesBefore: 0, isOpen: false }), "open");
  assert.equal(afterAdd({ addedThisVisit: true, linesBefore: 1, isOpen: false }), "note");
  assert.equal(afterAdd({ addedThisVisit: true, linesBefore: 1, isOpen: true }), "none");
  const drawer = read("app/components/cart/CartDrawer.tsx");
  // The note has a way into the cart.
  assert.match(drawer, /onClick=\{openCart\}[\s\S]*?View cart \(\{itemCount\}\)/);
});

test("on a short phone, + in the cart moves neither itself nor under the pinned totals", () => {
  const drawer = read("app/components/cart/CartDrawer.tsx");
  // The single price, there from two on, shares the row with − and +, so it adds no line above them.
  assert.equal(drawer.split(").each}").length, 2);
  assert.match(drawer, /aria-label=\{`Increase quantity, [\s\S]*?\{item\.quantity > 1 && \([\s\S]*?\.each\}[\s\S]*?onClick=\{\(\) => removeFromCart/);
  // The set's line makes the foot taller, so the heading leaves room for it.
  assert.match(drawer, /<p className="micro \[@media\(max-height:600px\)\]:hidden">/);
});

test("the cart scrolls as one panel with Checkout pinned at its foot", () => {
  const drawer = read("app/components/cart/CartDrawer.tsx");
  assert.match(drawer, /flex w-full flex-col overflow-y-auto/);
  assert.doesNotMatch(drawer, /flex-1 overflow-y-auto px-1/);
  const footer = drawer.slice(drawer.indexOf('className="sticky bottom-0'));
  assert.ok(footer.indexOf("SUBTOTAL") > 0 && footer.indexOf("handleCheckout") > 0);
  // Sideways on a phone it would cover the whole cart, items, quantity and Remove. There its box goes and only the
  // Checkout button is pinned, under one line with the return rule; what takes the focus stops above them.
  assert.match(read("tailwind.config.js"), /addVariant\("shallow", "@media \(orientation: landscape\) and \(max-height: 480px\)"\)/);
  assert.ok(footer.startsWith('className="sticky bottom-0 shallow:contents '));
  assert.match(footer, /<div className="mt-3 shallow:sticky shallow:bottom-0 [^>]*>(?:(?!<\/?div)[\s\S])*<button\s+onClick=\{handleCheckout\}/);
  assert.equal(drawer.split("onClick={handleCheckout}").length, 2, "one Checkout button");
  assert.match(drawer, / scroll-pb-\[330px\] shallow:scroll-pb-\[120px\] /);
  // The free-shipping line still sits just below the cart's picks.
  assert.ok(drawer.indexOf("<GoesWithCart") < drawer.indexOf("<FreeShippingNote"));
});
