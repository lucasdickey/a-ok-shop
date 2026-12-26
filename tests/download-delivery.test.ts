// Downloads bought in the shop's cart (app/lib/downloads.ts): checkout charges no shipping for them and
// sells them only to visitors in the US and Canada, the thank-you page's lookup hands each over by a link
// signed for that order and file that runs out, the link route checks it, and the emails say where to get it.
// No such product is on sale yet, so this file adds one to the in-memory catalog (each test file runs in
// its own process, so no other test sees it).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type Stripe from "stripe";
import { NextRequest } from "next/server";
import catalogData from "../product-catalog.json";
import { getAllProducts, getProductByHandle, isShopOnlyDownload, orderDownloads } from "@/app/lib/catalog";
import { createStoreCheckoutSession, downloadCountryError, priceStoreCart } from "@/app/lib/store-checkout";
import {
  DOWNLOAD_CHECKOUT_NOTE,
  DOWNLOAD_COUNTRY_NOTE,
  DOWNLOAD_SHOP_ONLY_NOTE,
} from "@/app/lib/shipping";
import {
  DOWNLOAD_LINK_MINUTES,
  cartDownloads,
  cartDownloadsOnly,
  checkDownloadLink,
  downloadEmail,
  downloadLink,
  downloadOwnerLines,
  isArchiveDownloadPath,
} from "@/app/lib/downloads";
import { loadOrderSummary } from "@/app/lib/order-summary";
import { ownerAlertEmail, printfulRecoveredEmail, type Order } from "@/app/lib/paid-orders";
import { printFilePage } from "@/app/lib/archive-file";
import { signPrintFilePath, sendToPrintful } from "@/app/lib/printful";
import { fairMadeLine } from "@/app/lib/fair-made";
import { productQuestions } from "@/app/lib/product-questions";

const HANDLE = "test-desk-download";
const VARIANT = "gid://a-ok/ProductVariant/990000000001";
const FILE = "downloads/test-kit/test-kit-v1.zip";
const SECRET = "test-archive-reading-key";
const ORDER = "cs_live_d1O2w3N4l5O6a7D8o9R0d1E2r3T4e5S6t7K8i9T0";
const OTHER_ORDER = "cs_live_z9Y8x7W6v5U4t3S2r1Q0p9O8n7M6l5K4j3I2h1G0";
const NOW = new Date("2026-12-20T12:00:00Z");

(catalogData.products.edges as unknown[]).push({
  node: {
    id: "gid://a-ok/Product/990000000000",
    handle: HANDLE,
    title: "Test Desk Download",
    description: "A test download.",
    productType: "Digital",
    vendor: "A-OK",
    tags: ["digital"],
    download: FILE,
    priceRange: {
      minVariantPrice: { amount: "10.00", currencyCode: "USD" },
      maxVariantPrice: { amount: "10.00", currencyCode: "USD" },
    },
    images: { edges: [] },
    variants: {
      edges: [
        {
          node: {
            id: VARIANT,
            title: "Digital",
            sku: "digital-test-desk-download",
            price: { amount: "10.00", currencyCode: "USD" },
            availableForSale: true,
            selectedOptions: [],
          },
        },
      ],
    },
    options: [],
    availableForSale: true,
    createdAt: "2026-12-19T00:00:00Z",
    updatedAt: "2026-12-19T00:00:00Z",
  },
});

/** A tee on sale in Black, for mixed carts. */
function teeLine() {
  const tee = getProductByHandle("a-ok-long-context-tee");
  assert.ok(tee, "the Long Context Tee is in the catalog");
  const variant = tee.variants.edges
    .map((edge) => edge.node)
    .find((node) => node.availableForSale && node.selectedOptions?.some((o) => o.value === "Black"));
  assert.ok(variant, "the Long Context Tee is on sale in Black");
  return { variantId: variant.id, quantity: 1, size: "M", color: "Black" };
}
const kitLine = { variantId: VARIANT, quantity: 1 };

test("the test download is a shop download: in the storefront, no open link, refused to agents", () => {
  assert.ok(getAllProducts().some((product) => product.handle === HANDLE));
  assert.equal(isShopOnlyDownload(HANDLE), true);
  assert.equal(isShopOnlyDownload("a-ok-machine-payable-sticker"), false, "the sticker's file is a public site path");
  assert.deepEqual(orderDownloads([{ handle: HANDLE }]), [], "a private file never gets an open link");
  assert.equal(isArchiveDownloadPath(FILE), true);
  for (const bad of ["merch/x/y.png", "downloads/../x.zip", "downloads/a/b/c.zip", "downloads/a/b.png", "/downloads/a/b.zip", "downloads/a b/c.zip"]) {
    assert.equal(isArchiveDownloadPath(bad), false, bad);
  }
});

test("a cart of downloads alone pays no shipping and has no express; a mixed cart ships as its printed items do", () => {
  const alone = priceStoreCart([kitLine]);
  assert.ok(!("error" in alone));
  assert.equal(alone.shippingCents, 0);
  assert.equal(alone.downloadsOnly, true);
  assert.equal(alone.downloads, 1);
  assert.equal(alone.express, false);
  assert.deepEqual(alone.shippingCountries, ["US", "CA"]);

  const tee = priceStoreCart([teeLine()]);
  const mixed = priceStoreCart([teeLine(), kitLine]);
  assert.ok(!("error" in tee) && !("error" in mixed));
  assert.equal(mixed.downloadsOnly, false);
  assert.equal(mixed.subtotalCents, tee.subtotalCents + 1000, "the download counts toward the subtotal");
  assert.deepEqual(mixed.shippingCountries, tee.shippingCountries);
  assert.equal(mixed.express, tee.express);
  assert.equal(mixed.expressCents, tee.expressCents, "a download adds nothing to express");
});

test("a download can't go in an order for a European country", () => {
  const priced = priceStoreCart([teeLine(), kitLine], [], "NO");
  assert.ok("error" in priced);
  assert.match(priced.error, /Test Desk Download/);
});

test("downloads are sold through the shop's own checkout, to visitors in the US and Canada only", () => {
  assert.equal(downloadCountryError(0, undefined), null, "a cart without downloads is never refused for this");
  assert.equal(downloadCountryError(1, undefined), DOWNLOAD_SHOP_ONLY_NOTE);
  for (const country of ["US", "CA", "us", " ca "]) assert.equal(downloadCountryError(1, country), null, country);
  for (const country of [null, "", "DE", "GB", "USA", "XX "]) assert.equal(downloadCountryError(1, country), DOWNLOAD_COUNTRY_NOTE, String(country));
});

/** A Stripe stand-in that records the sessions asked for. */
function fakeStripe() {
  const created: Stripe.Checkout.SessionCreateParams[] = [];
  const stripe = {
    checkout: {
      sessions: {
        create: async (params: Stripe.Checkout.SessionCreateParams) => {
          created.push(params);
          return { id: `cs_test_${created.length}`, status: "open", url: "https://checkout.stripe.com/x", expires_at: 0, metadata: params.metadata };
        },
        list: async () => ({ data: [] }),
      },
    },
  } as unknown as Stripe;
  return { stripe, created };
}

test("a checkout of downloads alone asks for a billing address, offers no shipping or gift note, and says where the link comes", async () => {
  const { stripe, created } = fakeStripe();
  const result = await createStoreCheckoutSession(stripe, [kitLine], { baseUrl: "https://a-ok.ai", giftMessage: true, buyerCountry: "US" });
  assert.ok(!("error" in result));
  const params = created.at(-1)!;
  assert.equal(params.shipping_address_collection, undefined);
  assert.equal(params.shipping_options, undefined);
  assert.equal(params.billing_address_collection, "required");
  assert.equal(params.custom_fields, undefined, "no gift note: there is no packing slip");
  assert.equal(params.phone_number_collection, undefined);
  assert.equal((params.custom_text?.submit as { message?: string } | undefined)?.message, DOWNLOAD_CHECKOUT_NOTE);
  assert.equal(params.custom_text?.shipping_address, undefined);
});

test("a mixed checkout keeps shipping and the gift note; the agent and deal checkouts refuse downloads", async () => {
  const { stripe, created } = fakeStripe();
  const mixed = await createStoreCheckoutSession(stripe, [teeLine(), kitLine], { baseUrl: "https://a-ok.ai", giftMessage: true, buyerCountry: "CA" });
  assert.ok(!("error" in mixed));
  const params = created.at(-1)!;
  assert.ok(params.shipping_address_collection?.allowed_countries.length);
  assert.equal(params.shipping_options?.length, 1);
  assert.equal(params.custom_fields?.length, 1);

  const before = created.length;
  // The AI-agent (ChatGPT) and monthly-deal routes pass no buyerCountry.
  const agent = await createStoreCheckoutSession(stripe, [kitLine], { baseUrl: "https://a-ok.ai" });
  assert.deepEqual(agent, { error: DOWNLOAD_SHOP_ONLY_NOTE });
  const abroad = await createStoreCheckoutSession(stripe, [teeLine(), kitLine], { baseUrl: "https://a-ok.ai", buyerCountry: "DE" });
  assert.deepEqual(abroad, { error: DOWNLOAD_COUNTRY_NOTE });
  const unknown = await createStoreCheckoutSession(stripe, [kitLine], { baseUrl: "https://a-ok.ai", buyerCountry: null });
  assert.deepEqual(unknown, { error: DOWNLOAD_COUNTRY_NOTE });
  assert.equal(created.length, before, "no session is opened for a refused cart");
});

test("the shop's checkout route passes the visitor's country", async () => {
  const { readFileSync } = await import("node:fs");
  const route = readFileSync("app/api/catalog/checkout/route.ts", "utf8");
  assert.match(route, /buyerCountry: country,/);
  for (const file of ["app/api/acp/checkout/route.ts", "app/api/monthly-deals/create-checkout-session/route.ts"]) {
    assert.doesNotMatch(readFileSync(file, "utf8"), /buyerCountry/, `${file} must not sell downloads`);
  }
});

test("a download link works for its own order and file, for an hour, and nothing else passes", () => {
  const link = downloadLink(ORDER, FILE, SECRET, NOW);
  assert.match(link, /^\/api\/download\?/);
  const query = new URL(link, "https://a-ok.ai").searchParams;
  assert.deepEqual(checkDownloadLink(query, SECRET, NOW), { status: "ok", order: ORDER, path: FILE });
  const almost = new Date(NOW.getTime() + (DOWNLOAD_LINK_MINUTES * 60 - 1) * 1000);
  assert.equal(checkDownloadLink(query, SECRET, almost).status, "ok");
  const later = new Date(NOW.getTime() + DOWNLOAD_LINK_MINUTES * 60 * 1000);
  assert.deepEqual(checkDownloadLink(query, SECRET, later), { status: "expired", order: ORDER });

  const altered = (key: string, value: string) => {
    const copy = new URLSearchParams(query);
    copy.set(key, value);
    return checkDownloadLink(copy, SECRET, NOW).status;
  };
  assert.equal(altered("order", OTHER_ORDER), "invalid");
  assert.equal(altered("file", "downloads/test-kit/other.zip"), "invalid");
  assert.equal(altered("file", "merch/x/a-ok-tee-print.png"), "invalid");
  assert.equal(altered("expires", String(Number(query.get("expires")) + 86400)), "invalid");
  assert.equal(altered("sig", "x".repeat(43)), "invalid");
  assert.equal(altered("order", "pi_3QabcDEFghiJKLmnoPQRstu1"), "invalid", "agent orders have no thank-you page");
  assert.equal(checkDownloadLink(query, "another-key", NOW).status, "invalid");
  // A print-file signature for the same path, under its own label, can't pass for a download link.
  const printSig = new URLSearchParams(query);
  printSig.set("sig", signPrintFilePath(FILE, SECRET));
  assert.equal(checkDownloadLink(printSig, SECRET, NOW).status, "invalid");
  // An expired link with a bad signature says nothing about its order.
  const forgedOld = new URLSearchParams(query);
  forgedOld.set("expires", "1");
  assert.equal(checkDownloadLink(forgedOld, SECRET, NOW).status, "invalid");
});

test("an order's downloads, once each, and whether it holds nothing else", () => {
  const tee = teeLine().variantId;
  assert.deepEqual(cartDownloads([tee, VARIANT, VARIANT]), [{ handle: HANDLE, title: "Test Desk Download", path: FILE }]);
  assert.deepEqual(cartDownloads([tee]), []);
  assert.equal(cartDownloadsOnly([VARIANT]), true);
  assert.equal(cartDownloadsOnly([VARIANT, tee]), false);
  assert.equal(cartDownloadsOnly([]), false);
  // The agent-only sticker's file is public and handed over by its own route, never here.
  const sticker = getProductByHandle("a-ok-machine-payable-sticker");
  if (sticker) assert.deepEqual(cartDownloads([sticker.variants.edges[0].node.id]), []);
});

/** A Stripe stand-in for the order lookup: one session, its lines. */
function lookupStripe(session: Partial<Stripe.Checkout.Session>, variantIds: string[]) {
  return {
    checkout: {
      sessions: {
        retrieve: async () => ({ id: ORDER, object: "checkout.session", status: "complete", currency: "usd", ...session }) as Stripe.Checkout.Session,
        listLineItems: async () => ({
          has_more: false,
          data: variantIds.map((variantId, index) => ({
            id: `li_${index}`,
            quantity: 1,
            amount_total: 1000,
            description: "Line",
            price: { product: { id: `prod_${index}`, metadata: { variantId, size: "", color: "" } } },
          })),
        }),
      },
    },
  } as unknown as Parameters<typeof loadOrderSummary>[0];
}

test("the thank-you page's lookup hands each download over by a fresh link for that order", async () => {
  const paid = { payment_status: "paid" as const, payment_intent: null };
  const order = await loadOrderSummary(lookupStripe(paid, [VARIANT]), ORDER, NOW, { PRINT_FILES_GITHUB_TOKEN: SECRET });
  assert.ok(order);
  assert.equal(order.downloadsOnly, true);
  assert.equal(order.downloads.length, 1);
  const { title, url } = order.downloads[0];
  assert.equal(title, "Test Desk Download");
  assert.ok(url);
  assert.deepEqual(checkDownloadLink(new URL(url, "https://a-ok.ai").searchParams, SECRET, NOW), { status: "ok", order: ORDER, path: FILE });

  // A code that brought the order to $0: Stripe marks it "no payment required", and it is still answered.
  const free = await loadOrderSummary(lookupStripe({ payment_status: "no_payment_required", payment_intent: null }, [VARIANT]), ORDER, NOW, {
    PRINT_FILES_GITHUB_TOKEN: SECRET,
  });
  assert.equal(free?.downloads.length, 1);

  // Without the archive's key, no link can be made: the page says whom to write to.
  const keyless = await loadOrderSummary(lookupStripe(paid, [VARIANT, teeLine().variantId]), ORDER, NOW, {});
  assert.deepEqual(keyless?.downloads, [{ title: "Test Desk Download", url: null }]);
  assert.equal(keyless?.downloadsOnly, false);

  // Unpaid or refunded: no answer, so no link.
  assert.equal(await loadOrderSummary(lookupStripe({ payment_status: "unpaid" }, [VARIANT]), ORDER, NOW, { PRINT_FILES_GITHUB_TOKEN: SECRET }), null);
  const refunded = {
    payment_status: "paid" as const,
    payment_intent: { id: "pi_1", status: "succeeded", latest_charge: { id: "ch_1", refunded: true, amount: 1000, amount_refunded: 1000 } },
  } as unknown as Partial<Stripe.Checkout.Session>;
  assert.equal(await loadOrderSummary(lookupStripe(refunded, [VARIANT]), ORDER, NOW, { PRINT_FILES_GITHUB_TOKEN: SECRET }), null);
});

test("the buyer's email links to their order page, never to a link that runs out", () => {
  const alone = downloadEmail({ order: ORDER, titles: ["Test Desk Download"], downloadsOnly: true });
  assert.equal(alone.subject, "Your A-OK download");
  assert.ok(alone.text.includes(`/checkout/success?session_id=${ORDER}`));
  assert.ok(alone.html.includes(`/checkout/success?session_id=${ORDER}`));
  assert.doesNotMatch(alone.text + alone.html, /\/api\/download|sig=/);
  assert.doesNotMatch(alone.text, /printed for you/);
  const mixed = downloadEmail({ order: ORDER, titles: ["Test Desk Download"], downloadsOnly: false });
  assert.match(mixed.text, /The rest of your order is printed for you/);
});

test("the owner's order email names the download, and says when the buyer can't get it", () => {
  assert.deepEqual(downloadOwnerLines([teeLine().variantId], { PRINT_FILES_GITHUB_TOKEN: SECRET }), []);
  const ready = downloadOwnerLines([VARIANT], { PRINT_FILES_GITHUB_TOKEN: SECRET });
  assert.equal(ready.length, 1);
  assert.match(ready[0], /Test Desk Download\. The buyer gets it from their order page/);
  const stuck = downloadOwnerLines([VARIANT], {});
  assert.match(stuck.join(" "), /PRINT_FILES_GITHUB_TOKEN isn't set/);
  assert.match(stuck.join(" "), new RegExp(FILE));
  // The file's GitHub page, as the print files get, which opens with the owner's own sign-in.
  assert.equal(stuck[2], `${FILE} on GitHub: https://github.com/lucasdickey/a-ok-print-files/blob/main/${FILE}`);
  assert.equal(downloadOwnerLines([VARIANT], { PRINT_FILES_REPO: "owner/archive" })[2], `${FILE} on GitHub: ${printFilePage(FILE, { PRINT_FILES_REPO: "owner/archive" })}`);
  // A download the buyer gets by themselves needs no page.
  assert.doesNotMatch(ready.join(" "), /github\.com/);
});

test("with GitHub refusing the key, the owner's email says the buyer's download fails and how to send it", (t) => {
  const refused = { kind: "refused", status: 401 } as const;
  const stuck = downloadOwnerLines([VARIANT], { PRINT_FILES_GITHUB_TOKEN: SECRET }, refused);
  assert.equal(stuck.length, 3);
  assert.match(stuck[0], /^Download: Test Desk Download\. The buyer can't get it yet: .*download link, but it fails while GitHub refuses the print-files key/);
  assert.doesNotMatch(stuck.join(" "), /The buyer gets it from their order page/);
  assert.match(stuck[1], new RegExp(`email the buyer the file from the print-files archive \\(${FILE}\\)\\.$`));
  assert.equal(stuck[2], `${FILE} on GitHub: ${printFilePage(FILE)}`);
  // Never the buyer's signed link, which works for anyone holding it, nor the key.
  assert.doesNotMatch(stuck.join(" "), /\/api\/download|sig=/);
  assert.ok(!stuck.join(" ").includes(SECRET));
  // A key that works, or a check GitHub didn't answer, says nothing about the download: the usual line.
  for (const check of [{ kind: "works", ends: "never" } as const, { kind: "no-answer", why: "timed-out" } as const, undefined]) {
    assert.match(downloadOwnerLines([VARIANT], { PRINT_FILES_GITHUB_TOKEN: SECRET }, check).join(" "), /The buyer gets it from their order page/);
  }
  // An unset key is still named as such, whatever the check says.
  assert.match(downloadOwnerLines([VARIANT], {}, refused).join(" "), /PRINT_FILES_GITHUB_TOKEN isn't set/);

  // The whole email for an order of the download alone.
  process.env.PRINT_FILES_GITHUB_TOKEN = SECRET;
  t.after(() => delete process.env.PRINT_FILES_GITHUB_TOKEN);
  const order: Order = {
    sessionId: ORDER,
    paymentIntentId: null,
    source: "a-ok-shop-catalog",
    createdAt: NOW,
    customerName: "Ada Buyer",
    customerEmail: "ada@example.com",
    customerPhone: "",
    shippingName: "",
    shippingAddress: null,
    items: [{ name: "Test Desk Download", quantity: 1, size: "", color: "", variantId: VARIANT, sku: "", amountTotal: 1000 }],
    amountSubtotal: 1000,
    amountShipping: 0,
    amountTax: 0,
    amountTotal: 1000,
    livemode: true,
  };
  const email = ownerAlertEmail(order, { status: "nothing-to-ship" }, NOW, NOW, refused);
  assert.match(email.text, /The buyer can't get it yet/);
  assert.doesNotMatch(email.text, /The buyer gets it from their order page/);
  assert.match(email.text, /PRINT-FILES KEY REFUSED: .*buyers' downloads fail/);
  assert.ok(!email.text.includes(SECRET) && !email.html.includes(SECRET), "the key is in the email");
  assert.match(ownerAlertEmail(order, { status: "nothing-to-ship" }, NOW, NOW).text, /The buyer gets it from their order page/);
});

test("the 'now with Printful' retry email says about the download and the key what the first email says", (t) => {
  // The retry email reads the clock itself, so the clock stands still: the key's "in 2 days" can't turn into "in 1 day" between the emails.
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  process.env.PRINT_FILES_GITHUB_TOKEN = SECRET;
  t.after(() => delete process.env.PRINT_FILES_GITHUB_TOKEN);
  const tee = teeLine();
  const order: Order = {
    sessionId: ORDER,
    paymentIntentId: "pi_retry",
    source: "a-ok-shop-catalog",
    // Paid a day before the email, so an email that counts from the order's date instead of today's fails here.
    createdAt: new Date(NOW.getTime() - 24 * 60 * 60 * 1000),
    customerName: "Ada Buyer",
    customerEmail: "ada@example.com",
    customerPhone: "",
    shippingName: "Ada Buyer",
    shippingAddress: { line1: "1 Main St", line2: null, city: "Portland", state: "OR", postal_code: "97201", country: "US" },
    items: [
      { name: "A-OK Long Context Tee - Black / M", quantity: 1, size: "M", color: "Black", variantId: tee.variantId, sku: "", amountTotal: 3000 },
      { name: "Test Desk Download", quantity: 1, size: "", color: "", variantId: VARIANT, sku: "", amountTotal: 1000 },
    ],
    amountSubtotal: 4000,
    amountShipping: 500,
    amountTax: 0,
    amountTotal: 4500,
    livemode: true,
  };
  const sent = { status: "sent", externalId: "pi_retry", printfulId: 123, printfulStatus: "draft", alreadyThere: true } as const;
  const retryUntil = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const owed = (text: string) => text.split("\n").filter((line) => /^(Download: |To get it to them sooner|Email the buyer|downloads\/.* on GitHub: |PRINT-FILES KEY )/.test(line));

  const refused = { kind: "refused", status: 401 } as const;
  const endsSoon = { kind: "works", ends: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000) } as const;
  for (const check of [refused, endsSoon, { kind: "works", ends: "never" } as const, { kind: "no-answer", why: "timed-out" } as const, undefined]) {
    const first = ownerAlertEmail(order, sent, retryUntil, new Date(), check);
    const retry = printfulRecoveredEmail(order, sent, retryUntil, check);
    assert.ok(owed(first.text).length > 0, JSON.stringify(check));
    assert.deepEqual(owed(retry.text), owed(first.text), JSON.stringify(check));
    const htmlWords = retry.html.replace(/<a href="[^"]*">([^<]*)<\/a>/g, "$1");
    for (const line of owed(retry.text)) assert.ok(htmlWords.includes(line.replace(/'/g, "&#39;")), line);
    for (const body of [retry.text, retry.html]) {
      assert.ok(!body.includes(SECRET), "the key is in the email");
      assert.doesNotMatch(body, /\/api\/download|\/api\/printful\/print-file|[?&]sig=/);
    }
  }

  // With the key refused: the buyer's download fails, the owner gets the file's page, and the key warning.
  const retry = printfulRecoveredEmail(order, sent, retryUntil, refused).text;
  assert.match(retry, /^This order reached Printful on a retry$/m);
  assert.match(retry, /The buyer can't get it yet/);
  assert.ok(retry.includes(`${FILE} on GitHub: ${printFilePage(FILE)}`));
  // In the HTML version the page is a link, as each print file's page is.
  const html = printfulRecoveredEmail(order, sent, retryUntil, refused).html;
  assert.ok(html.includes(`${FILE} on GitHub: <a href="${printFilePage(FILE)}">${printFilePage(FILE)}</a>`));
  assert.match(retry, /^PRINT-FILES KEY REFUSED: /m);
  // The key's warning when it ends soon; the usual download line when it works.
  assert.match(printfulRecoveredEmail(order, sent, retryUntil, endsSoon).text, /^PRINT-FILES KEY ENDS /m);
  assert.match(printfulRecoveredEmail(order, sent, retryUntil, { kind: "works", ends: "never" }).text, /The buyer gets it from their order page/);
});

test("an order of downloads alone is 'nothing to ship' even with Printful's settings off", async () => {
  const result = await sendToPrintful(
    {
      sessionId: ORDER,
      paymentIntentId: null,
      livemode: false,
      customerName: "",
      customerEmail: "",
      customerPhone: "",
      shippingName: "",
      shippingAddress: null,
      items: [{ name: "Test Desk Download", quantity: 1, size: "", color: "", variantId: VARIANT, sku: "", amountTotal: 1000 }],
    },
    { settings: { token: "", redis: false, autoConfirm: false, sendTestOrders: false, fileBaseUrl: "", siteUrl: "https://a-ok.ai" } }
  );
  assert.deepEqual(result, { status: "nothing-to-ship" });
});

test("a shop download's page says how it arrives, that agents can't buy it and that it can't be returned; the fair-made count leaves it out", () => {
  const questions = productQuestions({
    handle: HANDLE,
    priceCents: 1000,
    colors: [],
    isClothing: false,
    garment: null,
    sizeChart: null,
    now: NOW,
    download: true,
    shopDownload: true,
  });
  assert.deepEqual(questions.map((q) => q.id), ["arrive", "agent", "returns"]);
  assert.match(questions[0].answer, /right after you pay/);
  // ChatGPT and the agent payment route refuse it; an agent in the shopper's browser can add it to the cart.
  assert.match(questions[1].answer, /^Not through ChatGPT or an agent payment\. An agent using this website can add it to your cart for you to pay for\./);
  // The Terms' and the Return Policy page's rule for downloads (app/terms/page.tsx, app/returns/page.tsx).
  assert.match(questions[2].answer, /^No\. Downloads can't be returned\. If the file won't download or open, email returns@a-ok\.ai and we'll send you a working copy, or refund it if we can't\.$/);
  assert.equal(questions[2].link?.href, "/returns");
  assert.match(readFileSync("app/returns/page.tsx", "utf8"), /Downloads can&apos;t be returned\. If a file won&apos;t download or open, email returns@a-ok\.ai/);
  const all = getAllProducts();
  assert.equal(fairMadeLine(all), fairMadeLine(all.filter((product) => product.handle !== HANDLE)));
});

test("the download route: a good link goes to GitHub, an old one back to the order page, anything else is refused in words", async () => {
  const savedToken = process.env.PRINT_FILES_GITHUB_TOKEN;
  const savedFetch = globalThis.fetch;
  const savedError = console.error;
  console.error = () => {};
  let githubStatus = 200;
  const asked: string[] = [];
  globalThis.fetch = (async (input: string) => {
    asked.push(String(input));
    if (githubStatus !== 200) return new Response("", { status: githubStatus });
    return new Response(JSON.stringify({ type: "file", download_url: "https://raw.githubusercontent.com/x?token=short" }), { status: 200 });
  }) as typeof fetch;
  try {
    const { GET } = await import("@/app/api/download/route");
    const call = (path: string) => GET(new NextRequest(`https://a-ok.ai${path}`));

    process.env.PRINT_FILES_GITHUB_TOKEN = SECRET;
    const good = await call(downloadLink(ORDER, FILE, SECRET));
    assert.equal(good.status, 302);
    assert.equal(good.headers.get("location"), "https://raw.githubusercontent.com/x?token=short");
    assert.equal(good.headers.get("cache-control"), "no-store");
    assert.ok(asked.at(-1)?.endsWith(`/contents/${FILE}`), asked.at(-1));

    const old = await call(downloadLink(ORDER, FILE, SECRET, new Date(Date.now() - 2 * 60 * 60 * 1000)));
    assert.equal(old.status, 302);
    assert.equal(old.headers.get("location"), `https://a-ok.ai/checkout/success?session_id=${ORDER}`);

    const forged = await call(downloadLink(ORDER, FILE, "not-the-key"));
    assert.equal(forged.status, 404);
    assert.match(forged.headers.get("content-type") ?? "", /text\/html/);
    assert.match(await forged.text(), /isn't valid/);

    githubStatus = 500;
    const down = await call(downloadLink(ORDER, FILE, SECRET));
    assert.equal(down.status, 502);
    assert.match(await down.text(), /returns@a-ok\.ai/);

    delete process.env.PRINT_FILES_GITHUB_TOKEN;
    const keyless = await call(downloadLink(ORDER, FILE, SECRET));
    assert.equal(keyless.status, 503);
  } finally {
    if (savedToken === undefined) delete process.env.PRINT_FILES_GITHUB_TOKEN;
    else process.env.PRINT_FILES_GITHUB_TOKEN = savedToken;
    globalThis.fetch = savedFetch;
    console.error = savedError;
  }
});
