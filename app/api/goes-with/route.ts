import { NextRequest, NextResponse } from "next/server";
import { findCatalogVariant, getAllProducts, type SimpleProduct } from "@/app/lib/catalog";
import { pickGoesWithCart, toGoesWithCard } from "@/app/lib/goes-with";

// Carts hold a handful of lines; ids are short catalog ids.
const MAX_IDS = 20;
const MAX_ID_LENGTH = 100;

/**
 * GET /api/goes-with?variant=<id>&variant=<id>
 * "Goes with" picks for a cart: up to two products that suit what is in it, none already in it, and
 * the handles of the cart's products (`from`), for analytics, and each cart variant's product handle
 * (`handles`, variant id -> handle), so the cart's shipping note works for lines saved without one.
 * Read-only, from the bundled catalog; it never prices or sells anything.
 */
export async function GET(request: NextRequest) {
  const ids = request.nextUrl.searchParams
    .getAll("variant")
    .filter((id) => id && id.length <= MAX_ID_LENGTH)
    .slice(0, MAX_IDS);

  const catalog = getAllProducts();
  const inCart: SimpleProduct[] = [];
  const handles: Record<string, string> = {};
  for (const id of ids) {
    const handle = findCatalogVariant(id)?.product.handle;
    if (handle) handles[id] = handle;
    const product = handle ? catalog.find((candidate) => candidate.handle === handle) : undefined;
    if (product && !inCart.includes(product)) inCart.push(product);
  }

  const picks = pickGoesWithCart(inCart, catalog).map(({ product, reason }) =>
    toGoesWithCard(product, reason, { withVariants: true })
  );

  return NextResponse.json(
    { picks, from: inCart.map((product) => product.handle), handles },
    // The catalog changes only with a deploy.
    { headers: { "Cache-Control": "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400" } }
  );
}
