import { NextRequest, NextResponse } from "next/server";
import { webhookSecretMatches } from "@/app/lib/printful-shipments";
import { runDailyReminder } from "@/app/lib/waiting-orders";

/*
 * Vercel calls this once a day (crons in vercel.json), and the owner is emailed about paid orders that wait
 * for them or haven't shipped in time (app/lib/waiting-orders.ts, which also says why a stranger's call does
 * no harm). The answer is the same whatever happened. With CRON_SECRET set, which Vercel then sends along,
 * anyone without it is refused.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim();
  const given = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (secret && !webhookSecretMatches(given, secret, 1)) {
    return NextResponse.json({ error: "Not authorized" }, { status: 401 });
  }
  await runDailyReminder();
  return NextResponse.json({ ok: true });
}
