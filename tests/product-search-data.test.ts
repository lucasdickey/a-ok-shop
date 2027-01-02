import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildProductJsonLd, productJsonLdOffers, productUrl, type ProductOfferJsonLd } from "@/app/lib/agent-docs";
import { googleFeedItems, isDrawnMockup } from "@/app/lib/google-feed";
import { getAllProducts, getProductByHandle } from "@/app/lib/catalog";
import {
  deliveryTimeJsonLd,
  expressFor,
  expressLongestBusinessDays,
  longestBusinessDays,
  EXPRESS_BUSINESS_DAYS,
  FASTEST_BUSINESS_DAYS,
} from "@/app/lib/delivery-time";
import { EUROPE_COUNTRIES, europeShippingCents } from "@/app/lib/europe";
import { standardShippingCents } from "@/app/lib/free-shipping";
import {
  EXPRESS_SHIPPING_CENTS,
  FLAT_SHIPPING_CENTS,
  FREE_SHIPPING_THRESHOLD_CENTS,
  SHIPPING_COUNTRIES,
  shipsNothing,
} from "@/app/lib/shipping";
import { siteJsonLd, storeShippingJsonLd } from "@/app/lib/site-jsonld";
import { SITE_URL } from "@/app/lib/site";
import { productShareMetadata } from "@/app/lib/share";
import { quoteStoreCheckout } from "@/app/lib/store-checkout";
import { offSaleProductPath } from "@/app/products/categories";
import sitemap, { PRODUCT_SEARCH_DATA_CHANGED, productLastModified } from "@/app/sitemap";
import { soldInstead } from "./support/sold-instead";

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

/** Every offer on a product's page: its one, or one per colour and size (a ProductGroup's variants). */
const offersOf = (handle: string): ProductOfferJsonLd[] => productJsonLdOffers(buildProductJsonLd(getProductByHandle(soldInstead(handle))!));
/** The shipping options of the first size M offer, or of a product's only one. XS goes to fewer places. */
const detailsOf = (handle: string): Detail[] =>
  (offersOf(handle).find(({ url }) => url.endsWith("size=M")) ?? offersOf(handle)[0]).shippingDetails as Detail[];

const OFF_SALE = [
  "a-ok-multithreaded-hoodie",
  "a-ok-caps-lock-tee",
  "a-ok-infinite-monkeys-tee",
  "a-ok-paperclip-maximizer-hoodie",
  "a-ok-data-augmentation-tee",
];

test("every product's shipping options each name one country, a price and a delivery time", () => {
  for (const product of getAllProducts()) for (const offer of offersOf(product.handle)) {
    const details = offer.shippingDetails as Detail[];
    const priceCents = Math.round(Number(offer.price) * 100);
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
  for (const product of getAllProducts()) for (const offers of offersOf(product.handle)) {
    const policy = offers.hasMerchantReturnPolicy as Policy;
    assert.equal(policy["@type"], "MerchantReturnPolicy", product.handle);
    assert.equal(policy.returnPolicyCategory, NO_RETURNS, product.handle);
    assert.equal(policy.url, `${SITE_URL}/returns`, product.handle);
    if (shipsNothing(product)) continue;
    const shipsTo = new Set((offers.shippingDetails as Detail[]).map((d) => d.shippingDestination[0].addressCountry));
    assert.deepEqual([...policy.applicableCountry].sort(), Array.from(shipsTo).sort(), `${product.handle}: policy countries`);
  }
});

/*
 * Until 27 December 2026 the page gave each size the places its colour ships to, so 66 XS variants named
 * Canada where checkout takes US addresses only (US_ONLY_SIZES in app/lib/us-only.ts).
 */
test("each colour and size names Canada exactly when checkout ships it there", () => {
  const namesCanada = new Map<string, boolean>();
  for (const product of getAllProducts()) {
    const data = buildProductJsonLd(product);
    if (data["@type"] !== "ProductGroup") continue;
    const items = new Map(googleFeedItems([product]).map((item) => [item.id, item.checkout]));
    for (const { sku, color, size, offers } of data.hasVariant) {
      const at = `${product.handle} in ${color}, ${size}`;
      const quote = quoteStoreCheckout([{ ...items.get(sku)!, quantity: 1 }], { country: "CA" });
      assert.ok(!("error" in quote), at);
      const shipsTo = new Set((offers.shippingDetails as Detail[]).map((d) => d.shippingDestination[0].addressCountry));
      assert.deepEqual(Array.from(shipsTo), quote.shipping_countries, at);
      namesCanada.set(at, shipsTo.has("CA"));
    }
  }
  // Said by name too, so a change to the rule itself shows here.
  const tee = "a-ok-local-minimum-tee";
  assert.deepEqual(
    ["Navy, XS", "Navy, S", "Black, XS", "Black, S"].map((variant) => namesCanada.get(`${tee} in ${variant}`)),
    [false, true, true, true]
  );
});

test("every product that ships gives a shipping option and delivery time for each place it ships to", () => {
  for (const product of getAllProducts().filter((p) => !shipsNothing(p))) for (const offer of offersOf(product.handle)) {
    const details = offer.shippingDetails as Detail[];
    assert.ok(details.length > 0, `${product.handle}: shipping details`);
    for (const detail of details) {
      const { handlingTime, transitTime } = detail.deliveryTime;
      assert.ok(handlingTime.maxValue >= 1 && transitTime.maxValue >= 1, `${product.handle}: a delivery time`);
    }
  }
});

/*
 * The home page's store data also carries the whole shop's policies, where Google's return-policy and
 * shipping-policy guides put them (the Organization, on one page). Google ranks them below each offer's
 * own data and below Merchant Center's settings; these pin that they say what checkout and /returns do.
 */

type Period = { "@type": string; duration: Range; businessDays: string[] };
type Band = {
  "@type": string;
  shippingDestination: { addressCountry: string }[];
  orderValue?: { minValue: number; maxValue?: number; currency: string };
  shippingRate: { value: number; currency: string };
  transitTime: Period;
};
type Service = { "@type": string; "@id": string; fulfillmentType: string; handlingTime: Period; shippingConditions: Band[] };
type Store = { hasMerchantReturnPolicy: Policy & { merchantReturnLink: string }; hasShippingService: Service };
const storeData = () => siteJsonLd()["@graph"].find((node) => node["@type"] === "OnlineStore") as unknown as Store;
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];

test("the home page names the same no-returns policy for the whole shop, US and Canada, with its page as Google's link", () => {
  assert.deepEqual(storeData().hasMerchantReturnPolicy, {
    "@type": "MerchantReturnPolicy",
    applicableCountry: ["US", "CA"],
    returnPolicyCategory: NO_RETURNS,
    url: `${SITE_URL}/returns`,
    merchantReturnLink: `${SITE_URL}/returns`,
  });
});

/** A band's order values in cents, and the rate it names. */
const centsOf = (band: Band) => ({
  lowest: Math.round(band.orderValue!.minValue * 100),
  highest: band.orderValue!.maxValue === undefined ? null : Math.round(band.orderValue!.maxValue * 100),
  rate: Math.round(band.shippingRate.value * 100),
});

test("the home page's standard shipping charges, by order subtotal, what checkout charges, to the US and Canada", () => {
  const service = storeData().hasShippingService;
  assert.equal(service["@type"], "ShippingService");
  assert.equal(service["@id"], `${SITE_URL}/#standard-shipping`);
  assert.equal(service.fulfillmentType, "https://schema.org/FulfillmentTypeDelivery");
  // With every European setting off (the default), the bands cover the US and Canada alone, as the return policy does.
  const countries = new Set(service.shippingConditions.map((band) => band.shippingDestination[0].addressCountry));
  assert.deepEqual(Array.from(countries), [...SHIPPING_COUNTRIES]);
  assert.deepEqual(Array.from(countries), storeData().hasMerchantReturnPolicy.applicableCountry);
  for (const country of SHIPPING_COUNTRIES) {
    const bands = service.shippingConditions.filter((band) => band.shippingDestination[0].addressCountry === country);
    // The flat rate below the free-shipping line, $0.00 from it: no gap and no overlap between the two.
    assert.deepEqual(bands.map(centsOf), [
      { lowest: 0, highest: FREE_SHIPPING_THRESHOLD_CENTS - 1, rate: FLAT_SHIPPING_CENTS },
      { lowest: FREE_SHIPPING_THRESHOLD_CENTS, highest: null, rate: 0 },
    ]);
    for (const band of bands) {
      const { lowest, highest, rate } = centsOf(band);
      // Checkout's own rule charges each band's rate at both its ends.
      assert.equal(standardShippingCents(lowest), rate, `${country} from ${lowest}`);
      if (highest !== null) assert.equal(standardShippingCents(highest), rate, `${country} to ${highest}`);
      assert.equal(band.orderValue!.currency, "USD");
      assert.equal(band.shippingRate.currency, "USD");
    }
  }
});

test("the home page's standard shipping gives the same handling and transit days as each product's offer", () => {
  const service = storeData().hasShippingService;
  const sameDays = (period: Period, range: Range, what: string) => {
    assert.equal(period["@type"], "ServicePeriod", what);
    assert.deepEqual(
      [period.duration.minValue, period.duration.maxValue, period.duration.unitCode],
      [range.minValue, range.maxValue, "DAY"],
      what
    );
    assert.deepEqual(period.businessDays, WEEKDAYS, what);
  };
  sameDays(service.handlingTime, deliveryTimeJsonLd("US").handlingTime, "handling");
  for (const band of service.shippingConditions) {
    const country = band.shippingDestination[0].addressCountry as (typeof SHIPPING_COUNTRIES)[number];
    sameDays(band.transitTime, deliveryTimeJsonLd(country).transitTime, `${country} transit`);
  }
  // A product's offer names the same five days, in its own form.
  assert.deepEqual(
    detailsOf(getAllProducts().find((product) => !shipsNothing(product))!.handle)[0].deliveryTime.businessDays.dayOfWeek,
    WEEKDAYS.map((day) => `https://schema.org/${day}`)
  );
});

test("an open European country joins the home page's standard shipping at its own rate and time", () => {
  const service = storeShippingJsonLd(EUROPE_COUNTRIES);
  for (const country of EUROPE_COUNTRIES) {
    const bands = service.shippingConditions.filter((band) => band.shippingDestination[0].addressCountry === country);
    assert.ok(bands.length === 1 || bands.length === 2, country);
    for (const band of bands) {
      // A country with no free line has one band, with no order values: its rate applies to every order.
      const lowest = band.orderValue ? Math.round(band.orderValue.minValue * 100) : 0;
      assert.equal(Math.round(band.shippingRate.value * 100), europeShippingCents(country, lowest), country);
      if (band.orderValue?.maxValue !== undefined) {
        assert.equal(Math.round(band.shippingRate.value * 100), europeShippingCents(country, Math.round(band.orderValue.maxValue * 100)), country);
      }
      const { minValue, maxValue } = deliveryTimeJsonLd(country).transitTime;
      assert.deepEqual([band.transitTime.duration.minValue, band.transitTime.duration.maxValue], [minValue, maxValue], country);
    }
  }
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

/*
 * Merchant Center found products on the shop's pages that it couldn't pair with the feed's items
 * (43 on 16 December 2026). It pairs a page's variant with a feed item by sku, groups them by
 * inProductGroupWithID, and takes the link from the offer's url. Each page with feed items gives exactly
 * those items as its variants, with the feed's ids and links; a page without feed items stays one Product
 * that names no id.
 */

test("every product page's variants are its Google feed items: the same ids, group, links, colours, sizes and prices", () => {
  for (const product of getAllProducts()) {
    const data = buildProductJsonLd(product);
    const items = googleFeedItems([product]);
    if (items.length === 0) {
      assert.equal(data["@type"], "Product", `${product.handle}: no feed items, so one Product`);
      assert.ok(!("sku" in data) && !("productGroupID" in data), `${product.handle}: names no feed id`);
      continue;
    }
    assert.equal(data["@type"], "ProductGroup", product.handle);
    if (data["@type"] !== "ProductGroup") continue;
    assert.equal(data.url, productUrl(product.handle), `${product.handle}: the group's address is the plain page`);
    assert.equal(data.productGroupID, items[0].itemGroupId);
    assert.deepEqual(
      data.hasVariant.map((v) => [v.sku, v.inProductGroupWithID, v.offers.url, v.color, v.size, `${v.offers.price} ${v.offers.priceCurrency}`, v.image[0]]),
      items.map((item) => [item.id, item.itemGroupId, item.link, item.color, item.size, item.price, item.imageLink]),
      product.handle
    );
    for (const variant of data.hasVariant) {
      assert.equal(variant.offers.availability, "https://schema.org/InStock");
      assert.match(variant.offers.url, /\?color=[^&]+&size=[^&]+$/, `${variant.sku}: its link picks its colour and size`);
    }
    const colors = new Set(items.map((item) => item.color));
    const sizes = new Set(items.map((item) => item.size));
    assert.equal(data.variesBy.includes("https://schema.org/color"), colors.size > 1, `${product.handle}: varies by colour`);
    assert.equal(data.variesBy.includes("https://schema.org/size"), sizes.size > 1, `${product.handle}: varies by size`);
  }
});

test("across every page, the variants name each feed item once and nothing else", () => {
  const skus = getAllProducts().flatMap((product) => {
    const data = buildProductJsonLd(product);
    return data["@type"] === "ProductGroup" ? data.hasVariant.map((variant) => variant.sku) : [];
  });
  assert.equal(new Set(skus).size, skus.length, "a sku on two variants");
  assert.deepEqual([...skus].sort(), googleFeedItems().map((item) => item.id).sort());
});

test("the four pages shown only in drawn mockups name no feed id; the Refusal tee lists only its photographed colours", () => {
  for (const handle of ["a-ok-cap", "a-ok-bubble-hoodie", "a-ok-backprop-tee", "a-ok-distilled-tee"]) {
    const product = getProductByHandle(handle);
    if (!product) continue; // Taken off sale since.
    if (googleFeedItems([product]).length > 0) continue; // A real photo came, so it is a ProductGroup now.
    assert.equal(buildProductJsonLd(product)["@type"], "Product", handle);
  }
  const refusal = getProductByHandle("a-ok-refusal-tee");
  if (refusal) {
    const data = buildProductJsonLd(refusal);
    const listed = new Set(data["@type"] === "ProductGroup" ? data.hasVariant.map((variant) => variant.color) : []);
    const mockupOnly = (color: string) =>
      refusal.images.edges.filter(({ node }) => node.color === color).every(({ node }) => isDrawnMockup(node));
    for (const color of Array.from(listed)) assert.ok(color && !mockupOnly(color), `${color} is shown only in a drawn mockup`);
  }
});
