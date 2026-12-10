import type { SimpleProduct } from "@/app/lib/catalog";

/*
 * A product as a card in a list sends it to the browser: what the card shows (title, price, photos,
 * category) and what its Add needs (each variant's id, colour, size and whether it is on sale, and the
 * sizes of its blank). Nothing else: no description, SEO text, Stripe price ids, SKUs or per-variant
 * prices, which the full record repeats for every one of a product's ~40 variants. A list page passing
 * whole records sent about 10 KB per card in its page data; this sends about half of that.
 *
 * Every SimpleProduct is a CardProduct, so the card and the gift guide's Add (app/lib/cart-line.ts)
 * take either. Server pages call toCardProduct where they hand a product to a card.
 */

type Variant = SimpleProduct["variants"]["edges"][number]["node"];
type Photo = SimpleProduct["images"]["edges"][number]["node"];

export type CardProduct = Pick<
  SimpleProduct,
  "id" | "handle" | "title" | "priceRange" | "productType" | "tags" | "options" | "supportedSizes"
> & {
  images: { edges: Array<{ node: Pick<Photo, "id" | "url" | "altText" | "width" | "height" | "color" | "presentation"> }> };
  variants: { edges: Array<{ node: Pick<Variant, "id" | "availableForSale" | "selectedOptions"> }> };
};

export function toCardProduct(product: SimpleProduct): CardProduct {
  const card: CardProduct = {
    id: product.id,
    handle: product.handle,
    title: product.title,
    priceRange: {
      minVariantPrice: {
        amount: product.priceRange.minVariantPrice.amount,
        currencyCode: product.priceRange.minVariantPrice.currencyCode,
      },
    },
    productType: product.productType,
    tags: product.tags,
    images: {
      edges: product.images.edges.map(({ node }) => ({
        node: {
          id: node.id,
          url: node.url,
          altText: node.altText,
          ...(node.width !== undefined && { width: node.width }),
          ...(node.height !== undefined && { height: node.height }),
          ...(node.color !== undefined && { color: node.color }),
          ...(node.presentation !== undefined && { presentation: node.presentation }),
        },
      })),
    },
    variants: {
      edges: product.variants.edges.map(({ node }) => ({
        node: {
          id: node.id,
          availableForSale: node.availableForSale,
          ...(node.selectedOptions !== undefined && { selectedOptions: node.selectedOptions }),
        },
      })),
    },
  };
  if (product.options !== undefined) card.options = product.options;
  if (product.supportedSizes !== undefined) card.supportedSizes = product.supportedSizes;
  return card;
}
