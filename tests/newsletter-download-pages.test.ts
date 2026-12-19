import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NextRequest } from "next/server";
import {
  CONSENT_TEXT,
  DOWNLOAD_PAGE_SIGNUP_LINE,
  DOWNLOAD_PAGE_SIGNUPS,
  footerSignupShown,
  isSignupSource,
} from "@/app/lib/newsletter";
import { listSubscribers } from "@/app/lib/newsletter-store";
import { PRESS_PATH } from "@/app/lib/press";
import { WALLPAPERS_PATH } from "@/app/lib/wallpapers";

/*
 * The mailing-list sign-up beside the free downloads: the wallpapers page and the press page, which the
 * writer pitches link. People who come for a download can ask to hear from the shop again, through the
 * shop's one form and store, and each sign-up says which page it came from. One form a page: the footer's
 * steps aside there. Tests can't load .tsx, so the pages and the form are read as text.
 */

// Without REDIS_URL the store and the rate limit keep records in memory: the same rules, no server needed.
delete process.env.REDIS_URL;

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const wallpapersPage = read("app/wallpapers/page.tsx");
const pressPage = read("app/press/page.tsx");
const form = read("app/components/NewsletterSignup.tsx");
const footer = read("app/components/layout/Footer.tsx");

test("each download page has its own source, at its own address", () => {
  assert.deepEqual(DOWNLOAD_PAGE_SIGNUPS, { [WALLPAPERS_PATH]: "wallpapers", [PRESS_PATH]: "press" });
  for (const source of Object.values(DOWNLOAD_PAGE_SIGNUPS)) assert.ok(isSignupSource(source), source);
});

test("the wallpapers page shows the shop's form right after the wallpapers, as source wallpapers", () => {
  const signups = wallpapersPage.match(/<NewsletterSignup\b[^>]*\/>/g) ?? [];
  assert.equal(signups.length, 1, "one form on the page");
  assert.match(signups[0], /source="wallpapers"/);
  assert.match(signups[0], /className="relative /, "the form's off-screen bot trap needs a positioned box");
  // Straight after the list of wallpapers, before the size note: beside the downloads, not at the page's end.
  const after = wallpapersPage.slice(wallpapersPage.lastIndexOf("</ul>"));
  assert.ok(after.indexOf("<NewsletterSignup") < after.indexOf("Phone wallpapers are"), "form before the size note");
  assert.doesNotMatch(wallpapersPage, /<form|<input/, "no second, page-made form");
});

test("the press page shows the shop's form beside Get in touch, as source press", () => {
  const signups = pressPage.match(/<NewsletterSignup\b[^>]*\/>/g) ?? [];
  assert.equal(signups.length, 1, "one form on the page");
  assert.match(signups[0], /source="press"/);
  assert.match(signups[0], /className="receipt-slip"/, "a slip like the boxes beside it, positioned for the bot trap");
  assert.ok(pressPage.indexOf('aria-labelledby="contact"') < pressPage.indexOf("<NewsletterSignup"));
  // The two share the last row on a wide screen.
  assert.match(pressPage, /<section aria-labelledby="contact" className="receipt-slip">/);
});

test("the footer's form steps aside on those two pages, and shows everywhere else", () => {
  for (const pathname of [WALLPAPERS_PATH, PRESS_PATH, `${WALLPAPERS_PATH}/`, `${PRESS_PATH}/`]) {
    assert.equal(footerSignupShown(pathname), false, pathname);
  }
  for (const pathname of ["/", "/products", "/products/zero-shot-tee", "/wallpapers-old", "/pressure", "/constructor", null]) {
    assert.equal(footerSignupShown(pathname), true, String(pathname));
  }
  assert.match(footer, /footerSignupShown\(usePathname\(\)\)/);
  assert.match(footer, /\{signupShown && \(\s*<div[^>]*>\s*<NewsletterSignup source="footer"/);
});

test("the form sends the page's source, and beside downloads says in one line what people get and how often", () => {
  assert.match(form, /source: SiteSignupSource/);
  assert.match(form, /JSON\.stringify\(\{ email, consent: true, source, page: pathname, hp: trap \}\)/);
  assert.match(form, /besideDownloads \? \(\s*<p[^>]*>\{DOWNLOAD_PAGE_SIGNUP_LINE\}<\/p>/);
  // Never a pop-up or a nag: no overlay, timer or remembered dismissal.
  assert.doesNotMatch(form, /\bfixed\b|<dialog|role="dialog"|setTimeout|setInterval|localStorage|sessionStorage/);
});

test("the line is plain: what, how often, nothing pushy, and no more than the box agrees to", () => {
  const line = DOWNLOAD_PAGE_SIGNUP_LINE;
  assert.match(line, /designs/i, "says what");
  assert.match(line, /at most one email a month/i, "says how often");
  assert.doesNotMatch(line, /!/);
  assert.doesNotMatch(
    line,
    /\b(free gift|exclusive|don't miss|hurry|limited|now|today|join|vip|insider|subscribe now|best|ultimate)\b/i,
    "no urgency or hype"
  );
  // The box's words cover the line: designs and offers. A line promising more would need new box words.
  assert.match(CONSENT_TEXT, /designs/);
  assert.match(CONSENT_TEXT, /offer/);
  assert.doesNotMatch(line, /wallpaper|news|tips|updates/i, "nothing the box doesn't name");
});

test("the sign-up route stores each page's source and page, and refuses to take Stripe's source from the form", async () => {
  const { POST } = await import("@/app/api/newsletter/route");
  const send = (body: Record<string, unknown>, ip: string) =>
    POST(
      new NextRequest("https://a-ok.ai/api/newsletter", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": ip },
        body: JSON.stringify({ consent: true, hp: "", ...body }),
      })
    );

  for (const [email, source, page, ip] of [
    ["walls@example.com", "wallpapers", "/wallpapers", "203.0.113.1"],
    ["press@example.com", "press", "/press?utm_source=pitch", "203.0.113.2"],
    ["sneaky@example.com", "stripe_checkout", "/press", "203.0.113.3"],
    ["odd@example.com", "popup", "/wallpapers", "203.0.113.4"],
  ]) {
    const response = await send({ email, source, page }, ip);
    assert.equal(response.status, 200, email);
  }

  const stored = new Map((await listSubscribers()).map((record) => [record.email, record]));
  assert.equal(stored.get("walls@example.com")?.source, "wallpapers");
  assert.equal(stored.get("walls@example.com")?.page, "/wallpapers");
  assert.equal(stored.get("press@example.com")?.source, "press");
  assert.equal(stored.get("press@example.com")?.page, "/press");
  assert.equal(stored.get("sneaky@example.com")?.source, "footer", "only the Stripe webhook records stripe_checkout");
  assert.equal(stored.get("odd@example.com")?.source, "footer");
  assert.equal(stored.get("walls@example.com")?.consent_text, CONSENT_TEXT);

  // The box still has to be ticked.
  const unticked = await send({ email: "nobox@example.com", source: "wallpapers", page: "/wallpapers", consent: false }, "203.0.113.5");
  assert.equal(unticked.status, 400);
});
