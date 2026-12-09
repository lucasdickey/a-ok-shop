import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { getAllProducts, type SimpleProduct } from "@/app/lib/catalog";
import { giftGuideSections } from "@/app/lib/gift-guide";
import { cartLineFor, lineInputs, linePriceText, quickAddOptions } from "@/app/lib/cart-line";
import { toCardProduct } from "@/app/lib/card-product";
import { pickGoesWithCart, toGoesWithCard } from "@/app/lib/goes-with";
import { cartSizePreferences, pickColor, presetPickSize } from "@/app/lib/goes-with-card";
import { sizesInColor } from "@/app/lib/sizes";
import { cardPhotoSizes, photoCopyWidths, productPagePhotoSizes, productPhotoUrl } from "@/app/lib/product-photo";
import { PIXEL_FADE_PATH, pixelFadeSvg } from "@/app/lib/pixel-fade";
import sized from "@/app/data/sized-product-photos.json";

/*
 * Launch pages made light for phones on slow mobile data (9 December 2026): list pages send a card's
 * worth of each product, not the whole record; the cards' halftone is one shared file; product photos
 * have phone-sized copies. And two cart snags: a line at quantity 2+ showed the single price, and the
 * cart's "Goes with your cart" picks started blank, Add greyed, when the cart held several sizes.
 */

const read = (path: string) => readFileSync(path, "utf8");
const catalog = getAllProducts();
const byHandle = (handle: string) => {
  const product = catalog.find((p) => p.handle === handle);
  assert.ok(product, `${handle} is in the catalog`);
  return product;
};

// --- Cart line total ---------------------------------------------------------------------------------

test("a cart line shows its total, with the single price as 'each' from a quantity of 2", () => {
  assert.deepEqual(linePriceText(30, 1), { total: "$30.00" });
  assert.deepEqual(linePriceText(30, 2), { total: "$60.00", each: "$30.00 each" });
  assert.deepEqual(linePriceText(29.99, 3), { total: "$89.97", each: "$29.99 each" });
  assert.deepEqual(linePriceText(65, 20), { total: "$1300.00", each: "$65.00 each" });
});

test("the cart drawer shows the line total, not the single price", () => {
  const drawer = read("app/components/cart/CartDrawer.tsx");
  assert.match(drawer, /linePriceText\(item\.price, item\.quantity\)\.total/);
  assert.doesNotMatch(drawer, /\$\{item\.price\.toFixed\(2\)\}/);
});

// --- "Goes with your cart" comes ready to add -------------------------------------------------------------

test("the cart's sizes, best first: one size, else the one held most, a tie to the line added last", () => {
  assert.deepEqual(cartSizePreferences([{ size: "M", quantity: 1 }]), ["M"]);
  assert.deepEqual(cartSizePreferences([{ size: "M", quantity: 1 }, { size: "M", quantity: 3 }]), ["M"]);
  assert.deepEqual(cartSizePreferences([{ size: "M", quantity: 1 }, { size: "L", quantity: 2 }]), ["L", "M"]);
  assert.deepEqual(cartSizePreferences([{ size: "L", quantity: 2 }, { size: "M", quantity: 1 }]), ["L", "M"]);
  assert.deepEqual(cartSizePreferences([{ size: "M", quantity: 1 }, { size: "L", quantity: 1 }]), ["L", "M"]);
  assert.deepEqual(cartSizePreferences([{ size: "M" }, {}, { size: undefined, quantity: 4 }]), ["M"]);
  assert.deepEqual(cartSizePreferences([{ quantity: 2 }]), []);
});

test("a pick presets the first of the cart's sizes that it sells", () => {
  assert.equal(presetPickSize(["S", "M", "L"], ["XL", "M"]), "M");
  assert.equal(presetPickSize(["S", "M", "L"], ["L", "M"]), "L");
  assert.equal(presetPickSize(["S", "M"], ["2XL"]), "");
  assert.equal(presetPickSize([], ["M"]), "");
});

test("with several items in different sizes, every sized pick comes ready to add", () => {
  // The same row logic as the cart (app/components/cart/GoesWithCart.tsx), on real carts.
  const carts: Array<Array<{ handle: string; size: string; quantity: number }>> = [
    [
      { handle: "a-ok-local-minimum-tee", size: "M", quantity: 1 },
      { handle: "a-ok-temperature-zero-tee", size: "L", quantity: 1 },
    ],
    [
      { handle: "a-ok-for-america", size: "XL", quantity: 1 },
      { handle: "a-ok-sovereign-tee", size: "S", quantity: 2 },
      { handle: "a-ok-flops-tee", size: "M", quantity: 1 },
    ],
  ];
  let sizedPicks = 0;
  for (const cartLines of carts) {
    const inCart = cartLines.map((line) => byHandle(line.handle));
    const picks = pickGoesWithCart(inCart, catalog).map(({ product, reason }) =>
      toGoesWithCard(product, reason, { withVariants: true })
    );
    assert.ok(picks.length > 0, `picks for ${cartLines.map((l) => l.handle).join(" + ")}`);
    const cartSizes = cartSizePreferences(cartLines);
    // Before: no preset unless every line shared one size.
    assert.ok(new Set(cartLines.map((l) => l.size)).size > 1);
    for (const pick of picks) {
      if (pick.sizes.length === 0) continue;
      sizedPicks++;
      const color = pickColor(pick, []);
      const sizes = sizesInColor(pick.sizes, pick.variants ?? [], color);
      const size = presetPickSize(sizes, cartSizes);
      assert.ok(size, `${pick.handle} has a preset size`);
      assert.equal(size, cartSizes.find((s) => sizes.includes(s)));
      const variant = pick.variants?.find(
        (v) => (!color || !v.color || v.color === color) && v.size === size
      );
      assert.ok(variant, `${pick.handle} has a variant for ${color ?? "its colour"} ${size}`);
    }
  }
  assert.ok(sizedPicks > 0);
});

test("the cart row uses the cart's sizes, not only a size every line shares", () => {
  const row = read("app/components/cart/GoesWithCart.tsx");
  assert.match(row, /cartSizes=\{cartSizePreferences\(cart\)\}/);
  assert.match(row, /presetPickSize\(sizes, cartSizes\)/);
  assert.doesNotMatch(row, /sizes\.length === 1 \? sizes\[0\] : undefined/);
});

// --- Card products: light, and the same to the shopper -----------------------------------------------------

const giftProducts = () => giftGuideSections().flatMap((section) => section.items.map((item) => item.product));

test("a card product offers the same colours, sizes and cart lines as the full product", () => {
  for (const product of [...giftProducts(), ...catalog]) {
    const card = toCardProduct(product);
    const full = quickAddOptions(product);
    const slim = quickAddOptions(card);
    assert.equal(slim === null, full === null, product.handle);
    if (!full || !slim) continue;
    assert.deepEqual(slim.colors, full.colors, product.handle);
    assert.equal(slim.startColor, full.startColor, product.handle);
    for (const color of [null, ...full.colors]) {
      assert.deepEqual(slim.sizesIn(color), full.sizesIn(color), `${product.handle} ${color}`);
      for (const size of full.sizesIn(color)) {
        assert.deepEqual(
          cartLineFor({ product: card, ...lineInputs(card), color, size }),
          cartLineFor({ product, ...lineInputs(product), color, size }),
          `${product.handle} ${color} ${size}`
        );
      }
    }
  }
});

test("a card product keeps what the card shows and drops the rest", () => {
  const product = byHandle("a-ok-local-minimum-tee");
  const card = toCardProduct(product);
  assert.equal(card.title, product.title);
  assert.equal(card.handle, product.handle);
  assert.deepEqual(card.priceRange, product.priceRange);
  assert.deepEqual(card.tags, product.tags);
  assert.equal(card.productType, product.productType);
  assert.deepEqual(
    card.images.edges.map((e) => [e.node.url, e.node.altText, e.node.color, e.node.presentation]),
    product.images.edges.map((e) => [e.node.url, e.node.altText, e.node.color, e.node.presentation])
  );
  // Each photo's own size, for its `sizes` hint (app/lib/product-photo.ts).
  for (const { node } of card.images.edges) {
    assert.ok(node.width && node.height, `${node.url} has its size`);
  }
  const json = JSON.stringify(card);
  for (const dropped of ["description", "stripePriceId", "sku", "seo", "compareAtPrice", "printful"]) {
    assert.ok(!json.includes(`"${dropped}"`), `no ${dropped}`);
  }
  // A list of 20 gift guide cards: about half the full records (86 KB against 173 KB today).
  const full = JSON.stringify(giftProducts()).length;
  const slim = JSON.stringify(giftProducts().map(toCardProduct)).length;
  assert.ok(slim < full * 0.6, `${slim} < ${full} * 0.6`);
});

test("list pages hand cards a card product, not the whole record", () => {
  assert.match(read("app/gift-guide/page.tsx"), /product=\{toCardProduct\(item\.product\)\}/);
  assert.match(read("app/team-orders/page.tsx"), /product=\{toCardProduct\(item\.product\)\}/);
  assert.match(read("app/page.tsx"), /product=\{toCardProduct\(product\)\}/);
  assert.match(read("app/products/page.tsx"), /products=\{products\.map\(toCardProduct\)\}/);
});

// --- Phone-sized photos -------------------------------------------------------------------------------------

const SIZED: Record<string, number[]> = sized;

test("a photo is sent as the smallest copy at least as wide as asked, else as it is", () => {
  const photo = "/images/products/a-ok-local-minimum-tee-red.webp";
  assert.deepEqual(photoCopyWidths(photo), [384, 640, 1080]);
  assert.equal(productPhotoUrl(photo, 256), "/images/products/sized/384/a-ok-local-minimum-tee-red.webp");
  assert.equal(productPhotoUrl(photo, 384), "/images/products/sized/384/a-ok-local-minimum-tee-red.webp");
  assert.equal(productPhotoUrl(photo, 640), "/images/products/sized/640/a-ok-local-minimum-tee-red.webp");
  assert.equal(productPhotoUrl(photo, 828), "/images/products/sized/1080/a-ok-local-minimum-tee-red.webp");
  assert.equal(productPhotoUrl(photo, 1080), "/images/products/sized/1080/a-ok-local-minimum-tee-red.webp");
  assert.equal(productPhotoUrl(photo, 1200), photo);
  assert.equal(productPhotoUrl("/images/products/AOK-for-america-large.png", 384), "/images/products/sized/384/AOK-for-america-large.webp");
  assert.equal(productPhotoUrl("/images/products/not-a-photo.webp", 384), "/images/products/not-a-photo.webp");
  assert.equal(productPhotoUrl("/images/other/a-ok-local-minimum-tee-red.webp", 384), "/images/other/a-ok-local-minimum-tee-red.webp");
  assert.equal(productPhotoUrl("https://example.com/a.webp", 384), "https://example.com/a.webp");
});

test("every listed copy is on disk, and every copy on disk is listed", () => {
  const listed = new Set<string>();
  for (const [name, widths] of Object.entries(SIZED)) {
    assert.ok(existsSync(`public/images/products/${name}`), `${name} exists`);
    for (const width of widths) {
      const copy = `public${productPhotoUrl(`/images/products/${name}`, width)}`;
      assert.ok(existsSync(copy), `${copy} exists`);
      listed.add(copy);
    }
  }
  for (const width of [384, 640, 1080]) {
    for (const file of readdirSync(`public/images/products/sized/${width}`)) {
      assert.ok(listed.has(`public/images/products/sized/${width}/${file}`), `${width}/${file} is listed`);
    }
  }
});

test("every catalog photo has phone-sized copies (run scripts/make-phone-photos.py after adding photos)", () => {
  const missing = catalog
    .flatMap((product: SimpleProduct) => product.images.edges.map((edge) => edge.node.url))
    .filter((url) => url.startsWith("/images/products/") && photoCopyWidths(url).length === 0);
  assert.deepEqual(Array.from(new Set(missing)), []);
});

test("product photos on cards, product pages and picks go through ProductPhoto", () => {
  for (const path of [
    "app/components/product/ProductCard.tsx",
    "app/components/product/GoesWith.tsx",
    "app/components/OrderPicks.tsx",
    "app/products/[handle]/ProductPageClient.tsx",
  ]) {
    const source = read(path);
    assert.match(source, /<ProductPhoto/, path);
    assert.doesNotMatch(source, /<Image\b/, path);
  }
  // On phones a card or the main photo is the screen less the page's 40px of margins: a phone that
  // asks for the full screen width (1081px on a Pixel 7) would get the full photo, not the 1080 copy.
  // The hints live in app/lib/product-photo.ts (tests/sharp-desktop-photos.test.ts).
  assert.match(cardPhotoSizes(), /^\(max-width: 720px\) calc\(100vw - 40px\)/);
  assert.match(productPagePhotoSizes(), /^\(max-width: 767px\) calc\(100vw - 40px\)/);
  const home = read("app/page.tsx");
  assert.match(home, /<ProductPhoto\s+src=\{heroImage\.url\}/);
  assert.match(home, /<ProductPhoto\s+src=\{clubImage\.url\}/);
});

// --- The cards' halftone ------------------------------------------------------------------------------------

test("the halftone is one shared file, built from the same pattern", () => {
  assert.equal(read(`public${PIXEL_FADE_PATH}`), pixelFadeSvg());
  const fade = read("app/components/PixelFade.tsx");
  assert.ok(fade.includes(PIXEL_FADE_PATH));
  assert.doesNotMatch(fade, /<svg/);
});
