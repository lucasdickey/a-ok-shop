import { NextRequest, NextResponse } from "next/server";
import { takeRateLimit } from "@/app/lib/kv";
import { canScrambleAddresses, scrambleAddress } from "@/app/lib/print-requests";
import {
  CONSENT_TEXT,
  CONSENT_VERSION,
  cleanPagePath,
  describeErrorForLog,
  isSiteSignupSource,
  normalizeEmail,
} from "@/app/lib/newsletter";
import { newsletterStorageAvailable, recordConsent } from "@/app/lib/newsletter-store";

// Mailing-list sign-up from the site's own form (components/NewsletterSignup.tsx).
// Body: { email, consent: true, source: "footer" | "checkout_success" | "wallpapers" | "press", page: "/products", hp: "" }
// Any other source is stored as "footer".
export const dynamic = "force-dynamic";

const SIGNUPS_PER_IP_PER_HOUR = 5;

function noStore(body: unknown, init?: ResponseInit) {
  const response = NextResponse.json(body, init);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

function addressFrom(request: NextRequest): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
}

export async function POST(request: NextRequest) {
  if (!newsletterStorageAvailable() || !canScrambleAddresses()) return noStore({ error: "unavailable" }, { status: 503 });

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  // Hidden field that people never see; bots fill it in. Pretend it worked.
  if (typeof body?.hp === "string" && body.hp.trim() !== "") return noStore({ ok: true });

  // The box must be ticked by the person; nothing else counts as consent.
  if (body?.consent !== true) return noStore({ error: "consent_required" }, { status: 400 });
  const email = normalizeEmail(body?.email);
  if (!email) return noStore({ error: "invalid_email" }, { status: 400 });
  const source = isSiteSignupSource(body?.source) ? body.source : "footer";

  const address = scrambleAddress(addressFrom(request));
  if (!(await takeRateLimit(`newsletter:${address}`, SIGNUPS_PER_IP_PER_HOUR, 60 * 60))) {
    return noStore({ error: "too_many_requests" }, { status: 429 });
  }

  try {
    await recordConsent({
      email,
      source,
      page: cleanPagePath(body?.page),
      consentText: CONSENT_TEXT,
      consentVersion: CONSENT_VERSION,
      consentedAt: new Date(),
    });
    // Same answer whatever the outcome (new, already on the list, or kept off after unsubscribing),
    // so the form can't be used to look people up. The form's words are true for all three (SIGNUP_DONE_TEXT).
    return noStore({ ok: true });
  } catch (error) {
    console.error("Newsletter: could not save sign-up:", describeErrorForLog(error));
    return noStore({ error: "unavailable" }, { status: 503 });
  }
}
