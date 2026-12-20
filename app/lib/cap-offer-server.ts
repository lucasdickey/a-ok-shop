import { getProductByHandle } from "@/app/lib/catalog";
import { CAP_OFFER_HANDLE, type CapOfferProduct } from "@/app/lib/cap-offer";

/**
 * The cap as the cart's offer shows it (app/lib/cap-offer.ts), from the catalog: its price and, for
 * each colour on sale, the variant and that colour's picture, with its alt text. Null when the cap isn't on sale.
 */
export function getCapOffer(): CapOfferProduct | null {
  const product = getProductByHandle(CAP_OFFER_HANDLE);
  if (!product || !product.availableForSale) return null;
  const priceCents = Math.round(parseFloat(product.priceRange.minVariantPrice.amount) * 100);
  if (!Number.isFinite(priceCents) || priceCents <= 0) return null;

  const variants: CapOfferProduct["variants"] = [];
  for (const { node } of product.variants.edges) {
    const color = node.selectedOptions?.find((option) => option.name.toLowerCase() === "color")?.value;
    if (!node.availableForSale || !color) continue;
    // Every colour costs the same; a variant priced otherwise isn't offered under the one price.
    if (Math.round(parseFloat(node.price.amount) * 100) !== priceCents) continue;
    const photo = product.images.edges.find((edge) => edge.node.color === color)?.node ?? product.images.edges[0]?.node;
    if (!photo?.url) continue;
    variants.push({ id: node.id, color, image: photo.url, imageAlt: photo.altText ?? "" });
  }
  if (variants.length === 0) return null;
  return { handle: product.handle, title: product.title, priceCents, variants };
}
