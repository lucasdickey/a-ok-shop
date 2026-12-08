import { timingSafeEqual } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getChaosMonkeys } from "@/app/lib/chaos-monkeys";
import { getRequests } from "@/app/lib/print-requests";

// Owner-only: every Chaos Monkey ranked by "Print this" requests, including counts under 5.
// Send the key PRINT_REQUESTS_ADMIN_TOKEN in a header, never in the address (request logs keep addresses):
//   curl -H "Authorization: Bearer <key>" https://a-ok.ai/api/print-requests/top
// "X-Admin-Token: <key>" works too. Without the key set, the list doesn't exist.
export const dynamic = "force-dynamic";

/** The key from "Authorization: Bearer <key>" or "X-Admin-Token: <key>". A "?token=" in the address is ignored. */
function tokenFrom(headers: Headers): string | null {
  const bearer = headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  return bearer || headers.get("x-admin-token")?.trim() || null;
}

function tokenMatches(given: string | null): boolean {
  const expected = process.env.PRINT_REQUESTS_ADMIN_TOKEN;
  if (!expected || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function GET(request: NextRequest) {
  if (!tokenMatches(tokenFrom(request.headers))) {
    return new NextResponse("Not found", { status: 404 });
  }

  const monkeys = getChaosMonkeys();
  const { counts } = await getRequests(monkeys.map((monkey) => monkey.id), null);
  const ranked = monkeys
    .map((monkey) => ({ id: monkey.id, title: monkey.title, date: monkey.date, requests: counts[monkey.id] ?? 0 }))
    .sort((a, b) => b.requests - a.requests || b.id.localeCompare(a.id));

  const response = NextResponse.json({ ranked });
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("X-Robots-Tag", "noindex");
  return response;
}
