import { test } from "node:test";
import assert from "node:assert/strict";
import { buildProductJsonLd, productJsonLdOffers } from "@/app/lib/agent-docs";
import { getAllProducts } from "@/app/lib/catalog";
import { shipsNothing } from "@/app/lib/shipping";
import { productSearchData } from "@/scripts/check-share-cards";

// scripts/check-share-cards.ts reads each product page's search data from a running site. These
// tests feed it the same data the page builds, so a change in its shape can't crash the checker.

const page = (...data: unknown[]) =>
  data.map((d) => `<script type="application/ld+json">${JSON.stringify(d).replace(/</g, "\\u003c")}</script>`).join("");

const faq = { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: [] };

test("every product's own search data reads with its price and each shipping entry", () => {
  for (const product of getAllProducts()) {
    const data = buildProductJsonLd(product);
    // A ProductGroup's first variant is read, as the checker does.
    const offer = productJsonLdOffers(data)[0];
    const download = shipsNothing(product);
    const { price, problems } = productSearchData(page(data, faq), { download });
    assert.deepEqual(problems, [], product.handle);
    if (download) {
      assert.equal(price, `${offer.price} USD, a download`, product.handle);
      continue;
    }
    assert.ok(price?.startsWith(`${offer.price} USD, ships US for `), `${product.handle}: ${price}`);
    assert.equal(price?.split(" for ").length, offer.shippingDetails.length + 1, `${product.handle}: ${price}`);
  }
});

test("the Product block is found wherever it sits among the page's search data", () => {
  const data = buildProductJsonLd(getAllProducts().find((product) => !shipsNothing(product))!);
  assert.deepEqual(productSearchData(page(faq, data)).problems, []);
});

test("a download reads with its price and no shipping, and shipping named on one is reported", () => {
  const offers = { price: "10.00", priceCurrency: "USD", shippingDetails: [] };
  assert.deepEqual(productSearchData(page({ "@type": "Product", offers }), { download: true }), { price: "10.00 USD, a download", problems: [] });
  assert.deepEqual(productSearchData(page({ "@type": "Product", offers })).problems, ["no product search data with price and shipping"]);
  const shipped = { ...offers, shippingDetails: [{ shippingRate: { value: "0.00" }, shippingDestination: { addressCountry: "US" } }] };
  assert.deepEqual(productSearchData(page({ "@type": "Product", offers: shipped }), { download: true }).problems, ["a download's search data names shipping"]);
});

test("one shipping entry, not in a list, still reads", () => {
  const offers = { price: "30.00", priceCurrency: "USD", shippingDetails: { shippingRate: { value: "0.00" }, shippingDestination: { addressCountry: "US" } } };
  assert.deepEqual(productSearchData(page({ "@type": "Product", offers })), { price: "30.00 USD, ships US for 0.00", problems: [] });
});

test("missing search data, shipping, a country or a rate is reported, not thrown", () => {
  const product = (shippingDetails: unknown) => page({ "@type": "Product", offers: { price: "30.00", priceCurrency: "USD", shippingDetails } });
  assert.deepEqual(productSearchData(page(faq)).problems, ["no product search data with price and shipping"]);
  assert.deepEqual(productSearchData(product([])).problems, ["no product search data with price and shipping"]);
  assert.deepEqual(productSearchData(product([{ shippingRate: { value: "9.99" } }, { shippingDestination: [{ addressCountry: "CA" }] }])).problems, [
    "shipping entry 1 names no country",
    "shipping entry 2 has no rate",
  ]);
});
