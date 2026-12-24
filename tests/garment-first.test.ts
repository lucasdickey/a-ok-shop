import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import {
  getAgentProducts,
  getAllProducts,
  getProductByHandle,
  heldBackPhotos,
  isHeldBackPhoto,
  type SimpleProduct,
} from "@/app/lib/catalog";
import { chatGptFeedItems } from "@/app/lib/chatgpt-feed";
import { buildGoogleFeedXml } from "@/app/lib/google-feed";
import { imageSitemapXml, productImageEntries } from "@/app/lib/image-sitemap";
import { MONTHLY_DEAL } from "@/app/lib/monthly-deal";
import { productPagePhotoOrder } from "@/app/lib/product-photo";
import { PAGE_CARDS } from "@/scripts/share-page-cards";

/*
 * Every shirt, hoodie and sweatshirt opens with the whole garment alone: its first picture, and the first of each colour,
 * show no person and are no close-up of the print. Lists, the cart, feeds, share cards and agents' pages all take one of
 * those two, so the catalog's order settles it for each of them. Close-ups and pictures of people may follow.
 */

/** Pictures of a garment alone whose description doesn't end "on its own" or call them a drawn mockup, each looked at. */
const ALONE_BY_SIGHT: ReadonlySet<string> = new Set(
  [
    "a-ok-all-angles-tee-natural-front.webp",
    "a-ok-all-angles-tee-white-front.webp",
    "a-ok-all-angles-tee-yellow-front.webp",
    "a-ok-baby-ape-little-operator-0.webp",
    "a-ok-baby-ape-little-operator-1.webp",
    "a-ok-blueprint-sweatshirt-team-royal-front.png",
    "a-ok-transformer-unit-exploded-view-tee-0.webp",
  ].map((name) => `/images/products/${name}`)
);

const isAlone = (photo: { url: string; altText?: string | null }) =>
  ALONE_BY_SIGHT.has(photo.url) || /, on its own(:|$)/.test(photo.altText ?? "") || /^Drawn mockup\b/.test(photo.altText ?? "");
const isCloseUp = (photo: { altText?: string | null; presentation?: string }) =>
  photo.presentation === "chest-detail" || /\bclose-up\b|\bup close\b|'s print\b/i.test(photo.altText ?? "");
const showsPerson = (photo: { altText?: string | null }) => /\b(worn|wearing|on a model|person)\b/i.test(photo.altText ?? "");

const garments = getAllProducts().filter((product) => /shirt|hoodie/i.test(product.productType));
const colorsOf = (product: SimpleProduct) => product.options?.find((option) => option.name === "Color")?.values ?? [];

test("every garment's first picture, and the first of each colour it is sold in, is the whole garment alone", () => {
  assert.ok(garments.length > 50, `${garments.length} garments`);
  for (const product of garments) {
    const photos = product.images.edges.map(({ node }) => node);
    for (const order of [photos, productPagePhotoOrder(photos)]) {
      assert.ok(isAlone(order[0]) && !isCloseUp(order[0]), `${product.handle} opens with ${order[0].url} (${order[0].altText})`);
      for (const color of colorsOf(product)) {
        const first = order.find((photo) => photo.color === color);
        assert.ok(first, `${product.handle} has no picture in ${color}`);
        assert.ok(isAlone(first) && !isCloseUp(first), `${product.handle} in ${color} opens with ${first.url} (${first.altText})`);
      }
    }
  }
});

test("pictures of people come after every garment picture", () => {
  for (const product of garments) {
    const photos = product.images.edges.map(({ node }) => node);
    const firstPerson = photos.findIndex(showsPerson);
    if (firstPerson === -1) continue;
    assert.ok(photos.slice(firstPerson).every(showsPerson), `${product.handle} shows a garment after a person`);
  }
});

test("pictures worn by a model are held back everywhere, with their entries, files and feed copies kept", () => {
  const heldBack = heldBackPhotos();
  assert.ok(heldBack.length > 100, `${heldBack.length} held back`);
  const lists = {
    "the shop": getAllProducts(),
    "agents' lists": getAgentProducts(),
    "a product page": heldBack.map(({ handle }) => getProductByHandle(handle)!),
    "a paid order": heldBack.map(({ handle }) => getProductByHandle(handle, { includeArchived: true })!),
  };
  for (const [where, products] of Object.entries(lists)) {
    for (const product of products) {
      const shown = product.images.edges.filter(({ node }) => isHeldBackPhoto(node)).map(({ node }) => node.url);
      assert.deepEqual(shown, [], `${where}: ${product.handle}`);
      assert.ok(product.images.edges.length > 0, `${where}: ${product.handle} has no picture left`);
    }
  }
  const pages = JSON.stringify([buildGoogleFeedXml(), chatGptFeedItems(), imageSitemapXml(productImageEntries())]);
  for (const { url } of heldBack) {
    assert.ok(!pages.includes(url), `${url} is in a feed or the image sitemap`);
    // Feeds, search engines and old emails may still ask for these addresses.
    assert.ok(existsSync(`public${url}`), url);
    const copy = `public/images/feed-photos/${url.split("/").pop()!.replace(/\.webp$/, ".jpg")}`;
    assert.ok(existsSync(copy), copy);
  }
});

test("the monthly deal and the shop's own pages' share cards show the garment alone too", () => {
  const byUrl = new Map(getAllProducts().flatMap((product) => product.images.edges.map(({ node }) => [node.url, node] as const)));
  for (const url of [...MONTHLY_DEAL.images, ...PAGE_CARDS.map((card) => card.photo).filter((photo) => photo.startsWith("/images/products/"))]) {
    const photo = byUrl.get(url);
    assert.ok(photo && isAlone(photo), url);
  }
});

test("the design tool photographs a garment on its own, and sells no photo taken any other way", () => {
  const astra = readFileSync("scripts/chaos-monkeys/lib/astra.ts", "utf8");
  assert.equal(astra.match(/\$\{ALONE\}/g)?.length, 2, "both photo prompts ask for the garment on its own");
  assert.doesNotMatch(astra, /\bModel: \$\{/, "no prompt describes a person");
  const chaos = readFileSync("scripts/chaos-monkeys/chaos.ts", "utf8");
  assert.match(chaos, /offered\.filter\(\(m\) => !m\.web \|\| !m\.alone\)/);
  assert.match(chaos, /p\.photos\.some\(\(photo\) => !photo\.web \|\| !photo\.alone\)/);
});
