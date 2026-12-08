import { NextRequest, NextResponse } from "next/server";
import { visitorCountry } from "@/app/lib/checkout-labels";
import { SHIPPING_COUNTRIES, shipsTo } from "@/app/lib/shipping";

// The visitor's country (from Vercel's request header) and whether we ship there, so pages
// can say so before checkout. Per visitor, so never cached.
export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  const country = visitorCountry(request.headers);
  return NextResponse.json(
    {
      country,
      ships_to_country: shipsTo(country),
      shipping_countries: [...SHIPPING_COUNTRIES],
    },
    { headers: { "Cache-Control": "private, no-store" } }
  );
}
