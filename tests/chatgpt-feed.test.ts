import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { getAllProducts } from "@/app/lib/catalog";
import {
  buildChatGptFeedJsonl,
  CHATGPT_FEED_PATH,
  chatGptFeedItems,
  chatGptFeedRows,
  type ChatGptFeedRow,
} from "@/app/lib/chatgpt-feed";
import { isFairMade, listedForAgents } from "@/app/lib/fair-made";
import { FLAT_SHIPPING_CENTS, FREE_SHIPPING_THRESHOLD_CENTS } from "@/app/lib/shipping";
import { SITE_URL } from "@/app/lib/site";
import { sizesOnSale } from "@/app/lib/sizes";
import { quoteStoreCheckout } from "@/app/lib/store-checkout";
import { GET as chatGptFeed } from "@/app/api/feed/chatgpt.jsonl/route";
import { checkFeedPhotos, copyPath, FEED_PHOTO_DIR, jpegCopy, KEPT_COPIES, makeFeedPhotos } from "../scripts/make-feed-photos";

/*
 * The ChatGPT feed must meet OpenAI's product feed format
 * (https://developers.openai.com/commerce/specs/file-upload/products.md): a row missing a required
 * field, or with a value OpenAI doesn't accept, is refused. And it must be exactly what a US shopper
 * can buy: checkout itself (a dry-run quote) judges each row's price, colour, size and shipping.
 */

const rows = chatGptFeedRows();
const cents = (price: string) => Math.round(parseFloat(price) * 100);
const idTail = (id: string) => id.split("/").pop() || id;

/** The fields OpenAI marks required on every row. */
const REQUIRED = [
  "item_id",
  "title",
  "description",
  "url",
  "brand",
  "seller_name",
  "image_url",
  "availability",
  "price",
  "target_countries",
  "store_country",
] as const;

/** Names OpenAI no longer takes (link, image_link), or takes only as old spellings of a field we send. */
const OLD_NAMES = [
  "id",
  "sku",
  "link",
  "image_link",
  "additional_image_link",
  "item_group_id",
  "enable_search",
  "enable_checkout",
  "is_eligible_ads",
  "return_window",
];

type Option = { name: string; value: string };
const optionOf = (node: { selectedOptions?: Option[] | null }, name: string) =>
  node.selectedOptions?.find((option) => option.name.toLowerCase() === name)?.value;

/** The shop product a row belongs to, by its group. */
const productOf = (row: ChatGptFeedRow) => getAllProducts().find((product) => idTail(product.id) === row.group_id);

/** The variant checkout is sent for this row: the one in its colour and size, else the colour's first on sale. */
function variantOf(row: ChatGptFeedRow) {
  const nodes = productOf(row)!.variants.edges.map(({ node }) => node);
  const { color, size } = row.variant_dict;
  const inColor = nodes.filter((node) => optionOf(node, "color") === color);
  return (size && inColor.find((node) => optionOf(node, "size") === size)) || inColor.find((node) => node.availableForSale) || inColor[0];
}

test("the feed has a row for every colour and size the Google feed lists, drawn mockups kept, and no more", () => {
  assert.ok(rows.length > 100, `${rows.length} rows`);
  assert.deepEqual(
    rows.map((row) => row.item_id),
    chatGptFeedItems().map((item) => item.id)
  );
});

test("every row carries each field OpenAI requires, with a value OpenAI accepts", () => {
  for (const row of rows) {
    const record = row as unknown as Record<string, unknown>;
    for (const field of REQUIRED) {
      const value = record[field];
      assert.ok(value !== undefined && value !== null && value !== "", `${row.item_id}: ${field} is missing`);
    }
    assert.equal(typeof row.item_id, "string");
    assert.match(row.item_id, /^[A-Za-z0-9-]+$/, `${row.item_id}: a plain id`);
    assert.ok(row.title.length <= 150, `${row.title}: title fits 150 characters`);
    assert.ok(row.description.length > 0 && row.description.length <= 5000, `${row.title}: description fits 5000 characters`);
    assert.ok(!/<[^>]+>/.test(row.description), `${row.title}: description is plain text`);
    assert.doesNotMatch(row.description, /[a-z][.!?][A-Z]/, `${row.title}: sentences keep their spaces`);
    assert.match(row.url, /^https:\/\/[^/]+\/products\/[a-z0-9-]+\?color=[^&]+(&size=[^&]+)?$/, `${row.title}: url`);
    assert.ok(row.url.startsWith(`${SITE_URL}/products/${productOf(row)!.handle}?color=`), `${row.title}: url is its own page`);
    assert.match(row.image_url, /^https:\/\/\S+$/, `${row.title}: image_url`);
    assert.ok(Array.isArray(row.additional_image_urls), `${row.title}: additional_image_urls is an array`);
    for (const url of row.additional_image_urls) assert.match(url, /^https:\/\/[^\s,]+$/, `${row.title}: ${url}`);
    assert.ok(!row.additional_image_urls.includes(row.image_url), `${row.title}: main photo not repeated`);
    assert.equal(row.brand, "A-OK");
    assert.equal(row.seller_name, "A-OK Shop");
    assert.equal(row.availability, "in_stock");
    assert.match(row.price, /^\d+\.\d{2} USD$/, `${row.title}: price "${row.price}"`);
    assert.ok(cents(row.price) > 0, `${row.title}: price is positive`);
    assert.deepEqual(row.target_countries, ["US"]);
    assert.equal(row.store_country, "US");
    assert.equal(row.condition, "new");
    assert.match(row.product_category, /^Apparel & Accessories > .+/);
    assert.equal(row.gender, "unisex");
    assert.equal(row.age_group, "adult");
    assert.equal(row.is_eligible_search, true);
    assert.equal(row.is_eligible_checkout, false, "shoppers pay on the shop's own page");
    for (const name of OLD_NAMES) assert.ok(!(name in record), `${row.item_id}: old field name ${name}`);
    for (const name of ["gtin", "mpn", "review_count", "star_rating", "shipping"]) {
      assert.ok(!(name in record), `${row.item_id}: ${name} is not sent`);
    }
    for (const [field, value] of Object.entries(record)) {
      assert.ok(value !== null && value !== "", `${row.item_id}: ${field} is empty; leave it out instead`);
    }
  }
});

test("item ids are unique, and each product's colours and sizes form one group of variants", () => {
  const ids = new Set(rows.map((row) => row.item_id));
  assert.equal(ids.size, rows.length, "no item_id repeats");
  const groups = new Map<string, ChatGptFeedRow[]>();
  for (const row of rows) {
    assert.ok(!ids.has(row.group_id), `${row.group_id}: a group_id differs from every item_id`);
    assert.equal(row.listing_has_variations, true);
    const entries = Object.entries(row.variant_dict);
    assert.ok(entries.length > 0, `${row.title}: variant_dict names its choice`);
    for (const [key, value] of entries) assert.ok(key && value, `${row.title}: variant_dict ${key}`);
    assert.equal(row.variant_dict.color, row.color, `${row.title}: variant colour`);
    groups.set(row.group_id, [...(groups.get(row.group_id) ?? []), row]);
  }
  for (const [group, members] of Array.from(groups)) {
    const keys = new Set(members.map((row) => Object.keys(row.variant_dict).sort().join(",")));
    assert.equal(keys.size, 1, `${group}: the same option names on every variant`);
    const combos = new Set(members.map((row) => JSON.stringify(row.variant_dict)));
    assert.equal(combos.size, members.length, `${group}: no colour and size listed twice`);
    assert.equal(new Set(members.map((row) => productOf(row)?.handle)).size, 1, `${group}: one product`);
  }
  // Tees take a colour and a size; the cap, sold in one size, takes a colour only.
  const cap = rows.filter((row) => productOf(row)?.handle === "a-ok-cap");
  assert.equal(cap.length, 3);
  for (const row of cap) assert.deepEqual(Object.keys(row.variant_dict), ["color"]);
});

test("every row is bought through checkout at its price, colour, size and US shipping", () => {
  for (const row of rows) {
    const variant = variantOf(row);
    assert.ok(variant, `${row.title}: a variant in its colour`);
    const quote = quoteStoreCheckout(
      [{ variantId: variant.id, quantity: 1, color: row.variant_dict.color, size: row.variant_dict.size }],
      { country: "US" }
    );
    assert.ok(!("error" in quote), `${row.title}: checkout refuses it (${"error" in quote ? quote.error : ""})`);
    const [line] = quote.line_items;
    assert.equal(line.unit_amount_cents, cents(row.price), `${row.title}: price`);
    assert.equal(line.color, row.variant_dict.color, `${row.title}: colour`);
    assert.equal(line.size, row.variant_dict.size, `${row.title}: size`);
    assert.equal(quote.shipping_cents, cents(row.shipping_price), `${row.title}: US shipping for one`);
    assert.ok(quote.shipping_countries.includes("US"), `${row.title} ships to the US`);
  }
});

test("shipping is checkout's US rule: $9.99 below $50, free from it, never left out", () => {
  for (const row of rows) {
    assert.match(row.shipping_price, /^\d+\.\d{2} USD$/, row.title);
    const expected = cents(row.price) >= FREE_SHIPPING_THRESHOLD_CENTS ? 0 : FLAT_SHIPPING_CENTS;
    assert.equal(cents(row.shipping_price), expected, row.title);
  }
});

test("no size is listed that the garment isn't sold in: White XS on the 3001 tee, XS on the Chaser hoodie, the Purple tee", () => {
  for (const row of rows) {
    const product = productOf(row)!;
    const onSale = sizesOnSale(product);
    if (onSale.length === 0) {
      assert.equal(row.variant_dict.size, undefined, `${row.title}: no size for a product that takes none`);
      continue;
    }
    assert.ok(row.variant_dict.size && onSale.includes(row.variant_dict.size), `${row.title}: size ${row.variant_dict.size} is on sale`);
    assert.equal(row.size, row.variant_dict.size);
  }
  const has = (handle: string, color: string, size: string) =>
    rows.some((row) => productOf(row)?.handle === handle && row.variant_dict.color === color && row.variant_dict.size === size);
  assert.equal(has("a-ok-local-minimum-tee", "White", "XS"), false);
  assert.equal(has("a-ok-local-minimum-tee", "White", "S"), true);
  assert.equal(has("a-ok-local-minimum-tee", "Red", "XS"), true);
  assert.equal(has("a-ok-operator-turnaround-hoodie", "Khaki Green", "XS"), false);
  assert.equal(rows.some((row) => productOf(row)?.handle === "hallucination-club-inference-error-edition" && row.variant_dict.color === "Purple"), false);
});

test("no product held back by the no-sweatshop rule appears; every fair-made product does", () => {
  const listed = new Set(rows.map((row) => productOf(row)?.handle));
  assert.ok(!listed.has(undefined), "every row belongs to a shop product");
  const all = getAllProducts();
  const heldBack = all.filter((product) => !isFairMade(product));
  // Five until 14 December 2026, when three moved onto fair-made blanks and one was taken off sale, and the
  // Ape-ocalypse hoodie went onto the Gildan 18500: none is off the labour lists today (tests/fair-made.test.ts, OFF_THE_LISTS).
  assert.equal(heldBack.length, 0, "no product off the labour lists today");
  for (const product of heldBack) assert.ok(!listed.has(product.handle), `${product.handle} is held back`);
  for (const product of listedForAgents(all)) assert.ok(listed.has(product.handle), `${product.handle} is fair-made and on sale`);
});

test("returns: none, with the policy linked and no return window", () => {
  for (const row of rows) {
    const record = row as unknown as Record<string, unknown>;
    assert.equal(row.accepts_returns, false);
    assert.equal(row.return_policy, `${SITE_URL}/returns`);
    assert.ok(!("return_deadline_in_days" in record), `${row.item_id}: no return window without returns`);
    assert.equal(row.seller_privacy_policy, `${SITE_URL}/privacy`);
    assert.equal(row.seller_tos, `${SITE_URL}/terms`);
  }
});

test("the route serves JSONL: one row per line, each a JSON object, the file ending in a newline", async () => {
  assert.equal(CHATGPT_FEED_PATH, "/api/feed/chatgpt.jsonl");
  const response = await chatGptFeed();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^application\/jsonl; charset=utf-8$/);
  const body = await response.text();
  assert.equal(body, buildChatGptFeedJsonl());
  assert.ok(body.endsWith("}\n"));
  const lines = body.slice(0, -1).split("\n");
  assert.equal(lines.length, rows.length);
  lines.forEach((line, index) => {
    const parsed = JSON.parse(line) as ChatGptFeedRow;
    assert.equal(typeof parsed, "object");
    assert.ok(!Array.isArray(parsed));
    assert.deepEqual(parsed, rows[index]);
  });
});

/** The file a shop photo URL serves, under public/. */
const servedFile = (url: string) => `public${new URL(url).pathname}`;

test("every photo is a JPEG or PNG, the formats OpenAI names, and the file it links is that format", async () => {
  const files = new Set(rows.flatMap((row) => [row.image_url, ...row.additional_image_urls]).map(servedFile));
  for (const file of files) {
    assert.match(file, /\.(jpg|png)$/, `${file}: JPEG or PNG`);
    assert.ok(fs.existsSync(file), `${file}: the file is there`);
    const { format } = await sharp(file).metadata();
    assert.equal(format, file.endsWith(".png") ? "png" : "jpeg", `${file}: its bytes are ${format}`);
  }
});

test("each WebP photo is shown as its own JPEG copy, at the size Google's feed gives it; Google's feed keeps the WebP", async () => {
  const items = chatGptFeedItems();
  assert.equal(items.length, rows.length);
  const checked = new Set<string>();
  for (const [index, row] of rows.entries()) {
    const item = items[index];
    const pairs = [[item.imageLink, row.image_url], ...item.additionalImageLinks.map((url, i) => [url, row.additional_image_urls[i]])];
    assert.equal(row.additional_image_urls.length, item.additionalImageLinks.length, `${row.title}: same number of photos`);
    for (const [google, chatGpt] of pairs) {
      if (google.endsWith(".png")) {
        assert.equal(chatGpt, google, `${row.title}: a PNG photo is shown as it is`);
        continue;
      }
      const name = new URL(google).pathname.split("/").pop()!;
      assert.equal(chatGpt, `${SITE_URL}/${copyPath(name).replace(/^public\//, "")}`, `${row.title}: ${name} shown as its JPEG copy`);
      if (checked.has(name)) continue;
      checked.add(name);
      const [photo, copy] = await Promise.all([sharp(servedFile(google)).metadata(), sharp(servedFile(chatGpt)).metadata()]);
      assert.deepEqual([copy.width, copy.height], [photo.width, photo.height], `${name}: the copy keeps the photo's size`);
    }
  }
  assert.ok(checked.size > 0);
});

test("the JPEG copies are current: none missing, made from an older photo, or left over (else run npm run feed-photos)", () => {
  assert.deepEqual(checkFeedPhotos("."), []);
});

test("the old copies kept on purpose are all there and out of the feed, and any other left-over is still refused and dropped", async () => {
  assert.equal(KEPT_COPIES.size, 24);
  const listed = new Set(Object.keys(JSON.parse(fs.readFileSync("app/data/feed-photos.json", "utf8"))).map(copyPath));
  for (const copy of Array.from(KEPT_COPIES)) {
    assert.ok(fs.existsSync(copy), `${copy} is kept`);
    assert.ok(!listed.has(copy), `${copy} is a current feed photo's copy, so it needs no place in KEPT_COPIES`);
  }

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "feed-photos-"));
  try {
    const kept = Array.from(KEPT_COPIES)[0];
    const leftOver = `${FEED_PHOTO_DIR}/not-in-the-feed.jpg`;
    fs.mkdirSync(path.join(root, FEED_PHOTO_DIR), { recursive: true });
    fs.mkdirSync(path.join(root, "app/data"), { recursive: true });
    for (const copy of [kept, leftOver]) fs.writeFileSync(path.join(root, copy), "a copy");
    assert.deepEqual(checkFeedPhotos(root, []), [`${leftOver}: a copy no listed photo has`]);
    assert.deepEqual((await makeFeedPhotos(root, [])).removed, [leftOver]);
    assert.ok(fs.existsSync(path.join(root, kept)));
    assert.deepEqual(checkFeedPhotos(root, []), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a JPEG copy shows a see-through background as white", async () => {
  const clear = await sharp({ create: { width: 8, height: 8, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).webp({ lossless: true }).toBuffer();
  const copy = await jpegCopy(clear);
  const { data, info } = await sharp(copy).raw().toBuffer({ resolveWithObject: true });
  assert.equal(info.channels, 3);
  assert.ok(data.every((level) => level >= 250), "white, not black");
});

test("chaos sell makes the JPEG copies with the phone copies, so a new product's photos reach the feed as JPEG", () => {
  const publish = fs.readFileSync("scripts/chaos-monkeys/lib/publish.ts", "utf8");
  const make = publish.slice(publish.indexOf("export async function makePhoneCopies("));
  assert.ok(make.indexOf('"feed-photos"') > 0 && make.indexOf('"feed-photos"') < make.indexOf("\n}\n"));
  assert.match(publish, /PHONE_PHOTO_PATHS = \[[^\]]*"public\/images\/feed-photos",\s*"app\/data\/feed-photos\.json"/);
});

test("a tee taken off sale keeps the copies of its photos, out of the feed and not reported as left over", () => {
  const copies = fs.readdirSync(FEED_PHOTO_DIR).filter((file) => file.startsWith("a-ok-sovereign-tee-"));
  assert.equal(copies.length, 7);
  const listed = new Set(Object.keys(JSON.parse(fs.readFileSync("app/data/feed-photos.json", "utf8"))).map(copyPath));
  const reported = checkFeedPhotos(".").join("\n");
  for (const copy of copies) {
    assert.ok(!listed.has(`${FEED_PHOTO_DIR}/${copy}`), `${copy} is out of the feed`);
    assert.ok(!reported.includes(copy), `${copy} is not a left-over`);
  }
});
