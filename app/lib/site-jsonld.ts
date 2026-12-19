import { storeHandlingTimeJsonLd, storeTransitTimeJsonLd } from "@/app/lib/delivery-time";
import { EUROPE, openEuropeCountries, type EuropeCountry } from "@/app/lib/europe";
import { FLAT_SHIPPING_CENTS, FREE_SHIPPING_THRESHOLD_CENTS, SHIPPING_COUNTRIES, type ShippingCountry } from "@/app/lib/shipping";
import { absoluteUrl, SITE_URL } from "@/app/lib/site";

/*
 * What the home page tells search engines about the shop itself: its site name (schema.org WebSite)
 * and who runs it (OnlineStore, Google's most specific Organization type for a shop that sells only
 * on the web). Google picks the name it shows above a result partly from this, and ties brand
 * searches ("a ok", "aok shop", "apes on keys") to the site.
 *
 * Google's site-name guide: the data sits on the home page only, `url` is the canonical home page,
 * `name` is the name the site goes by, and `alternateName` lists the others in order of preference,
 * with the lowercase domain last as a fallback. The store uses the same names.
 *
 * Names are only those the shop already uses: "A-OK" (page titles, the press page), "Apes On Keys"
 * (the maker, as the press page and the home page title say it) and the domain. `sameAs` lists only
 * the shop's own profiles that the footer already links: X, YouTube and the Apes On Keys site (the
 * footer's About). The logo is the round A-OK badge that the brand guide names as the logo.
 * `legalName` is the company that runs the shop, as the owner gave it: A-OK is its trading name.
 * `hasMerchantReturnPolicy` is the shop's returns rule, the same one every product's offer carries
 * (noReturnsPolicyJsonLd below): Google reads a store's policy for any offer that lacks its own. Here it
 * also gives `merchantReturnLink`, the field Google's return-policy guide names for the policy's page.
 * `hasShippingService` is the shop's standard shipping for the whole store (storeShippingJsonLd below).
 * `email` and `contactPoint` are how shoppers reach the shop: the address the footer, the Terms and the
 * shipping page already give, and the contact page that lists every address. Google's Organization guide
 * recommends them, and Merchant Center's trust rules ask that a shop's contact details be easy to find and
 * the same everywhere. The shop publishes no phone number or street address, so the data gives neither.
 *
 * Google's guides put a store's return and shipping policies on its Organization, on one page, and rank
 * them below a product's own offer and below the settings in Merchant Center or Search Console. So this
 * data fills no Merchant Center setting: it is what Google reads where nothing stronger says otherwise.
 */

export const SITE_DISPLAY_NAME = "A-OK";
export const SITE_ALTERNATE_NAMES = ["Apes On Keys", "a-ok.ai"] as const;
export const SITE_LEGAL_NAME = "One-Off Dev, Inc";
export const SITE_LOGO_PATH = "/images/a-ok-suprised.jpg";
/** The shop's general address for shoppers: the footer's, the Terms' and the shipping page's. */
export const SITE_CONTACT_EMAIL = "info@a-ok.ai";
/** The page that lists every way to reach the shop and who runs it. */
export const CONTACT_PATH = "/contact";
export const SITE_PROFILES = [
  "https://x.com/apesonkeys",
  "https://www.youtube.com/@apesonkeys",
  "https://apesonkeys.com",
] as const;

/**
 * The shop's returns rule for search engines, as the Terms (section 6) and /returns state it: each item
 * is printed to order, so no returns or exchanges. A damaged, misprinted or wrong item is refunded on a
 * photo, which schema.org has no field for; /returns says it. `countries` are the places the policy
 * covers: where the offer, or the shop, ships.
 */
export function noReturnsPolicyJsonLd(countries: readonly string[]) {
  return {
    "@type": "MerchantReturnPolicy",
    applicableCountry: [...countries],
    returnPolicyCategory: "https://schema.org/MerchantReturnNotPermitted",
    url: `${SITE_URL}/returns`,
  } as const;
}

/** What one standard shipping band costs, in US dollars: Google takes a plain number. */
function dollars(cents: number) {
  return { "@type": "MonetaryAmount", value: cents / 100, currency: "USD" } as const;
}

/**
 * Standard shipping to one country, as Google's shipping-policy guide writes a "free from" rule: one band
 * of order values below the line at the flat rate, and one from the line up at $0.00. The order value is
 * the cart's subtotal, the figure checkout compares with the line (standardShippingCents). A country with
 * no free line has one band. The transit time is the same Printful figure each product's offer gives.
 */
function shippingBands(country: ShippingCountry | EuropeCountry, flatCents: number, freeFromCents: number | null) {
  const band = (orderValue: { minValue: number; maxValue?: number } | null, cents: number) => ({
    "@type": "ShippingConditions",
    shippingDestination: [{ "@type": "DefinedRegion", addressCountry: country }],
    ...(orderValue ? { orderValue: { "@type": "MonetaryAmount", ...orderValue, currency: "USD" } } : {}),
    shippingRate: dollars(cents),
    transitTime: storeTransitTimeJsonLd(country),
  });
  if (freeFromCents === null) return [band(null, flatCents)];
  return [band({ minValue: 0, maxValue: (freeFromCents - 1) / 100 }, flatCents), band({ minValue: freeFromCents / 100 }, 0)];
}

/**
 * The shop's standard shipping for the whole store (schema.org ShippingService), from the same figures
 * checkout charges: FLAT_SHIPPING_CENTS under FREE_SHIPPING_THRESHOLD_CENTS, free from it, to the US and
 * Canada, and each open European country at its own rate (europe.ts). Express is left out: it is a paid
 * choice in the cart, priced by the pieces in the order, and Google shows the lowest cost that applies,
 * which is always standard. Each product's offer still lists express where checkout offers it.
 */
export function storeShippingJsonLd(europe: readonly EuropeCountry[] = openEuropeCountries()) {
  return {
    "@type": "ShippingService",
    "@id": `${SITE_URL}/#standard-shipping`,
    name: "Standard shipping",
    fulfillmentType: "https://schema.org/FulfillmentTypeDelivery",
    handlingTime: storeHandlingTimeJsonLd(),
    shippingConditions: [
      ...SHIPPING_COUNTRIES.flatMap((country) => shippingBands(country, FLAT_SHIPPING_CENTS, FREE_SHIPPING_THRESHOLD_CENTS)),
      ...europe.flatMap((country) => shippingBands(country, EUROPE[country].flatShippingCents, EUROPE[country].freeFromCents)),
    ],
  };
}

/** The home page's WebSite and OnlineStore data, as one schema.org graph. */
export function siteJsonLd() {
  const home = `${SITE_URL}/`;
  const storeId = `${home}#organization`;
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        "@id": `${home}#website`,
        name: SITE_DISPLAY_NAME,
        alternateName: [...SITE_ALTERNATE_NAMES],
        url: home,
        publisher: { "@id": storeId },
      },
      {
        "@type": "OnlineStore",
        "@id": storeId,
        name: SITE_DISPLAY_NAME,
        legalName: SITE_LEGAL_NAME,
        alternateName: [...SITE_ALTERNATE_NAMES],
        url: home,
        logo: absoluteUrl(SITE_LOGO_PATH),
        sameAs: [...SITE_PROFILES],
        email: SITE_CONTACT_EMAIL,
        contactPoint: {
          "@type": "ContactPoint",
          contactType: "customer support",
          email: SITE_CONTACT_EMAIL,
          url: `${SITE_URL}${CONTACT_PATH}`,
        },
        // Every place the shop ships: the US and Canada, and a European country once its setting is on.
        hasMerchantReturnPolicy: {
          ...noReturnsPolicyJsonLd([...SHIPPING_COUNTRIES, ...openEuropeCountries()]),
          merchantReturnLink: `${SITE_URL}/returns`,
        },
        hasShippingService: storeShippingJsonLd(),
      },
    ],
  };
}
