import { NextRequest, NextResponse } from "next/server";
import { handleShippedEvent, parsePrintfulEvent, webhookSecretMatches } from "@/app/lib/printful-shipments";

/*
 * Printful's webhook: when a package ships, the buyer gets an email with its tracking link, once.
 * Printful calls https://<site>/api/printful/webhook?token=<PRINTFUL_WEBHOOK_SECRET>; register it
 * with scripts/register-printful-webhook.mjs. See app/lib/printful-shipments.ts for how an event is
 * checked. Logs carry ids only.
 */

export const runtime = "nodejs";
export const maxDuration = 30;

/** Printful's events are a few KB; anything far bigger isn't one. */
const MAX_BODY_BYTES = 256 * 1024;

export async function POST(request: NextRequest) {
  const secret = process.env.PRINTFUL_WEBHOOK_SECRET?.trim();
  if (!secret) {
    return NextResponse.json({ error: "Printful webhook not configured" }, { status: 503 });
  }
  if (!webhookSecretMatches(request.nextUrl.searchParams.get("token"), secret)) {
    return NextResponse.json({ error: "Not authorized" }, { status: 401 });
  }

  const text = await request.text();
  if (Buffer.byteLength(text) > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "Body too large" }, { status: 413 });
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: "Body isn't JSON" }, { status: 400 });
  }

  const parsed = parsePrintfulEvent(body);
  if (parsed.kind === "invalid") {
    console.warn(`Printful webhook: unreadable event (${parsed.reason})`);
    return NextResponse.json({ error: "Unreadable event" }, { status: 400 });
  }
  if (parsed.kind === "other") {
    // Only "package_shipped" is handled; others are acknowledged so Printful doesn't resend them.
    return NextResponse.json({ received: true, handled: false });
  }

  const { event } = parsed;
  const outcome = await handleShippedEvent(event);
  const label = `Printful shipped ${event.orderId}/${event.shipmentId} (${event.externalId ?? "no shop reference"})`;
  switch (outcome.status) {
    case "emailed":
      console.log(`${label}: buyer emailed`);
      return NextResponse.json({ received: true, handled: true });
    case "skipped":
      console.warn(`${label}: skipped, ${outcome.reason}`);
      return NextResponse.json({ received: true, handled: false });
    case "retry":
      // An error answer makes Printful send the event again later.
      console.error(`${label}: will retry, ${outcome.reason}`);
      return NextResponse.json({ error: "Not handled yet" }, { status: 500 });
  }
}
