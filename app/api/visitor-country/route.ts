import { NextRequest, NextResponse } from "next/server";
import { visitorCountry } from "@/app/lib/checkout-labels";
import { SHIPPING_COUNTRIES, shipsTo } from "@/app/lib/shipping";
import { openEuropeCountries } from "@/app/lib/europe";

// The visitor's country (from Vercel's request header) and whether we ship there, so pages
// can say so before checkout. Per visitor, so never cached.
export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  const country = visitorCountry(request.headers);
  // Any European country whose setting is on counts too (app/lib/europe.ts), for the pieces that go there.
  const countries = [...SHIPPING_COUNTRIES, ...openEuropeCountries()];
  return NextResponse.json(
    {
      country,
      ships_to_country: shipsTo(country, countries),
      shipping_countries: countries,
    },
    { headers: { "Cache-Control": "private, no-store" } }
  );
}
