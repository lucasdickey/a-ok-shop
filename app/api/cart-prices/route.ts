import { NextRequest, NextResponse } from "next/server";
import { linesNow } from "@/app/lib/cart-prices-server";

/**
 * POST /api/cart-prices  { "items": [{ "variantId", "size"?, "color"? }] }
 * What each line of a saved cart costs now, in the same order: { "lines": [{ "price", "handle" } or null] }, null for
 * a line that checkout wouldn't sell. Read-only, from the bundled catalog; checkout prices every line again.
 */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  return NextResponse.json({ lines: linesNow(body?.items) }, { headers: { "Cache-Control": "no-store" } });
}
