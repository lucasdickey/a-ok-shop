import { SITE_URL } from "@/app/lib/site";

/*
 * A page's list of products for search engines (schema.org ItemList), in the page's own order,
 * each by its product page's address. Each product page carries its own Product data, so the list
 * names only the address and title. Used by the gift guide and the LLM shirts page.
 */
export function itemListJsonLd(name: string, path: string, products: ReadonlyArray<{ handle: string; title: string }>) {
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name,
    url: `${SITE_URL}${path}`,
    numberOfItems: products.length,
    itemListElement: products.map((product, index) => ({
      "@type": "ListItem",
      position: index + 1,
      url: `${SITE_URL}/products/${product.handle}`,
      name: product.title,
    })),
  };
}

/** The list as the text of a <script type="application/ld+json">, with "<" escaped so catalog text can never close the tag. */
export function jsonLdText(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
