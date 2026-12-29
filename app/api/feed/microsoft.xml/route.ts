/**
 * Microsoft Merchant Center product feed: GET /api/feed/microsoft.xml
 *
 * Google's feed with JPEG or PNG photos, as Microsoft takes no WebP (app/lib/microsoft-feed.ts).
 * Linked from no page; a Microsoft Merchant Center store fetches it.
 */

import { NextResponse } from "next/server";
import { buildMicrosoftFeedXml } from "@/app/lib/microsoft-feed";

// The same for everyone until the next deploy, so it's drawn once, with the build.
export const dynamic = "force-static";

export async function GET() {
  try {
    return new NextResponse(buildMicrosoftFeedXml(), {
      headers: {
        "Content-Type": "application/xml; charset=utf-8",
        "Cache-Control": "public, max-age=300", // 5 minute cache
      },
    });
  } catch (error) {
    console.error("Microsoft feed error:", error);
    return NextResponse.json({ error: "Failed to generate the Microsoft feed" }, { status: 500 });
  }
}

export const runtime = "nodejs";
