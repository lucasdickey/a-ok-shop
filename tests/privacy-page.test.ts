import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { giftCardCheckoutParams } from "@/app/lib/gift-code";

/*
 * The privacy page (app/privacy/page.tsx) says who gets people's details and what is kept in their browser.
 * These tests catch some changes that leave the page behind, not all: they can't notice a brand-new outside
 * service, a new item kept by a file already listed below, or a cookie set in a way `uses` doesn't match.
 */

const root = process.cwd();
const page = readFileSync(path.join(root, "app/privacy/page.tsx"), "utf8");
/** The page's words, with JSX line breaks and spacing folded. */
const words = page.replace(/\{' '\}/g, " ").replace(/\s+/g, " ");

function sources(dir: string): Array<{ file: string; text: string }> {
  return readdirSync(path.join(root, dir), { recursive: true, encoding: "utf8" })
    .filter((name) => /\.(ts|tsx|js)$/.test(name))
    .map((name) => ({ file: path.join(dir, name), text: readFileSync(path.join(root, dir, name), "utf8") }));
}

const code = [...sources("app"), { file: "next.config.js", text: readFileSync(path.join(root, "next.config.js"), "utf8") }].filter(
  ({ file }) => file !== path.join("app", "privacy", "page.tsx")
);

test("every service the shop sends people's details to is named on the page", () => {
  const services: Array<[name: string, inCode: RegExp]> = [
    ["Stripe", /from ["']stripe["']/],
    ["Printful", /api\.printful\.com/],
    ["Resend", /api\.resend\.com/],
    ["PostHog", /i\.posthog\.com/],
    ["Vercel", /@vercel\/analytics/],
  ];
  for (const [name, inCode] of services) {
    assert.ok(code.some(({ text }) => inCode.test(text)), `${name} is no longer in the code: take it off the page`);
    assert.ok(page.includes(`<strong>${name}</strong>`), name);
  }
});

test("visits go straight to PostHog's own address, as the page says, never through the shop's", () => {
  assert.ok(words.includes("goes straight from your browser to PostHog&apos;s own address, us.i.posthog.com"));
  const inCode = (name: string) => readFileSync(path.join(root, name), "utf8");
  assert.match(inCode("app/lib/analytics.ts"), /api_host: 'https:\/\/us\.i\.posthog\.com',/);
  // Nothing in the shop passes requests on to PostHog: its address is in no other file but the page.
  for (const name of ["next.config.js", "middleware.ts", "vercel.json"]) assert.doesNotMatch(inCode(name), /posthog\.com/, name);
  const naming = code.filter(({ text }) => /posthog\.com/.test(text)).map(({ file }) => file.split(path.sep).join("/"));
  assert.deepEqual(naming, ["app/lib/analytics.ts"]);
});

test("whatever the shop keeps in the browser is a kind the page lists", () => {
  // File that uses the browser's storage or sets a cookie, and the page's words for what it keeps.
  const listed: Record<string, string> = {
    "app/api/print-requests/route.ts": "if you ask us to print a Chaos Monkey",
    "app/checkout/success/page.tsx": "your recent order references",
    "app/components/ShippingNotice.tsx": "the country your connection seems to be in",
    "app/components/cart/CartProvider.tsx": "Your cart",
    "app/lib/product-choice.ts": "the color and size you last picked",
    "app/lib/source-tag.ts": "The tag of the post, ad or link that brought you here",
    "app/monthly-deals/success/page.tsx": "Your cart",
  };
  const uses = /(?:window\.(?:local|session)Storage|\blocalStorage\.|\bsessionStorage\.|document\.cookie|cookies\.set\()/;
  const found = code.filter(({ text }) => uses.test(text)).map(({ file }) => file.split(path.sep).join("/"));
  assert.deepEqual(found.sort(), Object.keys(listed).sort());
  for (const [file, kept] of Object.entries(listed)) assert.ok(words.includes(kept), `${file}: ${kept}`);
  // The cart keeps a second thing, for the tab alone: what it last sent to checkout, under the end of that checkout's id.
  const cart = readFileSync(path.join(root, "app/lib/saved-cart.ts"), "utf8");
  assert.match(cart, /slice\(-12\);\s*tab\(\)\?\.setItem\(CHECKOUT_KEY, JSON\.stringify\(\{ order, shirts: lines\.map\(shirt\) \}\)\);/);
  assert.match(words, /Until you close the tab: [^<]* what you last took to checkout, with the last characters of its reference/);
  // PostHog numbers the tab too (its sessionid.js), unless its settings turn its storage off or into memory alone.
  assert.doesNotMatch(readFileSync(path.join(root, "app/lib/analytics.ts"), "utf8"), /persistence/);
  assert.match(words, /Until you close the tab: [^<]* PostHog&apos;s number for the tab,/);
});

test("the page says how long a gift card checkout keeps an IP address, and that Stripe keeps the card's code and value", () => {
  // Said whether or not gift cards are on sale: each line starts from what the buyer does.
  const route = readFileSync(path.join(root, "app/api/gift-card/checkout/route.ts"), "utf8");
  assert.match(route, /const WINDOW_SECONDS = 10 \* 60;/);
  assert.match(route, /takeRateLimit\(`giftcard-checkout:ip:\$\{visitorAddress\(request\.headers\)\}`, CHECKOUTS_PER_ADDRESS, WINDOW_SECONDS\)/);
  assert.match(words, /for up to ten minutes when you open a thank-you page, a printable gift note or a gift card checkout,/);
  const { metadata } = giftCardCheckoutParams(5000, { baseUrl: "https://a-ok.ai", code: "GIFT23456789ABCD" });
  assert.equal(metadata?.gift_card_code, "GIFT23456789ABCD");
  assert.equal(metadata?.gift_card_cents, "5000");
  assert.match(words, /When you start to buy a gift card, Stripe keeps its code and value with the record of that checkout/);
});

test("the page says how long the checkout's limit keeps an IP address", () => {
  assert.match(readFileSync(path.join(root, "app/lib/checkout-limit.ts"), "utf8"), /takeRateLimit\(key, CHECKOUTS_PER_MINUTE, 60,/);
  assert.match(words, /we keep your IP address for [^.]*, and for up to a minute when you press Checkout, or an AI assistant does it for you\./);
});

test("what the page says is added to Stripe's record is true of the cart's button and the gift card's", () => {
  assert.match(
    words,
    /When you press Checkout or start to buy a gift card, we add to Stripe&apos;s record the country your connection seems to be in, whether you or an AI agent opened the checkout, the random number our visit counter PostHog gave your browser, and the tag of the post or link that brought you/
  );
  for (const route of ["app/api/catalog/checkout/route.ts", "app/api/gift-card/checkout/route.ts"]) {
    const source = readFileSync(path.join(root, route), "utf8");
    const labels = source.slice(source.indexOf("buildCheckoutLabels({"));
    for (const label of ["channel", "country", "analyticsId", "sourceTag"]) assert.match(labels, new RegExp(`\\b${label}\\b`), `${route}: ${label}`);
  }
});
