import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { getAllProducts } from "@/app/lib/catalog";
import { giftGuideSections, GIFT_GUIDE_SOURCE_TAG } from "@/app/lib/gift-guide";
import { cartLineFor, lineInputs, quickAddOptions } from "@/app/lib/cart-line";
import { savedChoice, saveChoice } from "@/app/lib/product-choice";
import { cartReturnUrl } from "@/app/lib/cart-open";
import { GARMENTS } from "@/app/lib/size-charts";
import { CLOTHING_SIZES } from "@/app/lib/sizes";
import { priceStoreCart } from "@/app/lib/store-checkout";
import { SHIPPING_COUNTRIES } from "@/app/lib/shipping";
import { EUROPE_COUNTRIES } from "@/app/lib/europe";

/*
 * The small snags left after the phone fixes (9 December 2026): no Add on the gift guide, the product
 * page forgetting the colour after Stripe's Back arrow, the bottom bar cutting off the colour, the
 * Chaser hoodie's note, the Back address checked before ".." was resolved, and agents sending "USA".
 */

const read = (path: string) => readFileSync(path, "utf8");

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
}

const giftProducts = () => giftGuideSections().flatMap((section) => section.items.map((item) => item.product));

// --- 1. Add from the gift guide ----------------------------------------------------------------------

test("every gift guide card can add: it opens on the colour its photo shows, with the sizes sold in it", () => {
  const products = giftProducts();
  assert.ok(products.length >= 10);
  for (const product of products) {
    const options = quickAddOptions(product);
    assert.ok(options, `${product.handle} has an Add`);
    // The card's photo is the first one, as the product page opens from the card's link.
    assert.equal(options.startColor, product.images.edges[0]?.node.color, product.handle);
    assert.ok(options.colors.length > 0, product.handle);
    for (const color of options.colors) assert.ok(options.sizesIn(color).length > 0, `${product.handle} ${color}`);
  }
});

test("every colour and size a gift card offers is one checkout takes, at the catalog's price; no other size is offered", () => {
  let checked = 0;
  for (const product of giftProducts()) {
    const options = quickAddOptions(product)!;
    const price = Math.round(parseFloat(product.priceRange.minVariantPrice.amount) * 100);
    for (const color of options.colors) {
      const offered = options.sizesIn(color);
      for (const size of CLOTHING_SIZES) {
        const { line, variant } = cartLineFor({ product, ...lineInputs(product), color, size });
        const priced = priceStoreCart([{ variantId: line.variantId, color: line.color, size: line.size, quantity: 1 }]);
        if (offered.includes(size)) {
          assert.ok(variant, `${product.handle} ${color} ${size}`);
          assert.ok(!("error" in priced), `${product.handle} ${color} ${size}: ${"error" in priced ? priced.error : ""}`);
          assert.equal(priced.subtotalCents, price, `${product.handle} ${color} ${size}`);
          assert.equal(line.handle, product.handle);
          assert.equal(line.title, `${product.title} - ${size} - ${color}`);
          checked++;
        } else {
          assert.ok("error" in priced, `${product.handle} ${color} ${size} isn't offered, and checkout refuses it`);
        }
      }
    }
  }
  assert.ok(checked > 300, `checked ${checked}`);
});

test("a gift card's line is the product page's line, so the cart merges an add from either", () => {
  const product = getAllProducts().find((p) => p.handle === "a-ok-world-model-tee")!;
  const fromGuide = cartLineFor({ product, ...lineInputs(product), color: "White", size: "L" }).line;
  // The product page builds its line from the same function, with the same colour and size.
  const page = read("app/products/[handle]/ProductPageClient.tsx");
  assert.match(page, /cartLineFor\(\{\s+product,\s+variants,\s+images,\s+price,\s+color: selectedColor,\s+size: chosenSize,/);
  assert.match(page, /product=\{cartLine\}/);
  assert.equal(fromGuide.id, `${fromGuide.variantId}:L:White`);
  assert.match(fromGuide.image, /^https?:\/\/|^\//);
  // White XS isn't sold on the 3001 right now: the card doesn't offer it.
  assert.ok(!quickAddOptions(product)!.sizesIn("White").includes("XS"));
});

test("the gift card starts with no size, credits the guide on an add, and links to the size chart", () => {
  const card = read("app/gift-guide/GiftPickCard.tsx");
  assert.match(card, /const \[size, setSize\] = useState\(''\)/);
  assert.match(card, /Pick a size first\./);
  assert.match(card, /rememberSourceTagIfNone\(sourceTag\);\s+addToCart\(/);
  assert.match(card, /Size chart and details/);
  // 16px text in both boxes, so an iPhone doesn't zoom the page when one is tapped.
  assert.equal(card.match(/font-mono text-base/g)?.length, 2);
  const page = read("app/gift-guide/page.tsx");
  assert.match(page, /<ProductGroups sections=\{sections\} sourceTag=\{GIFT_GUIDE_SOURCE_TAG\} /);
  assert.equal(GIFT_GUIDE_SOURCE_TAG, "gift-guide");
});

// --- 2. The colour and size after Stripe's Back arrow ---------------------------------------------------

test("the product page keeps the shopper's colour and size for the tab, and gives back only what is still sold", () => {
  const storage = memoryStorage();
  const colors = ["Red", "Yellow", "White"];
  const sizesIn = (color: string | null) => (color === "White" ? ["S", "M", "L"] : ["XS", "S", "M", "L"]);
  assert.equal(savedChoice(storage, "a-ok-world-model-tee", colors, sizesIn), null, "nothing saved yet");

  saveChoice(storage, "a-ok-world-model-tee", { color: "White", size: "L" });
  assert.deepEqual(savedChoice(storage, "a-ok-world-model-tee", colors, sizesIn), { color: "White", size: "L" });
  // Kept per product.
  assert.equal(savedChoice(storage, "a-ok-drift-tee", colors, sizesIn), null);

  // A size this colour isn't sold in is dropped; the colour stays.
  saveChoice(storage, "a-ok-world-model-tee", { color: "White", size: "XS" });
  assert.deepEqual(savedChoice(storage, "a-ok-world-model-tee", colors, sizesIn), { color: "White", size: null });
  // A colour taken off sale since is dropped.
  saveChoice(storage, "a-ok-world-model-tee", { color: "Navy", size: "M" });
  assert.deepEqual(savedChoice(storage, "a-ok-world-model-tee", colors, sizesIn), { color: null, size: "M" });

  // Junk, no storage, or a storage that refuses: nothing, and no error.
  storage.values.set("a-ok:choice:a-ok-world-model-tee", "{not json");
  assert.equal(savedChoice(storage, "a-ok-world-model-tee", colors, sizesIn), null);
  assert.equal(savedChoice(null, "a-ok-world-model-tee", colors, sizesIn), null);
  const refusing = {
    getItem: () => {
      throw new Error("refused");
    },
    setItem: () => {
      throw new Error("refused");
    },
  };
  saveChoice(refusing, "a-ok-world-model-tee", { color: "Red", size: "M" });
  assert.equal(savedChoice(refusing, "a-ok-world-model-tee", colors, sizesIn), null);
});

test("the product page opens on the saved choice unless its address names a colour, and saves only after", () => {
  const page = read("app/products/[handle]/ProductPageClient.tsx");
  assert.match(page, /restoreChoice=\{!\(requestedColor && colorOptions\?\.includes\(requestedColor\)\)\}/);
  assert.match(page, /const saved = seen \?\? \(restoreChoice \? savedChoice\(/);
  assert.match(page, /if \(choiceRestored\) saveChoice\(choiceStorage\(\), product\.handle, \{ color: selectedColor, size: chosenSize \}\)/);
  // Stripe's Back address is the page's plain path, which names no colour, so the saved one is used.
  assert.equal(cartReturnUrl("https://a-ok.ai", "/products/a-ok-world-model-tee"), "https://a-ok.ai/products/a-ok-world-model-tee?cart=open");
});

// --- 3. The bar at the bottom ---------------------------------------------------------------------------

/** The bar, and its line with the total and the quantity. */
function pinnedBar(): { pinned: string; priceLine: string } {
  const bar = read("app/components/product/AddToCartButton.tsx");
  const pinned = bar.slice(bar.indexOf("{showPinnedBar && ("));
  const priceLine = pinned.match(/<p className="[^"]*font-mono text-sm">[\s\S]*?<\/p>/)?.[0] ?? "";
  assert.match(priceLine, /toFixed\(2\)[\s\S]*\{itemQuantity\}/, "the bar has a line with the total and the quantity");
  return { pinned, priceLine };
}

test("the bottom bar gives the colour its own line, so a quantity of 2 or more can't cut it off", () => {
  const { pinned, priceLine } = pinnedBar();
  assert.doesNotMatch(priceLine, /barLabel/, "the colour isn't on the price line");
  assert.match(pinned, /\{barLabel\?\.color && <p className="truncate[^"]*">\{barLabel\.color\}<\/p>\}/);
});

test("on a narrow phone the bottom bar's price line wraps, so the quantity is never cut to \"×…\"", () => {
  const { priceLine } = pinnedBar();
  // Either class keeps the line in one piece and cuts its end, which is the quantity.
  assert.doesNotMatch(priceLine, /truncate|whitespace-nowrap/);
  // A no-break space: the line may break before "×", never between it and the number.
  assert.match(priceLine, / · ×&nbsp;\{itemQuantity\}/);
});

// --- 4. The Chaser hoodie's note ------------------------------------------------------------------------

test("the Chaser hoodie's note says the size-up advice is for US customers", () => {
  assert.equal(GARMENTS.chaser.sizeUp, "European sizing: Printful suggests US customers order one size up.");
});

// --- 5. The Back address, checked as resolved -----------------------------------------------------------

test("the Back address is checked after '..' is resolved and the path decoded; it stays on this site", () => {
  const refused = [
    "/products/../checkout/success",
    "/products/../api/catalog",
    "/%2e%2e/api/catalog",
    "/%2E%2E/checkout",
    "/x/..//evil.example",
    "/%2F%2Fevil.example",
    "/%5Cevil.example",
    "/%61pi/catalog",
    "/products/../monthly-deals/success",
    "/%E0%A4%A",
  ];
  for (const path of refused) assert.equal(cartReturnUrl("https://a-ok.ai", path), undefined, path);
  // A '..' that ends on an ordinary page is that page, on this site.
  assert.equal(
    cartReturnUrl("https://a-ok.ai", "/products/a-ok-drift-tee/../a-ok-world-model-tee"),
    "https://a-ok.ai/products/a-ok-world-model-tee?cart=open"
  );
  assert.equal(cartReturnUrl("https://a-ok.ai", "/gift-guide"), "https://a-ok.ai/gift-guide?cart=open");
});

// --- 6. Agents sending three-letter country codes ------------------------------------------------------

test("the agent payment route knows the three-letter code of every country the shop can ship to", () => {
  const route = read("app/api/mpp/purchase/route.ts");
  const table = route.slice(route.indexOf("const THREE_LETTER_CODES"), route.indexOf("};", route.indexOf("const THREE_LETTER_CODES")));
  const mapped = Array.from(table.matchAll(/([A-Z]{3}): '([A-Z]{2})'/g), (m) => m[2]).sort();
  assert.deepEqual(mapped, [...SHIPPING_COUNTRIES, ...EUROPE_COUNTRIES].sort());
  // Read only as a whole code: no name, and no prefix.
  assert.match(route, /if \(Object\.hasOwn\(THREE_LETTER_CODES, code\)\) return THREE_LETTER_CODES\[code\];/);
});
