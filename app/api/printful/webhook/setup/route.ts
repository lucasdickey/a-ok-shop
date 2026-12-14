import { NextResponse } from "next/server";
import { takeRateLimit } from "@/app/lib/kv";
import { printfulSettings } from "@/app/lib/printful";
import { ensureShippedWebhook, type WebhookSetupResult } from "@/app/lib/printful-webhook-setup";

/*
 * Makes Printful send "package shipped" to the shop's webhook (app/lib/printful-webhook-setup.ts),
 * using the token and secret the shop already holds, so no person handles either.
 *
 * Open to any caller, on GET as well as POST: every call can only bring Printful to the one state
 * the shop wants (its own address, its current secret), never replaces another address, and answers
 * without the secret or the key. When something fails, the caller gets a reason in the shop's own
 * words; Printful's text goes only to the server log, with the key and secret masked. Calls are
 * limited to a few per ten minutes, so it can't be used to hammer Printful's API.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CALLS_PER_WINDOW = 5;
const WINDOW_SECONDS = 600;

const HTTP_STATUS: Record<WebhookSetupResult["status"], number> = {
  already: 200,
  registered: 200,
  "other-address": 409,
  "not-configured": 503,
  error: 502,
};

async function setUp() {
  if (!(await takeRateLimit("printful-webhook-setup", CALLS_PER_WINDOW, WINDOW_SECONDS))) {
    return NextResponse.json({ error: "Too many tries; wait ten minutes" }, { status: 429, headers: { "Cache-Control": "no-store" } });
  }
  const result = await ensureShippedWebhook(printfulSettings(), process.env.PRINTFUL_WEBHOOK_SECRET?.trim());
  const line = `Printful webhook setup: ${result.status}`;
  if (result.status === "already" || result.status === "registered") console.log(`${line} [${result.events.join(", ")}]`);
  else if (result.status === "error") console.warn(`${line}, ${result.reason} (${result.detail})`);
  else console.warn("reason" in result ? `${line}, ${result.reason}` : line);
  // Printful's text stays in the log: the answer carries the shop's own reason only.
  const answer = result.status === "error" ? { status: result.status, reason: result.reason } : result;
  return NextResponse.json(answer, { status: HTTP_STATUS[result.status], headers: { "Cache-Control": "no-store" } });
}

export const GET = setUp;
export const POST = setUp;
