import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { digitalSourceType } from "@/scripts/chaos-monkeys/lib/ai-photo";
import { canadaSizesSentence, describeProduct } from "@/app/lib/agent-docs";
import { getAllProducts } from "@/app/lib/catalog";
import { addBusinessDays } from "@/app/lib/christmas-delivery";
import { BUSINESS_DAYS_LINE } from "@/app/lib/delivery-time";
import { PRESS_UNRECORDED_PHOTOS, aiPhotoCaption } from "@/app/lib/press";
import { dollarsNote } from "@/app/lib/shipping";
import { canadaSizesNote, isUsOnly } from "@/app/lib/us-only";

/*
 * Facts that people reading the shop's pages for the first time got wrong (22 December 2026), because our own
 * wording left them out: that XS goes to Canada in Black only, that two of the same tee make a set, that the people
 * in the pictures aren't real, that prices are in US dollars and that business days leave out public holidays. The
 * set sentences are checked against checkout in tests/sets.test.ts and tests/agent-text-canada-and-sets.test.ts.
 */

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const products = getAllProducts();

test("every page that says US-only pieces are marked above also says which sizes reach Canada", () => {
  const pages = readdirSync(path.join(root, "app"), { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".tsx"))
    .map((file) => `app/${file.split(path.sep).join("/")}`)
    .filter((file) => read(file).includes("marked above"));
  assert.ok(pages.length >= 5, `found ${pages.join(", ")}`);
  for (const page of [...pages, "app/shipping/page.tsx"]) {
    assert.match(read(page), /(marked above|your cart can go to)\."\}\s+\{canadaSizesSentence\(\)\}/, page);
  }
  assert.match(read("app/agents/page.tsx"), /\{agentsShippingLine\(\)\}\s+\{canadaSizesSentence\(\)\}/);
  assert.match(canadaSizesSentence(), /^ Size \w+ ships to /, "a size is kept to the US in some color today");
});

test("beside a size menu, the note for Canada is true of that product in every color and size it sells", () => {
  let noted = 0;
  for (const product of products) {
    const { handle } = product;
    const { colors, sizesByColor } = describeProduct(product);
    const note = canadaSizesNote([{ handle, sizesByColor }]);
    if (note) noted += 1;
    const claims = new Map(
      Array.from(note.matchAll(/Size (\w+) ships to (?:Canada in (.+?) only|the US only)\./g), ([, size, named]) => [
        size,
        named ? named.split(/, | and /) : [],
      ])
    );
    for (const color of colors.filter((name) => !isUsOnly(handle, name))) {
      for (const size of sizesByColor[color]) {
        const saysCanada = claims.get(size)?.includes(color) ?? true;
        assert.equal(saysCanada, !isUsOnly(handle, color, size), `${handle} in ${color}, ${size}: ${note}`);
      }
    }
  }
  assert.ok(noted > 0 && noted < products.length, `${noted} products carry the note`);
});

test("the gift cards and the product page show that note right after their size menu, to visitors in Canada only", () => {
  const notice = read("app/components/ShippingNotice.tsx");
  assert.match(notice, /useVisitorCountry\(\) === 'CA' \? canadaSizesNote\(\[product\]\) : ''/);
  const card = read("app/gift-guide/GiftPickCard.tsx");
  assert.ok(card.indexOf("<CanadaSizesNote") > card.indexOf("-size`}"));
  const page = read("app/products/[handle]/ProductPageClient.tsx");
  assert.match(page, /<SizeSelector[^<]*\/>\s+\)\}\s+\{isClothingItem && hasSizeOptions && \(\s+<CanadaSizesNote/);
});

test("a product page says a picture is AI-made, and its person not real, exactly when the picture's file says so", () => {
  let made = 0;
  for (const product of products) {
    for (const { node } of product.images.edges) {
      const caption = aiPhotoCaption(node);
      // A picture an image model made whole, an AI-made empty garment with the real print on it, or Yellow All Angles,
      // which it redrew from a mockup (artwork/all-angles-yellow/README.md).
      const alone = /, on its own(:|$)/.test(node.altText ?? "");
      const marked = digitalSourceType(readFileSync(path.join(root, "public", node.url))) !== null;
      assert.equal(caption !== null, marked, `${product.handle}: ${node.url}`);
      // A garment on its own has no person in it, so nothing is said about one.
      if (marked) assert.equal(caption, alone ? "AI-made picture." : "AI-made picture. The person isn't real.", node.url);
      if (marked) made += 1;
      // Nothing is claimed about the photos whose origin no record states.
      if (PRESS_UNRECORDED_PHOTOS.has(node.url)) assert.equal(caption, null, node.url);
    }
  }
  assert.ok(made > 0);
  const caption = aiPhotoCaption({ altText: "Red Tee, worn by a model" }) ?? "";
  assert.match(caption, /AI-made/);
  assert.match(caption, /The person isn't real\./);
  // It follows a caption ending "worn by a model": a second "model" made readers stop.
  assert.doesNotMatch(caption, /model/i);

  assert.match(read("app/products/[handle]/page.tsx"), /aiCaption: aiPhotoCaption\(node\)/);
  // The product cards say it under the picture they show, and the home page's big first picture in the ticket below it.
  const card = read("app/components/product/ProductCard.tsx");
  assert.match(card, /aiCaption = photo \? aiPhotoCaption\(photo\) : null/);
  assert.match(card, /\{aiCaption && <span [^>]*>\{aiCaption\}<\/span>\}/);
  const home = read("app/page.tsx");
  assert.match(home, /heroAiCaption = heroImage \? aiPhotoCaption\(heroImage\) : null/);
  assert.match(home, /\{heroAiCaption && <span [^>]*>\{heroAiCaption\}<\/span>\}/);
  const client = read("app/products/[handle]/ProductPageClient.tsx");
  assert.match(client, /\{selectedImage\?\.aiCaption && <p[^>]*>\{selectedImage\.aiCaption\}<\/p>\}/);
  // So does every "goes with" box: on the product page, on the thank-you pages, and the cart's two suggestions.
  for (const file of ["product/GoesWith", "OrderPicks", "cart/GoesWithCart", "cart/FreeShippingPick"]) {
    const box = read(`app/components/${file}.tsx`);
    assert.match(box, /aiCaption = image \? aiPhotoCaption\(\{ altText: image\.alt \}\) : null/, file);
    assert.match(box, /\{aiCaption && <span [^>]*>\{aiCaption\}<\/span>\}/, file);
    assert.doesNotMatch(box, /from '@\/app\/lib\/(press|catalog)'/, file);
  }
  // The press page's list reads the whole catalog, which must stay out of the browser.
  assert.doesNotMatch(client, /from '@\/app\/lib\/(press|catalog)'/);
});

test("a visitor in Canada is told that prices are in US dollars, on the product page and in the cart", () => {
  assert.equal(dollarsNote("CA"), "Prices are in US dollars.");
  assert.equal(dollarsNote("ca"), "Prices are in US dollars.");
  for (const country of ["US", "GB", "", null, undefined]) assert.equal(dollarsNote(country), null);
  assert.match(read("app/components/ShippingNotice.tsx"), /const dollars = dollarsNote\(country\);[\s\S]*\{dollars \? ` \$\{dollars\}` : ''\}/);
  for (const file of ["app/products/[handle]/ProductPageClient.tsx", "app/components/cart/CartDrawer.tsx"]) {
    assert.match(read(file), /<ShippingNotice/, file);
  }
});

test("the shipping page says business days are weekdays and leave out public holidays, and still promises no more", () => {
  assert.equal(BUSINESS_DAYS_LINE, "Business days are Monday to Friday, not counting public holidays.");
  assert.equal(addBusinessDays("2027-02-05", 1), "2027-02-08", "the shop's own count goes from Friday to Monday");
  assert.match(read("app/shipping/page.tsx"), /\{BUSINESS_DAYS_LINE\} These times are our print partner&apos;s estimates, not guarantees\./);
});

test("the shipping page, the agents page and the gift guide give the price of two tees, from the set rules", () => {
  for (const file of ["app/shipping/page.tsx", "app/agents/page.tsx", "app/gift-guide/page.tsx"]) {
    assert.match(read(file), /const sets = agentSetLine\(\);[\s\S]*\{sets && <li>\{sets\}<\/li>\}/, file);
  }
});
