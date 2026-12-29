import { NextResponse } from "next/server";
import { getCapOffer } from "@/app/lib/cap-offer-server";

// The same for everyone until the next deploy, so it's drawn once, with the build.
export const dynamic = "force-static";

/**
 * GET /api/cap-offer
 * The cap the cart offers to a US cart under the free-shipping mark (app/lib/cap-offer.ts): its
 * title, price and, per colour, variant and picture. `offer` is null when the cap isn't on sale.
 * Read-only, from the bundled catalog; checkout prices the cap again from the catalog.
 */
export async function GET() {
  return NextResponse.json(
    { offer: getCapOffer() },
    // The catalog changes only with a deploy.
    { headers: { "Cache-Control": "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400" } }
  );
}
