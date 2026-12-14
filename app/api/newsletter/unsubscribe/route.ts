import { NextRequest, NextResponse } from "next/server";
import { describeErrorForLog } from "@/app/lib/newsletter";
import { emailFromUnsubscribeToken } from "@/app/lib/newsletter-unsubscribe";
import { newsletterStorageAvailable, recordUnsubscribe } from "@/app/lib/newsletter-store";

// Takes an address off the mailing list. Works two ways, both POST so link scanners can't trigger it:
// - the button on /newsletter/unsubscribe, with JSON { token };
// - mail apps' one-click unsubscribe (RFC 8058): POST /api/newsletter/unsubscribe?t=<token>
//   with the body "List-Unsubscribe=One-Click" (see listUnsubscribeHeaders()).
// The token is the address encrypted by app/lib/newsletter-unsubscribe.ts.
export const dynamic = "force-dynamic";

function noStore(body: unknown, init?: ResponseInit) {
  const response = NextResponse.json(body, init);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export async function POST(request: NextRequest) {
  if (!newsletterStorageAvailable()) return noStore({ error: "unavailable" }, { status: 503 });

  let token: unknown = request.nextUrl.searchParams.get("t");
  if (!token && request.headers.get("content-type")?.includes("application/json")) {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    token = body?.token;
  }

  const email = emailFromUnsubscribeToken(token);
  if (!email) return noStore({ error: "invalid_link" }, { status: 400 });

  try {
    await recordUnsubscribe(email);
    return noStore({ ok: true });
  } catch (error) {
    console.error("Newsletter: could not save unsubscribe:", describeErrorForLog(error));
    return noStore({ error: "unavailable" }, { status: 503 });
  }
}
