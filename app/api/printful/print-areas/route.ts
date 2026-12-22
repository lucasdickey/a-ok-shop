import { NextResponse } from "next/server";
import { takeRateLimit } from "@/app/lib/kv";
import { printfulSettings } from "@/app/lib/printful";
import { readPrintAreas, type PrintAreasAnswer } from "@/app/lib/printful-print-areas";

/*
 * Shows how large Printful's print areas are, by placement, on every garment, color and size the shop
 * sells (app/lib/printful-print-areas.ts), using the key the shop already holds.
 *
 * Open to any caller, and read-only. It takes no input at all, so it can't be pointed at another part
 * of the Printful account, and it answers with print areas and Printful's list prices for print files
 * only. When something fails, the caller gets a reason in the shop's own words; Printful's text goes
 * only to the server log, with the shop's keys masked. A full answer is kept at the edge for six
 * hours, and calls past it are limited to a few per ten minutes, so it can't be used to hammer
 * Printful's API. Search engines are told not to list it.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CALLS_PER_WINDOW = 5;
const WINDOW_SECONDS = 600;

const HTTP_STATUS: Record<PrintAreasAnswer["status"], number> = {
  ok: 200,
  partial: 200,
  "not-configured": 503,
  error: 502,
};

const headers = (cacheControl: string) => ({ "Cache-Control": cacheControl, "X-Robots-Tag": "noindex" });

export async function GET() {
  if (!(await takeRateLimit("printful-print-areas", CALLS_PER_WINDOW, WINDOW_SECONDS))) {
    return NextResponse.json({ error: "Too many tries; wait ten minutes" }, { status: 429, headers: headers("no-store") });
  }
  const { answer, log } = await readPrintAreas(printfulSettings());
  for (const line of log) console.warn(`Printful print areas: ${line}`);
  console.log(`Printful print areas: ${answer.status}`);
  return NextResponse.json(answer, {
    status: HTTP_STATUS[answer.status],
    headers: headers(answer.status === "ok" ? "public, max-age=300, s-maxage=21600" : "no-store"),
  });
}
