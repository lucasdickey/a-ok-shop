import { getAllProducts, getProductByHandle, getProductsByCategory, type SimpleProduct } from "@/app/lib/catalog";
import { CAP_OFFER_HANDLE } from "@/app/lib/cap-offer";
import { garmentFor, isFairMade } from "@/app/lib/fair-made";
import { formatCents } from "@/app/lib/free-shipping";
import type { GarmentKey } from "@/app/lib/size-charts";
import { productSetLine, SET_PERCENT_OFF, setSaving, type SetKind } from "@/app/lib/sets";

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

/** Two of the cheapest set tee, in cents: each alone, and the pair at checkout. Null while no tee goes in a set. */
function cheapestTeePair(kinds: Readonly<Record<string, SetKind>>): { unitCents: number; pairCents: number } | null {
  const teeCents = getAllProducts()
    .filter((product) => kinds[product.handle] === "tee")
    .map((product) => Math.round(parseFloat(product.priceRange.minVariantPrice.amount) * 100));
  if (teeCents.length === 0) return null;
  const unitCents = Math.min(...teeCents);
  return { unitCents, pairCents: 2 * unitCents - setSaving([{ kind: "tee", unitCents, quantity: 2 }]).cents };
}

/** What the machine-payment purchase charges for a set, for the pages that describe that purchase, or null with no sets. */
export function machinePaymentSetLine(): string | null {
  const pair = cheapestTeePair(setKindsByHandle());
  if (!pair) return null;
  return `A machine payment charges every item's full price: two ${formatCents(pair.unitCents)} tees cost ${formatCents(2 * pair.unitCents)}, and ${formatCents(pair.pairCents)} in the shop's cart or hosted checkout.`;
}

/**
 * What sets cost, for the shipping page, the agents page and the gift guide, and for the pages AI assistants read
 * (/agents.md, /llms.txt, /catalog.txt), so a person or an assistant that adds up prices gets checkout's total. The
 * example is two of the cheapest set tee. A tee that goes in no set is named, and the line is null while no tee
 * goes in one.
 */
export function agentSetLine(): string | null {
  const kinds = setKindsByHandle();
  const pair = cheapestTeePair(kinds);
  if (!pair) return null;
  const twoTees = "Two tees in one order (the same design or two different ones)";
  const pairs = Object.values(kinds).includes("cap") ? `${twoTees}, or a tee and the cap,` : twoTees;
  const others = getProductsByCategory("t-shirts").filter((product) => !kinds[product.handle]);
  return [
    `${pairs} cost ${SET_PERCENT_OFF}% less each, taken off at checkout: two ${formatCents(pair.unitCents)} tees come to ${formatCents(pair.pairCents)}.`,
    "It goes by pairs, so an item left over, like a third tee, keeps its full price.",
    ...(others.length > 0 ? [`These tees don't count: ${others.map((product) => product.title).join(", ")}.`] : []),
  ].join(" ");
}
