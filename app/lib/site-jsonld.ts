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
 */

export const SITE_DISPLAY_NAME = "A-OK";
export const SITE_ALTERNATE_NAMES = ["Apes On Keys", "a-ok.ai"] as const;
export const SITE_LEGAL_NAME = "One-Off Dev, Inc";
export const SITE_LOGO_PATH = "/images/a-ok-suprised.jpg";
export const SITE_PROFILES = [
  "https://x.com/apesonkeys",
  "https://www.youtube.com/@apesonkeys",
  "https://apesonkeys.com",
] as const;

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
      },
    ],
  };
}
