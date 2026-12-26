import { NextRequest, NextResponse } from "next/server";
import { CONSENT_TEXT, CONSENT_VERSION, describeErrorForLog } from "@/app/lib/newsletter";
import { emailFromUnsubscribeToken } from "@/app/lib/newsletter-unsubscribe";
import { newsletterStorageAvailable, recordConsent } from "@/app/lib/newsletter-store";

// Puts someone who unsubscribed back on the mailing list, when they press the button beside CONSENT_TEXT on
// /newsletter/unsubscribe. Body: { token }, from their own unsubscribe link, so it's the person our emails reach
// and not someone typing their address. The token counts only in the body, never in the address, so nothing
// that merely opens or posts to an email's links can do this.
export const dynamic = "force-dynamic";

function noStore(body: unknown, init?: ResponseInit) {
  const response = NextResponse.json(body, init);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export async function POST(request: NextRequest) {
  if (!newsletterStorageAvailable()) return noStore({ error: "unavailable" }, { status: 503 });

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const email = emailFromUnsubscribeToken(body?.token);
  if (!email) return noStore({ error: "invalid_link" }, { status: 400 });

  try {
    await recordConsent(
      {
        email,
        source: "unsubscribe_page",
        page: "/newsletter/unsubscribe",
        consentText: CONSENT_TEXT,
        consentVersion: CONSENT_VERSION,
        consentedAt: new Date(),
      },
      { fromTheirLink: true }
    );
    return noStore({ ok: true });
  } catch (error) {
    console.error("Newsletter: could not save return:", describeErrorForLog(error));
    return noStore({ error: "unavailable" }, { status: 503 });
  }
}
