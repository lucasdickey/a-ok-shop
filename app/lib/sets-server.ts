import { getAllProducts, getProductByHandle, type SimpleProduct } from "@/app/lib/catalog";
import { CAP_OFFER_HANDLE } from "@/app/lib/cap-offer";
import { garmentFor, isFairMade } from "@/app/lib/fair-made";
import type { GarmentKey } from "@/app/lib/size-charts";
import { productSetLine, type SetKind } from "@/app/lib/sets";

/*
 * Which catalog products go in a set (app/lib/sets.ts), on the server, where the catalog is.
 * Checkout prices sets from this (priceStoreCart in app/lib/store-checkout.ts), the site's layout hands
 * the cart the same answer by handle, and the product page shows its line from it.
 */

/**
 * The garments a set takes, and what each is in a set. Only fair-made garments may be here: the
 * Bella + Canvas 3001 tee and the Comfort Colors cap. Another tee (say a long-sleeve one) joins by
 * adding its garment here.
 */
const SET_GARMENTS: Readonly<Partial<Record<GarmentKey, SetKind>>> = {
  bc3001: "tee",
  ccCap: "cap",
};

/**
 * What a product is in a set, or null when it goes in none: off sale, not fair-made, or not a set
 * garment. Checkout and the cart both go by this, so they agree on every product.
 */
export function setKindOf(product: SimpleProduct, all: readonly SimpleProduct[] = getAllProducts()): SetKind | null {
  if (product.archived || !product.availableForSale || !isFairMade(product, all)) return null;
  const garment = garmentFor(product, all);
  return garment ? SET_GARMENTS[garment] ?? null : null;
}

/** Every product that goes in a set, by handle, for the cart (it can't load the catalog). */
export function setKindsByHandle(): Record<string, SetKind> {
  const all = getAllProducts();
  const kinds: Record<string, SetKind> = {};
  for (const product of all) {
    const kind = setKindOf(product, all);
    if (kind) kinds[product.handle] = kind;
  }
  return kinds;
}

/** The product page's line on sets, or null for a product that goes in none. */
export function productSetLineFor(product: SimpleProduct): string | null {
  const all = getAllProducts();
  const kind = setKindOf(product, all);
  if (!kind) return null;
  const cap = getProductByHandle(CAP_OFFER_HANDLE);
  const capOnSale = Boolean(cap && setKindOf(cap, all) === "cap");
  return productSetLine(kind, capOnSale);
}
