import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type Stripe from "stripe";
import sitemap from "@/app/sitemap";
import { designOf, getAllProducts } from "@/app/lib/catalog";
import { buildCheckoutLabels } from "@/app/lib/checkout-labels";
import { christmasGiftCardLine, christmasOrderByLine, NO_DELIVERY_TIME } from "@/app/lib/christmas-delivery";
import {
  GIFT_GUIDE_DESCRIPTION,
  GIFT_GUIDE_GROUPS,
  GIFT_GUIDE_PATH,
  GIFT_GUIDE_SOURCE_TAG,
  GIFT_GUIDE_TITLE,
  giftGuideSections,
  giftGuideShippingNote,
} from "@/app/lib/gift-guide";
import { ownerAlertEmail, toOrder } from "@/app/lib/paid-orders";
import { GIFT_GUIDE_SHARE_IMAGE, SHARE_CARD_SIZE, shareMetadata } from "@/app/lib/share";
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
import { isUsOnly, US_ONLY } from "@/app/lib/us-only";

// The gift guide (/gift-guide): products on sale, grouped by who they suit, with the shop's own
// delivery and shipping wording, its own search text and card, and a visit tag on its links that
// reaches the owner's order email.

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

const picks = GIFT_GUIDE_GROUPS.flatMap((group) => group.picks);
const onSale = new Map(getAllProducts().map((product) => [product.handle, product]));

test("every pick is on sale today, with a delivery time on record", () => {
  for (const { handle } of picks) {
    assert.ok(onSale.has(handle), `${handle} is not on sale: replace it in app/lib/gift-guide.ts`);
    assert.ok(!NO_DELIVERY_TIME.has(handle), `${handle} has no delivery time on record`);
  }
});

test("no product or design appears twice, and every group has picks", () => {
  const handles = picks.map((pick) => pick.handle);
  assert.equal(new Set(handles).size, handles.length, "a product appears twice");
  const designs = handles.map((handle) => designOf(onSale.get(handle)!));
  assert.equal(new Set(designs).size, designs.length, "a design appears twice");
  for (const group of GIFT_GUIDE_GROUPS) assert.ok(group.picks.length >= 2, `${group.id} has too few picks`);
  assert.equal(new Set(GIFT_GUIDE_GROUPS.map((group) => group.id)).size, GIFT_GUIDE_GROUPS.length);
});

test("the page shows every pick from the catalog, at the catalog's price", () => {
  const sections = giftGuideSections();
  assert.equal(sections.length, GIFT_GUIDE_GROUPS.length);
  sections.forEach((section, i) => {
    assert.deepEqual(
      section.items.map((item) => item.product.handle),
      GIFT_GUIDE_GROUPS[i].picks.map((pick) => pick.handle)
    );
    for (const item of section.items) {
      assert.deepEqual(item.product, onSale.get(item.product.handle), "read from the catalog, not a copy");
    }
  });
  // No price is written in the guide's own file.
  assert.doesNotMatch(read("app/lib/gift-guide.ts"), /\$\d/);
  assert.doesNotMatch(read("app/gift-guide/page.tsx"), /\$\d/);
});

test("a product taken off sale drops out, and an empty group with it", () => {
  const [first] = GIFT_GUIDE_GROUPS;
  const without = getAllProducts().filter((product) => !first.picks.some((pick) => pick.handle === product.handle));
  const sections = giftGuideSections(without);
  assert.ok(!sections.some((section) => section.id === first.id));
  const oneLess = getAllProducts().filter((product) => product.handle !== first.picks[0].handle);
  const kept = giftGuideSections(oneLess).find((section) => section.id === first.id)!;
  assert.equal(kept.items.length, first.picks.length - 1);
});

test("each product's US-only note matches app/lib/us-only.ts", () => {
  for (const section of giftGuideSections()) {
    for (const { product, shippingNote } of section.items) {
      const colors = product.options?.find((option) => option.name.toLowerCase() === "color")?.values ?? [];
      const slow = colors.filter((color) => isUsOnly(product.handle, color));
      if (isUsOnly(product.handle) || (colors.length > 0 && slow.length === colors.length)) {
        assert.equal(shippingNote, "Ships to US addresses only.", product.handle);
      } else if (slow.length > 0) {
        for (const color of slow) assert.ok(shippingNote?.startsWith(color) || shippingNote?.includes(` ${color} `) || shippingNote?.includes(`${color} ship`), `${product.handle}: ${color}`);
        assert.match(shippingNote ?? "", /to the US only\.$/);
      } else {
        assert.equal(shippingNote, null, `${product.handle} reaches Canada in every color`);
      }
    }
  }
  // The cases the guide holds today: one color, and none. A whole product sent to the US only still gets its note.
  assert.ok(US_ONLY["a-ok-paperclip-maximizer-hoodie"]);
  assert.equal(giftGuideShippingNote(onSale.get("a-ok-paperclip-maximizer-hoodie")!), "Ships to US addresses only.");
  assert.equal(giftGuideShippingNote(onSale.get("same-vibes-but-more")!), "Beige ships to the US only.");
  assert.equal(giftGuideShippingNote(onSale.get("a-ok-drift-hoodie")!), "Yellow ships to the US only.");
  assert.equal(giftGuideShippingNote(onSale.get("a-ok-local-minimum-tee")!), null);
});

test("the Christmas line is the shop's own: on 9 December 2026 it says it may not arrive, and offers the card", () => {
  const lines = giftGuideSections().flatMap((section) => section.items.map((item) => ({ handle: item.product.handle })));
  const ninth = new Date("2026-12-09T15:00:00Z");
  assert.equal(christmasOrderByLine(lines, ninth), "Ordered now, this may not arrive by Christmas.");
  assert.ok(christmasGiftCardLine(lines, ninth));
  assert.equal(christmasOrderByLine(lines, new Date("2026-12-26T15:00:00Z")), null);
  // The page uses the shop's component for it, and writes no delivery date or promise of its own.
  const page = read("app/gift-guide/page.tsx");
  assert.match(page, /<ChristmasOrderBy placement="gift_guide"/);
  assert.doesNotMatch(page, /business days|arrives? by|in time for|guarantee/i);
});

test("the copy stays calm: no exclamation marks, urgency or gift clichés", () => {
  const copy = [
    GIFT_GUIDE_TITLE,
    GIFT_GUIDE_DESCRIPTION,
    ...GIFT_GUIDE_GROUPS.flatMap((group) => [group.title, group.intro, ...group.picks.map((pick) => pick.joke)]),
  ];
  // The page's own words, between its tags.
  const pageText = read("app/gift-guide/page.tsx")
    .split(/<[^>]*>/)
    .filter((part) => /[A-Za-z]{3}/.test(part) && !/[{};=]/.test(part));
  for (const text of [...copy, ...pageText]) {
    assert.doesNotMatch(text, /!/, text);
    assert.doesNotMatch(
      text,
      /perfect gift|stocking stuffer|hurry|don't miss|last chance|limited time|order now|selling fast|only \d+ left|act fast/i,
      text
    );
  }
});

test("its own search title, description and share card", () => {
  assert.ok(GIFT_GUIDE_TITLE.length <= 60, `title is ${GIFT_GUIDE_TITLE.length} characters`);
  assert.ok(GIFT_GUIDE_DESCRIPTION.length <= 165, `description is ${GIFT_GUIDE_DESCRIPTION.length} characters`);
  const metadata = shareMetadata({
    path: GIFT_GUIDE_PATH,
    title: GIFT_GUIDE_TITLE,
    description: GIFT_GUIDE_DESCRIPTION,
    image: GIFT_GUIDE_SHARE_IMAGE,
  });
  const og = metadata.openGraph as { url: string; images: Array<{ url: string; width: number; height: number }> };
  assert.equal(og.url, `${SITE_URL}/gift-guide`);
  assert.equal(og.images[0].url, `${SITE_URL}${GIFT_GUIDE_SHARE_IMAGE.url}`);
  assert.equal((metadata.twitter as { card: string }).card, "summary_large_image");
  // The page passes these same values.
  const page = read("app/gift-guide/page.tsx");
  assert.match(page, /path: GIFT_GUIDE_PATH,\s+title: GIFT_GUIDE_TITLE,\s+description: GIFT_GUIDE_DESCRIPTION,\s+image: GIFT_GUIDE_SHARE_IMAGE,/);

  const file = path.join(root, "public", GIFT_GUIDE_SHARE_IMAGE.url);
  assert.ok(existsSync(file), "run `npm run share-cards -- gift-guide`");
  const jpeg = readFileSync(file);
  assert.ok(jpeg.length < 1024 * 1024);
  assert.equal(jpeg[0], 0xff);
  // The JPEG's frame header holds its size.
  for (let i = 2; i < jpeg.length; ) {
    const marker = jpeg[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      assert.deepEqual({ height: jpeg.readUInt16BE(i + 5), width: jpeg.readUInt16BE(i + 7) }, SHARE_CARD_SIZE);
      break;
    }
    i += 2 + jpeg.readUInt16BE(i + 2);
  }
});

test("the sitemap and the footer list it", () => {
  assert.ok(sitemap().some((entry) => entry.url === `${SITE_URL}/gift-guide`));
  assert.match(read("app/components/layout/Footer.tsx"), /href="\/gift-guide"/);
});

/** Stands in for the tab's session storage. */
function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
}

test("product links from the guide carry its visit tag", () => {
  assert.equal(parseSourceTag(GIFT_GUIDE_SOURCE_TAG), GIFT_GUIDE_SOURCE_TAG);
  assert.equal(withSourceTag("/products/a-ok-drift-tee", GIFT_GUIDE_SOURCE_TAG), "/products/a-ok-drift-tee?src=gift-guide");
  const colored = withSourceTag("/products/a-ok-drift-tee?color=Red", GIFT_GUIDE_SOURCE_TAG);
  assert.equal(colored, "/products/a-ok-drift-tee?color=Red&src=gift-guide");
  assert.equal(sourceTagFromSearch(colored.slice(colored.indexOf("?"))), "gift-guide");
  assert.equal(withSourceTag("/products/x#top", "gift-guide"), "/products/x?src=gift-guide#top");
  assert.equal(withSourceTag("/products/x", "not ok!"), "/products/x");
  assert.match(read("app/gift-guide/page.tsx"), /sourceTag=\{GIFT_GUIDE_SOURCE_TAG\}/);
});

test("a click from the guide keeps its tag, unless a post or ad already brought the visitor", () => {
  const fresh = memoryStorage();
  rememberSourceTagIfNone(GIFT_GUIDE_SOURCE_TAG, fresh);
  assert.equal(getSourceTag(fresh), "gift-guide");

  const fromPost = memoryStorage({ [SOURCE_TAG_STORAGE_KEY]: "x01" });
  rememberSourceTagIfNone(GIFT_GUIDE_SOURCE_TAG, fromPost);
  assert.equal(getSourceTag(fromPost), "x01");

  const junk = memoryStorage({ [SOURCE_TAG_STORAGE_KEY]: "<junk>" });
  rememberSourceTagIfNone(GIFT_GUIDE_SOURCE_TAG, junk);
  assert.equal(getSourceTag(junk), "gift-guide");

  rememberSourceTagIfNone("not ok!", fresh);
  rememberSourceTagIfNone(GIFT_GUIDE_SOURCE_TAG, null);
  assert.equal(getSourceTag(fresh), "gift-guide");
});

test("the guide's tag is one of the shop's own, so a page load never lets it replace a post's", () => {
  assert.ok(IN_SHOP_SOURCE_TAGS.has(GIFT_GUIDE_SOURCE_TAG));
  assert.equal(isInShopSourceTag(GIFT_GUIDE_SOURCE_TAG), true);
  assert.equal(isInShopSourceTag("x01"), false);
});

// The address a guide link opens: a product page with the guide's tag, after any query it had.
const fromGuide = withSourceTag("/products/a-ok-drift-tee?color=Red", GIFT_GUIDE_SOURCE_TAG);
const fromGuideSearch = fromGuide.slice(fromGuide.indexOf("?"));

test("reloading a product page reached from the guide keeps the post's tag", () => {
  // Landed from a launch post, clicked a product in the guide, then reloaded that page: the
  // page-load reader sees ?src=gift-guide again.
  const fromPost = memoryStorage({ [SOURCE_TAG_STORAGE_KEY]: "x01" });
  rememberSourceTagIfNone(GIFT_GUIDE_SOURCE_TAG, fromPost); // the click
  rememberSourceTag(fromGuideSearch, fromPost); // the reload
  rememberSourceTag(fromGuideSearch, fromPost); // and another
  assert.equal(getSourceTag(fromPost), "x01");

  // A visitor who came to the guide with no tag keeps the guide's tag through a reload.
  const fresh = memoryStorage();
  rememberSourceTagIfNone(GIFT_GUIDE_SOURCE_TAG, fresh);
  rememberSourceTag(fromGuideSearch, fresh);
  assert.equal(getSourceTag(fresh), "gift-guide");

  // A stored junk tag counts as none, as it does for the click.
  const junk = memoryStorage({ [SOURCE_TAG_STORAGE_KEY]: "<junk>" });
  rememberSourceTag(fromGuideSearch, junk);
  assert.equal(getSourceTag(junk), "gift-guide");
});

test("a guide link opened in a new tab keeps the post's tag when the tab starts with it, else credits the guide", () => {
  // A new tab that starts with a copy of the first tab's storage (a link the browser opens with
  // its opener) loads the page with ?src=gift-guide: the post's tag stays.
  const copied = memoryStorage({ [SOURCE_TAG_STORAGE_KEY]: "x05" });
  rememberSourceTag(fromGuideSearch, copied);
  assert.equal(getSourceTag(copied), "x05");

  // A new tab that starts empty (as most browsers open a middle-click) has no tag to keep, so the
  // guide gets the credit, and the first tab still has the post's.
  const firstTab = memoryStorage({ [SOURCE_TAG_STORAGE_KEY]: "x05" });
  const emptyTab = memoryStorage();
  rememberSourceTag(fromGuideSearch, emptyTab);
  assert.equal(getSourceTag(emptyTab), "gift-guide");
  assert.equal(getSourceTag(firstTab), "x05");
});

test("a post's or ad's link still replaces the tag on a page load, as before the guide", () => {
  const fromGuideFirst = memoryStorage({ [SOURCE_TAG_STORAGE_KEY]: "gift-guide" });
  rememberSourceTag("?src=x02", fromGuideFirst);
  assert.equal(getSourceTag(fromGuideFirst), "x02");

  const fromPost = memoryStorage({ [SOURCE_TAG_STORAGE_KEY]: "x01" });
  rememberSourceTag("?utm_source=x&utm_content=x03", fromPost);
  assert.equal(getSourceTag(fromPost), "x03");
});

test("an order from the guide says so in the owner's email", () => {
  const labels = buildCheckoutLabels({ channel: "site", country: "US", sourceTag: parseSourceTag(GIFT_GUIDE_SOURCE_TAG) });
  assert.equal(labels.source_tag, "gift-guide");
  const session = {
    id: "cs_test_gift_guide",
    created: 1765180800,
    livemode: false,
    payment_intent: "pi_test_1",
    metadata: { source: "a-ok-shop-catalog", ...labels },
    customer_details: { name: "Ada Buyer", email: "ada@example.com", phone: "" },
    collected_information: {
      shipping_details: { name: "Ada Buyer", address: { line1: "1 Main St", line2: null, city: "Portland", state: "OR", postal_code: "97201", country: "US" } },
    },
    amount_subtotal: 3000,
    amount_total: 3999,
    total_details: { amount_shipping: 999, amount_tax: 0 },
  } as unknown as Stripe.Checkout.Session;
  const email = ownerAlertEmail(toOrder(session, []), { status: "nothing-to-ship" }, new Date());
  assert.match(email.text, /^Came from: gift-guide$/m);
});
