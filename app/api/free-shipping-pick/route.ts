import { NextRequest, NextResponse } from "next/server";
import { findCatalogVariant, getAllProducts, type SimpleProduct } from "@/app/lib/catalog";
import { pickFreeShippingAddOn } from "@/app/lib/free-shipping-pick";
import { FREE_SHIPPING_THRESHOLD_CENTS } from "@/app/lib/shipping";

// Carts hold a handful of lines; ids are short catalog ids.
const MAX_IDS = 20;
const MAX_ID_LENGTH = 100;

/**
 * GET /api/free-shipping-pick?variant=<id>&variant=<id>&country=US&subtotal=3000
 * The one item the cart suggests to reach free shipping (app/lib/free-shipping-pick.ts), for the cart's
 * variants, the visitor's country and the cart's subtotal in cents. `pick` is null when the cart gets none.
 * Read-only, from the bundled catalog; it never prices or sells anything: checkout prices every line again.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const ids = params
    .getAll("variant")
    .filter((id) => id && id.length <= MAX_ID_LENGTH)
    .slice(0, MAX_IDS);
  const subtotalText = params.get("subtotal") ?? "";
  const subtotalCents = /^\d{1,7}$/.test(subtotalText) ? Number(subtotalText) : NaN;

  let pick = null;
  if (ids.length > 0 && Number.isFinite(subtotalCents) && subtotalCents < FREE_SHIPPING_THRESHOLD_CENTS) {
    const catalog = getAllProducts();
    const inCart: SimpleProduct[] = [];
    for (const id of ids) {
      const handle = findCatalogVariant(id)?.product.handle;
      const product = handle ? catalog.find((candidate) => candidate.handle === handle) : undefined;
      if (product && !inCart.includes(product)) inCart.push(product);
    }
    if (inCart.length > 0) {
      pick = pickFreeShippingAddOn({ inCart, subtotalCents, country: params.get("country"), catalog });
    }
  }

  return NextResponse.json(
    { pick },
    // The catalog changes only with a deploy.
    { headers: { "Cache-Control": "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400" } }
  );
}
