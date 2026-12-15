import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildProductJsonLd, productUrl } from "@/app/lib/agent-docs";
import { getAllProducts, getProductByHandle } from "@/app/lib/catalog";
import {
  expressFor,
  expressLongestBusinessDays,
  longestBusinessDays,
  EXPRESS_BUSINESS_DAYS,
  FASTEST_BUSINESS_DAYS,
} from "@/app/lib/delivery-time";
import { EXPRESS_SHIPPING_CENTS, FLAT_SHIPPING_CENTS, FREE_SHIPPING_THRESHOLD_CENTS, shipsNothing } from "@/app/lib/shipping";
import { siteJsonLd } from "@/app/lib/site-jsonld";
import { SITE_URL } from "@/app/lib/site";
import { productShareMetadata } from "@/app/lib/share";
import { offSaleProductPath } from "@/app/products/categories";
import sitemap, { PRODUCT_SEARCH_DATA_CHANGED, productLastModified } from "@/app/sitemap";

/*
 * What Google reads on each product page (Search Console's merchant listings report, 11 December
 * 2026): every shipping option names one country, its price as checkout charges it and a delivery
 * time from the shop's own figures; express shows only where checkout offers it; off-sale products
 * move for good to their category and stay out of the sitemap; and each page names its own plain
 * address as canonical.
 */

type Range = { minValue: number; maxValue: number; unitCode: string };
type Detail = {
  shippingRate: { value: string; currency: string };
  shippingDestination: { addressCountry: string }[];
  deliveryTime: { businessDays: { dayOfWeek: string[] }; handlingTime: Range; transitTime: Range };
};

const detailsOf = (handle: string): Detail[] =>
  [buildProductJsonLd(getProductByHandle(handle)!).offers.shippingDetails].flat() as Detail[];

const OFF_SALE = [
  "a-ok-multithreaded-hoodie",
  "a-ok-caps-lock-tee",
  "a-ok-infinite-monkeys-tee",
  "a-ok-paperclip-maximizer-hoodie",
  "a-ok-data-augmentation-tee",
];

test("every product's shipping options each name one country, a price and a delivery time", () => {
  for (const product of getAllProducts()) {
    const details = detailsOf(product.handle);
    const priceCents = Math.round(Number(product.priceRange.minVariantPrice.amount) * 100);
    const standard = (priceCents >= FREE_SHIPPING_THRESHOLD_CENTS ? 0 : FLAT_SHIPPING_CENTS) / 100;
    const express = expressFor([product.handle]);
    assert.equal(details[0].shippingDestination[0].addressCountry, "US", `${product.handle}: US first`);
    for (const detail of details) {
      const at = `${product.handle} to ${detail.shippingDestination[0]?.addressCountry}`;
      assert.equal(detail.shippingDestination.length, 1, `${at}: one country per option`);
      const { handlingTime, transitTime, businessDays } = detail.deliveryTime;
      assert.equal(handlingTime.unitCode, "DAY");
      assert.equal(transitTime.unitCode, "DAY");
      assert.equal(businessDays.dayOfWeek.length, 5, `${at}: business days are Monday to Friday`);
      assert.ok(handlingTime.minValue <= handlingTime.maxValue && transitTime.minValue <= transitTime.maxValue, at);
    }
    const isExpress = (detail: Detail) => detail.shippingRate.value === (EXPRESS_SHIPPING_CENTS / 100).toFixed(2);
    const expressOptions = details.filter(
      (detail, i) => i > 0 && detail.shippingDestination[0].addressCountry === "US" && isExpress(detail)
    );
    assert.equal(expressOptions.length, express ? 1 : 0, `${product.handle}: express only where checkout offers it`);
    for (const detail of details.filter((d) => !expressOptions.includes(d))) {
      const country = detail.shippingDestination[0].addressCountry as "US" | "CA";
      const { handlingTime, transitTime } = detail.deliveryTime;
      assert.equal(detail.shippingRate.value, standard.toFixed(2), `${product.handle} to ${country}: standard rate`);
      assert.equal(transitTime.minValue, FASTEST_BUSINESS_DAYS[country]);
      assert.equal(
        handlingTime.maxValue + transitTime.maxValue,
        longestBusinessDays(country),
        `${product.handle} to ${country}: longest time is the pages' "allow up to"`
      );
    }
    for (const detail of expressOptions) {
      const { handlingTime, transitTime } = detail.deliveryTime;
      assert.equal(transitTime.minValue, EXPRESS_BUSINESS_DAYS.fastest);
      assert.equal(handlingTime.maxValue + transitTime.maxValue, expressLongestBusinessDays());
    }
  }
});

test("a tee under the free-shipping line: US and Canada standard, then US express", () => {
  const details = detailsOf("a-ok-sovereign-tee");
  assert.deepEqual(
    details.map((d) => [d.shippingDestination[0].addressCountry, d.shippingRate.value]),
    [
      ["US", "9.99"],
      ["CA", "9.99"],
      ["US", "12.99"],
    ]
  );
  // Placed within 1-2 business days, then 7-10 in the US: up to 12 in all, as the page says.
  assert.deepEqual(
    [details[0].deliveryTime.handlingTime.minValue, details[0].deliveryTime.handlingTime.maxValue],
    [1, 2]
  );
  assert.deepEqual([details[0].deliveryTime.transitTime.minValue, details[0].deliveryTime.transitTime.maxValue], [7, 10]);
  assert.deepEqual([details[2].deliveryTime.transitTime.minValue, details[2].deliveryTime.transitTime.maxValue], [3, 8]);
});

test("the cap gets no express option, as checkout offers none", () => {
  const details = detailsOf("a-ok-cap");
  assert.equal(details.filter((d) => d.shippingRate.value === "12.99").length, 0);
});

test("the five off-sale pages Google knows move for good to their category, and stay out of the sitemap", () => {
  const paths = OFF_SALE.map((handle) => {
    assert.equal(getProductByHandle(handle), null, `${handle} is still on sale`);
    const product = getProductByHandle(handle, { includeArchived: true })!;
    return offSaleProductPath(product.productType, product.tags);
  });
  assert.deepEqual(paths, [
    "/products?category=hoodies",
    "/products?category=t-shirts",
    "/products?category=t-shirts",
    "/products?category=hoodies",
    "/products?category=t-shirts",
  ]);
  const listed = new Set(sitemap().map((entry) => entry.url));
  for (const handle of OFF_SALE) assert.ok(!listed.has(productUrl(handle)), `${handle} is in the sitemap`);
  assert.equal(offSaleProductPath("Sticker", []), "/products");
});

test("every product page names its own plain address as canonical", () => {
  for (const product of getAllProducts()) {
    const canonical = (productShareMetadata(product).alternates as { canonical: string }).canonical;
    assert.equal(canonical, productUrl(product.handle));
    assert.ok(!canonical.includes("?"), `${product.handle}: canonical carries a query`);
  }
});

/*
 * Search Console's merchant listings report (data to 14 December 2026) warned that offers lacked a
 * return policy, shipping details and delivery times. Every product page's offer carries all three;
 * these pin them, and the sitemap date that tells Google to read the pages again.
 */

type Policy = { "@type": string; applicableCountry: string[]; returnPolicyCategory: string; url: string };
const NO_RETURNS = "https://schema.org/MerchantReturnNotPermitted";

test("the Terms and the returns page say what the search data says: no returns or exchanges", () => {
  assert.match(readFileSync("app/terms/page.tsx", "utf8"), /No returns or exchanges: each item is printed to order/);
  assert.match(readFileSync("app/returns/page.tsx", "utf8"), /We don&apos;t accept returns or exchanges\./);
});

test("every product page's offer carries the no-returns policy, for exactly the places it ships to", () => {
  for (const product of getAllProducts()) {
    const { offers } = buildProductJsonLd(product);
    const policy = offers.hasMerchantReturnPolicy as Policy;
    assert.equal(policy["@type"], "MerchantReturnPolicy", product.handle);
    assert.equal(policy.returnPolicyCategory, NO_RETURNS, product.handle);
    assert.equal(policy.url, `${SITE_URL}/returns`, product.handle);
    if (shipsNothing(product)) continue;
    const shipsTo = new Set((offers.shippingDetails as Detail[]).map((d) => d.shippingDestination[0].addressCountry));
    assert.deepEqual([...policy.applicableCountry].sort(), Array.from(shipsTo).sort(), `${product.handle}: policy countries`);
  }
});

test("every product that ships gives a shipping option and delivery time for each place it ships to", () => {
  for (const product of getAllProducts().filter((p) => !shipsNothing(p))) {
    const details = detailsOf(product.handle);
    assert.ok(details.length > 0, `${product.handle}: shipping details`);
    for (const detail of details) {
      const { handlingTime, transitTime } = detail.deliveryTime;
      assert.ok(handlingTime.maxValue >= 1 && transitTime.maxValue >= 1, `${product.handle}: a delivery time`);
    }
  }
});

test("the home page names the same no-returns policy for the whole shop, US and Canada", () => {
  const store = siteJsonLd()["@graph"].find((node) => node["@type"] === "OnlineStore") as { hasMerchantReturnPolicy?: Policy };
  assert.deepEqual(store.hasMerchantReturnPolicy, {
    "@type": "MerchantReturnPolicy",
    applicableCountry: ["US", "CA"],
    returnPolicyCategory: NO_RETURNS,
    url: `${SITE_URL}/returns`,
  });
});

test("the sitemap dates no product page before its search data last changed", () => {
  const dates = Object.fromEntries(sitemap().map((entry) => [entry.url, String(entry.lastModified)]));
  for (const product of getAllProducts()) {
    const date = dates[productUrl(product.handle)];
    assert.ok(date, `${product.handle} is in the sitemap`);
    assert.ok(date.slice(0, 10) >= PRODUCT_SEARCH_DATA_CHANGED, `${product.handle}: ${date}`);
  }
  // A product changed after that day keeps its own date; an older or unreadable one takes the day.
  assert.equal(productLastModified({ updatedAt: "2027-01-05T18:30:00.000Z" }), "2027-01-05T18:30:00.000Z");
  assert.equal(productLastModified({ updatedAt: "2026-10-21T00:00:00Z" }), PRODUCT_SEARCH_DATA_CHANGED);
  assert.equal(productLastModified({ updatedAt: "", createdAt: "soon" }), PRODUCT_SEARCH_DATA_CHANGED);
});
