/**
 * Google Merchant Center product feed: GET /api/feed/google.xml
 *
 * RSS 2.0 with Google's g: namespace, one item per colour and size on sale (app/lib/google-feed.ts).
 * Linked from no page; a Merchant Center account fetches it.
 */

import { NextResponse } from "next/server";
import { buildGoogleFeedXml } from "@/app/lib/google-feed";

// The same for everyone until the next deploy, so it's drawn once, with the build.
export const dynamic = "force-static";

export async function GET() {
  try {
    return new NextResponse(buildGoogleFeedXml(), {
      headers: {
        "Content-Type": "application/xml; charset=utf-8",
        "Cache-Control": "public, max-age=300", // 5 minute cache
      },
    });
  } catch (error) {
    console.error("Google feed error:", error);
    return NextResponse.json({ error: "Failed to generate the Google feed" }, { status: 500 });
  }
}

export const runtime = "nodejs";
