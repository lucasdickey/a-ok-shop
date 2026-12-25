/**
 * ChatGPT shopping product feed: GET /api/feed/chatgpt.jsonl
 *
 * OpenAI's product feed format as JSONL, one row per colour and size on sale (app/lib/chatgpt-feed.ts).
 * ChatGPT's Business Hub fetches it from this address.
 */

import { NextResponse } from "next/server";
import { buildChatGptFeedJsonl } from "@/app/lib/chatgpt-feed";

// The same for everyone until the next deploy, so it's drawn once, with the build.
export const dynamic = "force-static";

export async function GET() {
  try {
    return new NextResponse(buildChatGptFeedJsonl(), {
      headers: {
        "Content-Type": "application/jsonl; charset=utf-8",
        "Cache-Control": "public, max-age=300", // 5 minute cache
      },
    });
  } catch (error) {
    console.error("ChatGPT feed error:", error);
    return NextResponse.json({ error: "Failed to generate the ChatGPT feed" }, { status: 500 });
  }
}

export const runtime = "nodejs";
