import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type Stripe from "stripe";
import { getAllProducts } from "@/app/lib/catalog";
import { MONTHLY_DEAL, monthlyDealVariantId } from "@/app/lib/monthly-deal";
import { giftCardEmailLine, giftCardPath, isOrderRef, loadGiftCard } from "@/app/lib/gift-card";
import { giftCardBusyMetadata, giftCardMetadata, giftCardNotFoundMetadata } from "@/app/gift/[ref]/share";

/*
 * The printable gift card (app/gift/[ref]/page.tsx) is opened by anyone who has its link, often
 * the person receiving the present. These checks hold it to three things: it opens only for a
 * long Stripe id of a paid order, never for a guessable number or an unknown id; it shows the
 * items' names, colours and pictures and nothing else from the order (no price, size, total,
 * name, email, phone or address); and the thank-you pages and buyer email link to it.
 */

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

const SESSION_ID = "cs_live_a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0";
const PI_ID = "pi_3QabcDEFghiJKLmnoPQRstu1";

// A real catalog tee, in its first colour.
const product = getAllProducts().find((p) => p.variants.edges.length > 0 && p.productType.toLowerCase().includes("shirt"))
  ?? getAllProducts()[0];
const variant = product.variants.edges[0].node;
const variantColor = variant.selectedOptions?.find((o) => o.name.toLowerCase() === "color")?.value;

// What the buyer typed in at checkout. None of it may reach the card.
const PRIVATE = {
  name: "Jordan Privatename",
  email: "jordan.private@example.com",
  phone: "+15550001234",
  line1: "742 Secret Lane",
  city: "Hiddenville",
  postal: "90210",
};

function lineItem(
  description: string,
  metadata: Record<string, string>,
  quantity: number,
  amountCents: number
): Stripe.LineItem {
  return {
    id: `li_${Math.random().toString(36).slice(2)}`,
    object: "item",
    description,
    quantity,
    amount_total: amountCents,
    amount_subtotal: amountCents,
    price: { product: { id: "prod_x", deleted: undefined, metadata } },
  } as unknown as Stripe.LineItem;
}

const LINE_ITEMS: Stripe.LineItem[] = [
  lineItem(
    `${product.title} - ${variantColor ?? ""} / XL`,
    { size: "XL", color: variantColor ?? "", variantId: variant.id, sku: "SKU-1" },
    2,
    12345
  ),
  lineItem(
    `${MONTHLY_DEAL.title} - Navy / M`,
    { size: "M", color: "Navy", variantId: monthlyDealVariantId("M", "Navy"), sku: "" },
    1,
    5000
  ),
  // A line the shop doesn't know (say, a product removed from Stripe): left off the card.
  lineItem("Mystery line 777", { size: "S", variantId: "gid://nothing/0" }, 1, 777),
];

function paidSession(overrides: Partial<Stripe.Checkout.Session> = {}): Stripe.Checkout.Session {
  return {
    id: SESSION_ID,
    object: "checkout.session",
    status: "complete",
    payment_status: "paid",
    amount_total: 22222,
    amount_subtotal: 20000,
    customer_details: { name: PRIVATE.name, email: PRIVATE.email, phone: PRIVATE.phone },
    collected_information: {
      shipping_details: {
        name: PRIVATE.name,
        address: { line1: PRIVATE.line1, city: PRIVATE.city, postal_code: PRIVATE.postal, country: "US" },
      },
    },
    ...overrides,
  } as unknown as Stripe.Checkout.Session;
}

/** A stand-in for the Stripe client that knows one order of each kind. */
function fakeStripe(options: {
  session?: Stripe.Checkout.Session;
  paymentIntent?: Partial<Stripe.PaymentIntent>;
} = {}) {
  const calls: string[] = [];
  const expands: string[][] = [];
  const missing = () => Object.assign(new Error("No such object"), { code: "resource_missing", statusCode: 404 });
  return {
    calls,
    expands,
    checkout: {
      sessions: {
        retrieve: async (id: string, params?: { expand?: string[] }) => {
          calls.push(`session:${id}`);
          expands.push(params?.expand ?? []);
          if (options.session && id === options.session.id) return options.session;
          throw missing();
        },
        listLineItems: async (id: string) => {
          calls.push(`lines:${id}`);
          return { data: LINE_ITEMS, has_more: false };
        },
      },
    },
    paymentIntents: {
      retrieve: async (id: string, params?: { expand?: string[] }) => {
        calls.push(`pi:${id}`);
        expands.push(params?.expand ?? []);
        if (options.paymentIntent && id === options.paymentIntent.id) return options.paymentIntent as Stripe.PaymentIntent;
        throw missing();
      },
    },
  };
}

function assertNothingPrivate(card: unknown) {
  const json = JSON.stringify(card);
  for (const value of Object.values(PRIVATE)) assert.ok(!json.includes(value), `card shows the buyer's ${value}`);
  assert.doesNotMatch(json, /\$|amount|price|total|subtotal|sku|size/i, "card carries a price, total, SKU or size");
  for (const amount of ["123.45", "12345", "50.00", "222.22", "22222", "777"]) {
    assert.ok(!json.includes(amount), `card carries the amount ${amount}`);
  }
  assert.ok(!json.includes("XL"), "card carries the ordered size");
}

test("only long Stripe order ids are card references, never counting numbers or odd text", () => {
  assert.ok(isOrderRef(SESSION_ID));
  assert.ok(isOrderRef("cs_test_a1B2c3D4e5F6g7H8i9J0k1L2"));
  assert.ok(isOrderRef(PI_ID));
  for (const bad of [
    "1",
    "42",
    "1001",
    "order-17",
    "cs_live_short",
    "cs_live_",
    "pi_123",
    `${SESSION_ID}/../x`,
    `${SESSION_ID}%2F`,
    ` ${SESSION_ID}`,
    "ch_3QabcDEFghiJKLmnoPQRstu1",
    "",
    undefined,
    null,
    42,
  ]) {
    assert.equal(isOrderRef(bad), false, `${String(bad)} was accepted`);
  }
});

test("a paid order's card lists each known item by name, colour and picture, and nothing private", async () => {
  const stripe = fakeStripe({ session: paidSession() });
  const card = await loadGiftCard(stripe, SESSION_ID);
  assert.ok(card);
  assert.deepEqual(card.items.map((item) => item.name), [product.title, MONTHLY_DEAL.title]);
  assert.equal(card.items[0].color, variantColor);
  assert.equal(card.items[0].quantity, 2);
  assert.ok(card.items[0].image, "the catalog item has a picture");
  assert.equal(card.items[1].color, "Navy");
  assert.equal(card.items[1].image, MONTHLY_DEAL.images[0]);
  for (const item of card.items) {
    assert.deepEqual(
      Object.keys(item).sort().filter((key) => !["color", "image", "name", "quantity"].includes(key)),
      [],
      "a card item carries more than name, colour, picture and quantity"
    );
  }
  assertNothingPrivate(card);
});

test("an unknown reference gets no card", async () => {
  const stripe = fakeStripe({ session: paidSession() });
  assert.equal(await loadGiftCard(stripe, "cs_live_ZZZZZZZZZZZZZZZZZZZZZZZZZZZZ"), null);
  assert.equal(await loadGiftCard(stripe, "pi_3ZZZZZZZZZZZZZZZZZZZZZZZZ"), null);
});

test("a malformed or guessable reference is refused before Stripe is asked", async () => {
  const stripe = fakeStripe({ session: paidSession() });
  for (const bad of ["1", "1001", "../admin", "cs_live_short", ""]) {
    assert.equal(await loadGiftCard(stripe, bad), null);
  }
  assert.deepEqual(stripe.calls, []);
});

test("an order that isn't paid gets no card", async () => {
  for (const overrides of [
    { status: "open", payment_status: "unpaid" },
    { status: "complete", payment_status: "unpaid" },
    { status: "expired", payment_status: "unpaid" },
  ] as Array<Partial<Stripe.Checkout.Session>>) {
    const stripe = fakeStripe({ session: paidSession(overrides) });
    assert.equal(await loadGiftCard(stripe, SESSION_ID), null, JSON.stringify(overrides));
  }
});

/** A Checkout order's payment, as Stripe returns it with payment_intent.latest_charge expanded. */
function payment(status: string, charge: { amount: number; amount_refunded: number; refunded: boolean } | null) {
  return {
    id: PI_ID,
    object: "payment_intent",
    status,
    latest_charge: charge ? { id: "ch_1", object: "charge", ...charge } : null,
  } as unknown as Stripe.PaymentIntent;
}

test("a refunded or cancelled order gets the same 'not found' as an unknown one", async () => {
  for (const paymentIntent of [
    payment("succeeded", { amount: 22222, amount_refunded: 22222, refunded: true }),
    // Refunded in full in two parts: Stripe sets `refunded` too, but the sum alone is enough.
    payment("succeeded", { amount: 22222, amount_refunded: 22222, refunded: false }),
    payment("canceled", null),
  ]) {
    const stripe = fakeStripe({ session: paidSession({ payment_intent: paymentIntent }) });
    assert.equal(await loadGiftCard(stripe, SESSION_ID), null, JSON.stringify(paymentIntent));
    // The payment and its charge come back with the order itself: no extra Stripe call.
    assert.deepEqual(stripe.calls, [`session:${SESSION_ID}`]);
    assert.deepEqual(stripe.expands, [["payment_intent.latest_charge"]]);
  }
});

test("a paid order, or one only partly refunded, still opens its card", async () => {
  for (const paymentIntent of [
    payment("succeeded", { amount: 22222, amount_refunded: 0, refunded: false }),
    payment("succeeded", { amount: 22222, amount_refunded: 3000, refunded: false }),
  ]) {
    const card = await loadGiftCard(fakeStripe({ session: paidSession({ payment_intent: paymentIntent }) }), SESSION_ID);
    assert.ok(card, JSON.stringify(paymentIntent));
    assertNothingPrivate(card);
  }
});

test("a refunded agent order gets no card", async () => {
  const items = JSON.stringify([{ handle: product.handle, variantId: variant.id, quantity: 1 }]);
  const refunded = {
    id: PI_ID,
    status: "succeeded",
    metadata: { source: "mpp-agent", items },
    latest_charge: { id: "ch_2", object: "charge", amount: 4321, amount_refunded: 4321, refunded: true },
  } as unknown as Partial<Stripe.PaymentIntent>;
  const stripe = fakeStripe({ paymentIntent: refunded });
  assert.equal(await loadGiftCard(stripe, PI_ID), null);
  assert.deepEqual(stripe.expands, [["latest_charge"]]);
  const kept = { ...refunded, latest_charge: { ...(refunded.latest_charge as object), amount_refunded: 0, refunded: false } };
  assert.ok(await loadGiftCard(fakeStripe({ paymentIntent: kept as Partial<Stripe.PaymentIntent> }), PI_ID));
});

test("an agent order's card comes from its saved items; other payments get none", async () => {
  const items = JSON.stringify([{ handle: product.handle, variantId: variant.id, quantity: 1, size: "XL" }]);
  const agentOrder = {
    id: PI_ID,
    status: "succeeded",
    amount: 4321,
    receipt_email: PRIVATE.email,
    shipping: { name: PRIVATE.name, address: { line1: PRIVATE.line1 } },
    metadata: { source: "mpp-agent", items, customerEmail: PRIVATE.email },
  } as unknown as Partial<Stripe.PaymentIntent>;

  const card = await loadGiftCard(fakeStripe({ paymentIntent: agentOrder }), PI_ID);
  assert.ok(card);
  assert.deepEqual(card.items.map((item) => item.name), [product.title]);
  assertNothingPrivate(card);
  assert.ok(!JSON.stringify(card).includes("4321"));

  const notOurs = { ...agentOrder, metadata: { items } } as Partial<Stripe.PaymentIntent>;
  assert.equal(await loadGiftCard(fakeStripe({ paymentIntent: notOurs }), PI_ID), null);
  const unpaid = { ...agentOrder, status: "requires_payment_method" } as Partial<Stripe.PaymentIntent>;
  assert.equal(await loadGiftCard(fakeStripe({ paymentIntent: unpaid }), PI_ID), null);
});

test("Stripe errors other than 'not found' are not hidden as a missing card", async () => {
  const stripe = fakeStripe();
  stripe.checkout.sessions.retrieve = async () => {
    throw Object.assign(new Error("Stripe is down"), { statusCode: 500 });
  };
  await assert.rejects(loadGiftCard(stripe, SESSION_ID), /Stripe is down/);
});

test("the buyer's order email links to the card, with no price in the line", () => {
  const line = giftCardEmailLine(PI_ID);
  assert.ok(line);
  assert.ok(line.text.includes(`/gift/${PI_ID}`));
  assert.ok(line.html.includes(`href="https://`) && line.html.includes(`/gift/${PI_ID}"`));
  assert.doesNotMatch(line.text + line.html, /\$\d/);
  assert.equal(giftCardEmailLine("17"), null);
  assert.equal(giftCardEmailLine(undefined), null);

  const route = read("app/api/stripe/webhook/route.ts");
  // Every order but one of downloads alone, where nothing is on its way (tests/sticker-download.test.ts).
  assert.match(route, /const giftCard = orderData\.downloadsOnly \? null : giftCardEmailLine\(orderData\.paymentIntentId \|\| orderData\.sessionId\)/);
  assert.match(route, /html: generateOrderEmailHTML\(orderData, storeName\) \+ \(giftCard\?\.html \?\? ""\)/);
  assert.match(route, /text: \[generateOrderEmailText\(orderData, storeName\), giftCard\?\.text\]/);
});

test("both thank-you pages link to the card by the order's own reference", () => {
  assert.equal(giftCardPath(SESSION_ID), `/gift/${SESSION_ID}`);
  for (const file of ["app/checkout/success/page.tsx", "app/monthly-deals/success/page.tsx"]) {
    const page = read(file);
    assert.match(page, /isOrderRef\(sessionId\) &&/, `${file} doesn't check the reference`);
    assert.match(page, /href=\{giftCardPath\(sessionId\)\}/, `${file} doesn't link to the card`);
  }
});

test("the card page is never cached, indexed or sent on as a referrer, and reads nothing private", () => {
  const page = read("app/gift/[ref]/page.tsx");
  assert.match(page, /export const dynamic = "force-dynamic"/);
  // The head is the card's own only when there is a card; otherwise one of the plain heads.
  assert.match(page, /return card \? giftCardMetadata : giftCardNotFoundMetadata;/);
  assert.match(page, /if \(card === "busy"\) return giftCardBusyMetadata;/);
  for (const head of [giftCardMetadata, giftCardNotFoundMetadata, giftCardBusyMetadata]) {
    assert.deepEqual(head.robots, { index: false, follow: false });
    assert.equal(head.referrer, "no-referrer");
  }
  assert.match(page, /if \(!card\) notFound\(\)/);
  // The page shows only what loadGiftCard returns; it never reads Stripe's order fields itself.
  assert.doesNotMatch(page, /customer_details|shipping_details|amount_|unit_amount|\.price\b|receipt_email|\.size\b|\.metadata\b/);
});

/*
 * A card link texted to the person getting the gift shows a preview built from the page's head.
 * The site's own share card is a priced tee ("$30"), so the card page must not inherit it. Next.js
 * replaces a parent's openGraph and twitter as a whole when the page sets its own, so the page
 * setting both, with no picture, leaves no picture and no price in the preview.
 */
test("the card's link preview has its own title and no picture or price", () => {
  const { openGraph, twitter } = giftCardMetadata;
  assert.ok(openGraph && twitter, "the page must set its own openGraph and twitter, or it inherits the site's priced share card");
  assert.equal(openGraph.title, "A gift is on its way");
  assert.equal(twitter.title, "A gift is on its way");
  assert.ok(openGraph.description && twitter.description);
  assert.equal((twitter as { card?: string }).card, "summary", "a large-picture card with no picture");
  for (const tags of [openGraph, twitter] as Array<Record<string, unknown>>) {
    for (const key of ["images", "image", "videos", "audio", "url"]) {
      assert.equal(tags[key], undefined, `the preview carries ${key}`);
    }
  }
  const head = JSON.stringify(giftCardMetadata);
  assert.doesNotMatch(head, /\$|\d+\.\d\d|price|og-club-receipt|\.png|\.jpe?g|\.webp/i, "the head carries a price or a picture");
});

test("the card's words stay plain: no sales push and no prices", () => {
  const page = read("app/gift/[ref]/page.tsx");
  const shown = (page.match(/>([^<>{}]*[A-Za-z][^<>{}]*)</g) ?? []).join(" ");
  assert.match(shown, /A gift is/);
  assert.doesNotMatch(shown, /\$|buy now|shop now|limited|hurry|sale|discount|ho ho|merry|festive|jolly/i);
});

// The card may be opened the day it's ordered or long after it arrived, and the shop doesn't
// reliably know which (most orders are placed in Printful by hand), so its words hold for both.
test("the card's words hold whether the gift is still being made, on its way or delivered", () => {
  const page = read("app/gift/[ref]/page.tsx");
  const shown = (page.match(/>([^<>{}]*[A-Za-z][^<>{}]*)</g) ?? []).join(" ");
  assert.match(shown, /It&apos;s made to order, one at a time\. This is what&apos;s coming:/);
  assert.doesNotMatch(shown, /being made|in the making|hasn.t shipped|not shipped|will ship|arrives? (soon|in|by)|tracking/i);
});

test("the card page counts a lookup only for a well-formed reference, and before Stripe is asked", () => {
  const page = read("app/gift/[ref]/page.tsx");
  const refCheck = page.indexOf("if (!isOrderRef(ref)) return null;");
  const limit = page.indexOf("if (!(await giftCardLookupAllowed(await headers()))) return \"busy\";");
  const lookup = page.indexOf("return loadGiftCard(stripe, ref);");
  assert.ok(refCheck > 0 && limit > refCheck && lookup > limit, "the order must be: shape check, limit, Stripe lookup");
  // One lookup per visit, shared by the page's head and body, so a visit is counted once.
  assert.match(page, /const lookUpCard = cache\(async \(ref: string\)/);
  assert.equal(page.match(/giftCardLookupAllowed\(/g)?.length, 1, "the limit is taken in one place");
  assert.equal(page.match(/lookUpCard\(params\.ref\)/g)?.length, 2, "the head and the body share the lookup");
  assert.match(page, /if \(card === "busy"\) return <TooManyLookups \/>;/);
});

test("a reference with no card gets a plain 'Gift note not found' title, with nothing of the order in it", () => {
  assert.equal(giftCardNotFoundMetadata.title, "Gift note not found | A-OK");
  assert.equal(giftCardBusyMetadata.title, "Please hold | A-OK");
  for (const head of [giftCardNotFoundMetadata, giftCardBusyMetadata]) {
    const json = JSON.stringify(head);
    assert.doesNotMatch(json, /gift is on its way/i, "a missing card must not say a gift is coming");
    assert.doesNotMatch(json, /cs_|pi_|\$|\d+\.\d\d|\.png|\.jpe?g|\.webp/i, "the head carries an order reference, a price or a picture");
    const { openGraph, twitter } = head;
    assert.ok(openGraph && twitter, "it sets its own preview, so the site's priced share card isn't used");
    for (const tags of [openGraph, twitter] as Array<Record<string, unknown>>) assert.equal(tags.images, undefined);
  }
});

/*
 * The printable page holds no money, so nothing a shopper or the person getting the gift reads
 * calls it a "card" (which reads as store credit, which the shop doesn't sell). It is a gift note.
 * Code names (giftCard…, /gift/<ref>) stay as they are; only the words people see are checked.
 */
test("everything people read about the printable page calls it a note, never a card", async () => {
  const { CHRISTMAS_GIFT_CARD_LINE, CHRISTMAS_GIFT_CARD_DETAIL, CHRISTMAS_LATE_ORDER_NOTE } = await import(
    "@/app/lib/christmas-delivery"
  );
  const line = giftCardEmailLine(PI_ID);
  assert.ok(line);
  // Each head's title and description, as a browser tab or a link preview shows them.
  const heads = [giftCardMetadata, giftCardNotFoundMetadata, giftCardBusyMetadata].flatMap((head) => [
    String(head.title),
    String(head.description),
    String(head.openGraph?.title),
    String(head.openGraph?.description),
  ]);
  const sentences = [CHRISTMAS_GIFT_CARD_LINE, CHRISTMAS_GIFT_CARD_DETAIL, CHRISTMAS_LATE_ORDER_NOTE, line.text, line.html, ...heads];
  for (const text of sentences) assert.doesNotMatch(text, /\bcards?\b|store credit|balance/i, text);
  assert.match(line.html, />Print a gift note</);
  assert.match(CHRISTMAS_GIFT_CARD_LINE, /print a note/);
  assert.match(CHRISTMAS_LATE_ORDER_NOTE, /print a note/);

  // The pages and buttons that show it, with comments taken out (code names like giftCard stay).
  const files = [
    "app/checkout/success/page.tsx",
    "app/monthly-deals/success/page.tsx",
    "app/gift/[ref]/page.tsx",
    "app/gift/[ref]/PrintButton.tsx",
    "app/components/ChristmasOrderBy.tsx",
    "app/gift-guide/ChristmasLateNote.tsx",
  ];
  for (const file of files) {
    const shown = readFileSync(file, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");
    assert.doesNotMatch(shown, /gift cards?\b|print (a|this) card|card lookups|the card shows/i, file);
  }
  for (const file of ["app/checkout/success/page.tsx", "app/monthly-deals/success/page.tsx"]) {
    assert.match(readFileSync(file, "utf8"), /Print a gift note/, file);
  }
  assert.match(readFileSync("app/gift/[ref]/PrintButton.tsx", "utf8"), /Print this note/);
});

/*
 * Printed, the note is the whole page: the site's header, footer, skip link and the page's own
 * buttons stay off paper, and the note fits one US Letter or A4 page (checked by printing a
 * three-line order to PDF on a local build: before this, Letter ran onto a second page and the
 * skip link printed over the "To" line). The page's print rule names `.receipt-sheet header` and
 * `.receipt-sheet footer`, so this also holds the site layout to that shape.
 */
test("the printed note hides the shop's header, footer, skip link and buttons, and keeps to one page", () => {
  const page = read("app/gift/[ref]/page.tsx");
  assert.match(page, /\.receipt-sheet header, \.receipt-sheet footer \{ display: none !important; \}/);
  assert.match(page, /<div className="[^"]*\bprint:hidden\b[^"]*">\s*<p>[\s\S]*?<PrintButton \/>[\s\S]*?<\/div>\s*<\/div>/);

  const chrome = read("app/components/layout/SiteChrome.tsx");
  assert.match(chrome, /<div className="receipt-sheet">\s*<Navbar \/>[\s\S]*?<Footer \/>\s*<\/div>/);
  assert.match(read("app/components/layout/Navbar.tsx"), /<header\b/);
  assert.match(read("app/components/layout/Footer.tsx"), /<footer\b/);
  assert.match(chrome, /href="#main"\s+className="[^"]*\bprint:hidden\b/);

  // In print the note uses the page's full width. A long order takes two columns, a longer one three
  // with smaller pictures and names, and neither an item nor the buyer's message is split across pages.
  assert.match(page, /<div className="mx-auto max-w-xl print:max-w-none">/);
  assert.match(page, /const TWO_COLUMNS_FROM = 4;/);
  assert.match(page, /const THREE_COLUMNS_FROM = 7;/);
  assert.match(
    page,
    /card\.items\.length >= THREE_COLUMNS_FROM \? 3 : card\.items\.length >= TWO_COLUMNS_FROM \? 2 : 1;/
  );
  assert.match(page, /printColumns === 3\s*\? "print:grid print:grid-cols-3/);
  assert.match(page, /printColumns === 2\s*\? "print:grid print:grid-cols-2/);
  assert.match(page, /<li [^>]*className=\{?[`"][^`"]*\bprint:break-inside-avoid\b/);
  assert.match(page, /<p className="ph-no-capture [^"]*\bprint:break-inside-avoid\b[^"]*">\s*\{card\.message\}/);
});
