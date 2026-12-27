import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildProductJsonLd, productJsonLdOffers } from "@/app/lib/agent-docs";
import { getAllProducts, getProductByHandle, type SimpleProduct } from "@/app/lib/catalog";
import { getChaosMonkeys } from "@/app/lib/chaos-monkeys";
import { currentShareCard, GAME_SHARE_IMAGE, productShareImage, productShareMetadata, SHARE_CARD_SIZE, SITE_SHARE_IMAGE } from "@/app/lib/share";
// Kept on its own line so it merges beside other changes to the import above.
import { shareCardSizeRange } from "@/app/lib/share";
import { SITE_URL } from "@/app/lib/site";
import { isUsOnly } from "@/app/lib/us-only";
import { LAUNCH_LINKS, pathOf } from "@/scripts/launch-links";
import { readPublicPhoto, sharePhotoChanged, sharePhotoHash } from "@/scripts/share-photo-hash";
import { PAGE_CARD_RECORDS, PAGE_CARDS, pageCardChanged } from "@/scripts/share-page-cards";
import { FREE_SHIPPING_THRESHOLD_CENTS } from "@/app/lib/shipping";

// A shared link to the shop should unfold into a card: a picture that loads, at its stated
// size, with a title and a description. These tests read the catalog, the cards' record and
// the picture files; scripts/check-share-cards.ts reads the same tags from a running site.

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const publicFile = (url: string) => path.join(root, "public", decodeURIComponent(new URL(url, SITE_URL).pathname));

/** Width and height of a PNG, JPEG or WebP file, read from its header. */
function imageSize(file: string): { width: number; height: number } {
  const b = readFileSync(file);
  if (b.readUInt32BE(0) === 0x89504e47) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i < b.length; ) {
      const marker = b[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
      }
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  if (b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") {
    const chunk = b.toString("ascii", 12, 16);
    if (chunk === "VP8X") return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
    if (chunk === "VP8L") {
      const bits = b.readUInt32LE(21);
      return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
    }
    if (chunk === "VP8 ") return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
  }
  throw new Error(`Can't read the size of ${file}`);
}

/** The picture a page's card shows, and the size its tags state. */
function assertPictureLoads(image: { url: string; width: number; height: number }, where: string) {
  const file = publicFile(image.url);
  assert.ok(existsSync(file), `${where}: picture ${image.url} is not in public/`);
  assert.deepEqual(imageSize(file), { width: image.width, height: image.height }, `${where}: picture size differs from its tags`);
  // X takes pictures up to 5 MB; small ones unfold faster.
  assert.ok(statSync(file).size < 1024 * 1024, `${where}: picture is over 1 MB`);
}

test("every product on sale has a card drawn from it as it is now", () => {
  // Out of date: another name, line, price, photo path or size range (currentShareCard), or the
  // same photo path with other bytes in the file, as when a photo is replaced under its own name.
  const stale = getAllProducts()
    .filter((product) => {
      const card = currentShareCard(product);
      return !card || sharePhotoChanged(card);
    })
    .map((p) => p.handle);
  assert.deepEqual(stale, [], `Run "npm run share-cards -- ${stale.join(" ")}" to draw these cards`);
  for (const product of getAllProducts()) {
    const card = currentShareCard(product)!;
    assert.deepEqual({ width: card.width, height: card.height }, SHARE_CARD_SIZE);
    assertPictureLoads({ url: card.file, width: card.width, height: card.height }, product.handle);
  }
});

test("the site-wide card exists at its stated size", () => {
  assertPictureLoads(SITE_SHARE_IMAGE, "site-wide card");
});

test("a product page's tags carry full addresses, a large card, the price and the page's own address", () => {
  for (const product of getAllProducts()) {
    const metadata = productShareMetadata(product);
    const og = metadata.openGraph as { url: string; title: string; images: Array<{ url: string; width: number; height: number }> };
    const twitter = metadata.twitter as { card: string; images: Array<{ url: string }> };
    const price = `$${Number(product.priceRange.minVariantPrice.amount)}`;
    assert.equal(og.url, `${SITE_URL}/products/${product.handle}`);
    assert.equal((metadata.alternates as { canonical: string }).canonical, og.url);
    assert.match(og.images[0].url, /^https:\/\//, `${product.handle}: picture address is not a full address`);
    assert.ok(og.images[0].width > 0 && og.images[0].height > 0);
    assert.equal(twitter.card, "summary_large_image");
    assert.equal(twitter.images[0].url, og.images[0].url);
    assert.ok(og.title.endsWith(price), `${product.handle}: card title "${og.title}" lacks ${price}`);
    assert.ok(metadata.description, `${product.handle}: no description`);
    assert.equal(metadata.other?.["product:price:amount"], Number(product.priceRange.minVariantPrice.amount).toFixed(2));
  }
});

test("a card drawn before a price change is never shown", () => {
  const product = getProductByHandle("a-ok-long-context-tee") as SimpleProduct;
  assert.notEqual(productShareImage(product), SITE_SHARE_IMAGE);
  const repriced = { ...product, priceRange: { minVariantPrice: { amount: "31.00", currencyCode: "USD" } } };
  assert.equal(productShareImage(repriced), SITE_SHARE_IMAGE);
});

test("a photo replaced under the same file name makes its card out of date", () => {
  // The Mixture of Apes tee's photo was replaced on 10 Dec under the same name, and its share
  // card kept showing the old, paler shirt for a week: the path matched, so the card passed.
  const product = getProductByHandle("a-ok-long-context-tee") as SimpleProduct;
  const card = currentShareCard(product)!;
  assert.ok(card, "the Long Context Tee's card should be current today");
  const photo = readPublicPhoto(card.photo);
  assert.equal(card.photoHash, sharePhotoHash(photo));
  assert.equal(sharePhotoChanged(card), false);
  // The same path, now holding other bytes: one pixel's worth of change is enough.
  const replaced = Buffer.from(photo);
  replaced[replaced.length - 1] ^= 0xff;
  assert.equal(sharePhotoChanged(card, () => replaced), true);
  // A record drawn before fingerprints were kept counts as out of date too.
  assert.equal(sharePhotoChanged({ photo: card.photo }), true);
});

test("every page card is drawn from its page's words and photo as they are now", () => {
  // Out of date: other words, another photo path, or the same path with other bytes in the file.
  // On 18 Dec four topic page cards were found stale this way: photos replaced, pages renamed.
  const stale = PAGE_CARDS.filter((card) => pageCardChanged(card, PAGE_CARD_RECORDS[card.id])).map((card) => card.id);
  assert.deepEqual(stale, [], `Run "npm run share-cards -- ${stale.join(" ")}" to draw these cards`);
  for (const card of PAGE_CARDS) assertPictureLoads({ url: card.file, ...SHARE_CARD_SIZE }, `${card.id} page card`);
  assert.equal(new Set(PAGE_CARDS.map((card) => card.file)).size, PAGE_CARDS.length, "two page cards share a file");
});

test("a page card's replaced photo or changed words make it out of date", () => {
  const card = PAGE_CARDS.find((c) => c.id === "gift-guide")!;
  const record = PAGE_CARD_RECORDS[card.id];
  assert.equal(pageCardChanged(card, record), false, "the gift guide's card should be current today");
  // The same path, now holding other bytes.
  const replaced = Buffer.from(readPublicPhoto(card.photo));
  replaced[replaced.length - 1] ^= 0xff;
  assert.equal(pageCardChanged(card, record, () => replaced), true);
  // Any word drawn on it, as when a page is renamed.
  assert.equal(pageCardChanged({ ...card, kind: "Gifts" }, record), true);
  assert.equal(pageCardChanged({ ...card, line: `${card.line}!` }, record), true);
  assert.equal(pageCardChanged({ ...card, slipTop: [card.slipTop[0], "a-ok.ai/gifts"] }, record), true);
  assert.equal(pageCardChanged({ ...card, fit: "cover" }, record), true);
  assert.equal(pageCardChanged({ ...card, crop: { left: 0, top: 0, width: 1, height: 0.5 } }, record), true);
  // Another photo, or no record at all.
  assert.equal(pageCardChanged({ ...card, photo: "/images/products/a-ok-temperature-zero-tee-black.webp" }, record), true);
  assert.equal(pageCardChanged(card, undefined), true);
});

test("a card drawn before a change of sizes on sale is never shown", () => {
  // The Operator Turnaround hoodie's card said XS–2XL for weeks after its blank lost XS: the
  // record now keeps the size range drawn on the slip, so a card that names a size checkout
  // won't sell is out of date like one with an old price.
  const product = getProductByHandle("a-ok-long-context-tee") as SimpleProduct;
  assert.equal(shareCardSizeRange(product), "XS–2XL");
  assert.ok(currentShareCard(product), "the Long Context Tee's card should be current today");
  const isXs = (node: SimpleProduct["variants"]["edges"][number]["node"]) =>
    node.selectedOptions?.some((o) => o.name.toLowerCase() === "size" && o.value === "XS");
  const noXs = {
    ...product,
    variants: { ...product.variants, edges: product.variants.edges.map(({ node }) => ({ node: { ...node, availableForSale: isXs(node) ? false : node.availableForSale } })) },
  };
  assert.equal(shareCardSizeRange(noXs), "S–2XL");
  assert.equal(currentShareCard(noXs), null);
  assert.equal(productShareImage(noXs), SITE_SHARE_IMAGE);
  const noXl = { ...product, supportedSizes: ["XS", "S", "M", "L", "XL"] };
  assert.equal(currentShareCard(noXl), null, "a blank that stops at XL makes the card out of date too");
});

test("every launch link opens a page whose card picture loads", () => {
  for (const link of LAUNCH_LINKS) {
    const page = pathOf(link);
    const handle = page.match(/^\/products\/([^/]+)$/)?.[1];
    if (handle) {
      const product = getProductByHandle(handle);
      assert.ok(product && !product.archived, `${link}: product not on sale`);
      assert.ok(currentShareCard(product), `${link}: card missing or out of date`);
      assertPictureLoads(productShareImage(product), link);
    } else if (page === "/chaos-monkeys") {
      const latest = getChaosMonkeys()[0];
      assertPictureLoads({ url: latest.image, width: latest.width, height: latest.height }, link);
    } else if (page === "/game") {
      assertPictureLoads(GAME_SHARE_IMAGE, link);
    } else {
      assert.ok(["/", "/products"].includes(page), `${link}: no card check for this page; add one`);
    }
  }
});

test("product search data matches the catalog's price and the checkout's shipping", () => {
  for (const product of getAllProducts()) {
    const data = buildProductJsonLd(product);
    const amount = Number(product.priceRange.minVariantPrice.amount);
    const colors = product.options?.find((o) => o.name.toLowerCase() === "color")?.values ?? [];
    // One offer for a product with no Google feed items; else one per colour and size, each naming its colour.
    const offers = productJsonLdOffers(data).map((offer, i) => ({
      offer,
      color: data["@type"] === "ProductGroup" ? data.hasVariant[i].color : undefined,
    }));
    assert.ok(offers.length > 0, product.handle);
    for (const { offer, color } of offers) {
      const at = `${product.handle}${color ? ` in ${color}` : ""}`;
      const price = Number(offer.price);
      if (data["@type"] === "Product") assert.equal(offer.price, amount.toFixed(2), at);
      else assert.ok(price >= amount, `${at}: ${offer.price} is below the product's lowest price`);
      assert.equal(offer.priceCurrency, product.priceRange.minVariantPrice.currencyCode);
      // The US rate comes first, then Canada where the colour goes there, then express and any open European country.
      const home = offer.shippingDetails[0];
      assert.equal(home.shippingRate.value, price * 100 >= FREE_SHIPPING_THRESHOLD_CENTS ? "0.00" : "9.99", at);
      const countries = offer.shippingDetails.map((d) => d.shippingDestination[0].addressCountry);
      assert.equal(countries[0], "US", at);
      const canadaPossible = color
        ? !isUsOnly(product.handle, color)
        : colors.length > 0
          ? colors.some((c) => !isUsOnly(product.handle, c))
          : !isUsOnly(product.handle);
      if (isUsOnly(product.handle)) assert.ok(!countries.includes("CA"), `${at} ships to the US only`);
      if (!canadaPossible) assert.ok(!countries.includes("CA"), `${at}: Canada listed but it doesn't ship there`);
      assert.equal(offer.hasMerchantReturnPolicy.returnPolicyCategory, "https://schema.org/MerchantReturnNotPermitted");
    }
  }
});
