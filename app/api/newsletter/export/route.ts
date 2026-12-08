import { NextRequest, NextResponse } from "next/server";
import { exportTokenMatches } from "@/app/lib/newsletter-admin";
import { listSubscribers } from "@/app/lib/newsletter-store";

// Owner-only: everyone subscribed now, with their consent record, as CSV (for importing into a sending tool).
// Send NEWSLETTER_ADMIN_TOKEN in the X-Admin-Token header (never in the address, which request logs keep):
//   curl -H "X-Admin-Token: <token>" https://a-ok.ai/api/newsletter/export -o a-ok-mailing-list.csv
// Without the token set, it doesn't exist.
export const dynamic = "force-dynamic";

const COLUMNS = ["email", "consented_at", "source", "page", "consent_version", "consent_text", "evidence"] as const;

function csvCell(value: string | undefined): string {
  const text = value ?? "";
  // Quote everything; a leading =, +, - or @ is prefixed so spreadsheets don't run it as a formula.
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

export async function GET(request: NextRequest) {
  if (!exportTokenMatches(request)) {
    return new NextResponse("Not found", { status: 404 });
  }

  const subscribers = await listSubscribers();
  const rows = [COLUMNS.join(","), ...subscribers.map((record) => COLUMNS.map((column) => csvCell(record[column])).join(","))];

  return new NextResponse(rows.join("\n") + "\n", {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="a-ok-mailing-list.csv"`,
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}
