import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NextRequest } from "next/server";
import { POST as printRequest } from "@/app/api/print-requests/route";
import { POST as resubscribe } from "@/app/api/newsletter/resubscribe/route";
import { POST as signUp } from "@/app/api/newsletter/route";
import { POST as unsubscribe } from "@/app/api/newsletter/unsubscribe/route";
import { CONSENT_TEXT, RETURN_BUTTON, SIGNUP_DONE_TEXT, SIGNUP_DONE_TITLE } from "@/app/lib/newsletter";
import { listSubscribers } from "@/app/lib/newsletter-store";
import { unsubscribeToken } from "@/app/lib/newsletter-unsubscribe";
import { canScrambleAddresses, scrambleAddress } from "@/app/lib/print-requests";

/*
 * Signing up again after unsubscribing. The form keeps the address off and answers everyone alike; the
 * person's own unsubscribe link is the way back. Then: what production does without a setting it needs.
 * No REDIS_URL, so the store and the limits stay in memory and nothing leaves this process.
 */

const SETTINGS = ["REDIS_URL", "NEWSLETTER_SECRET", "PRINT_REQUEST_SECRET", "NODE_ENV"] as const;
const env = process.env as Record<string, string | undefined>;
const saved = Object.fromEntries(SETTINGS.map((name) => [name, env[name]]));

beforeEach(() => {
  delete env.REDIS_URL;
  delete env.PRINT_REQUEST_SECRET;
  env.NEWSLETTER_SECRET = "test-secret";
  env.NODE_ENV = "test";
});
afterEach(() => {
  for (const name of SETTINGS) {
    if (saved[name] === undefined) delete env[name];
    else env[name] = saved[name];
  }
});

let visitors = 0;
const post = (url: string, body: unknown) =>
  new NextRequest(`https://a-ok.ai${url}`, {
    method: "POST",
    // A new visitor each time, so the hourly limit stays out of the way.
    headers: { "content-type": "application/json", "x-forwarded-for": `192.0.2.${(visitors += 1)}` },
    body: JSON.stringify(body),
  });
const form = (email: string, source = "footer") =>
  signUp(post("/api/newsletter", { email, consent: true, source, page: "/", hp: "" }));
const listed = async (email: string) => (await listSubscribers()).find((record) => record.email === email);
const answer = async (response: Response) => ({
  status: response.status,
  headers: Object.fromEntries(response.headers),
  body: await response.text(),
});

describe("signing up again after unsubscribing", () => {
  it("the form keeps the address off, and answers a stranger the same as for any other address", async () => {
    const email = "left@example.com";
    const first = await answer(await form(email));
    const again = await answer(await form(email));
    assert.equal((await unsubscribe(post("/api/newsletter/unsubscribe", { token: unsubscribeToken(email) }))).status, 200);
    const afterLeaving = await answer(await form(email));

    assert.equal(first.status, 200);
    assert.deepEqual(again, first);
    assert.deepEqual(afterLeaving, first);
    assert.equal(await listed(email), undefined);
  });

  it("their own unsubscribe link puts them back, with a fresh record of what they agreed to", async () => {
    const email = "back@example.com";
    const token = unsubscribeToken(email);
    await form(email);
    await unsubscribe(post("/api/newsletter/unsubscribe", { token }));
    assert.equal(await listed(email), undefined);

    const response = await resubscribe(post("/api/newsletter/resubscribe", { token }));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const record = await listed(email);
    assert.equal(record?.status, "subscribed");
    assert.equal(record?.source, "unsubscribe_page");
    assert.equal(record?.page, "/newsletter/unsubscribe");
    assert.equal(record?.consent_text, CONSENT_TEXT);
    assert.equal(record?.unsubscribed_at, undefined);

    // And the link still takes them off again.
    await unsubscribe(post("/api/newsletter/unsubscribe", { token }));
    assert.equal(await listed(email), undefined);
  });

  it("nothing but a real token in the body puts an address back", async () => {
    const email = "stays-off@example.com";
    const token = unsubscribeToken(email)!;
    await unsubscribe(post("/api/newsletter/unsubscribe", { token }));

    const inTheAddress = `/api/newsletter/resubscribe?t=${token}`;
    const tries: Array<[string, unknown]> = [
      ["/api/newsletter/resubscribe", {}],
      ["/api/newsletter/resubscribe", { email }],
      ["/api/newsletter/resubscribe", { token: "forged" }],
      ["/api/newsletter/resubscribe", { token: `${token.slice(0, -4)}AAAA` }],
      [inTheAddress, {}],
    ];
    for (const [url, body] of tries) {
      const response = await resubscribe(post(url, body));
      assert.equal(response.status, 400, JSON.stringify(body));
      assert.deepEqual(await response.json(), { error: "invalid_link" });
    }
    assert.equal(await listed(email), undefined);
  });

  it("the form can't pass itself off as the unsubscribe page or Stripe's box", async () => {
    await form("claims-page@example.com", "unsubscribe_page");
    await form("claims-stripe@example.com", "stripe_checkout");
    assert.equal((await listed("claims-page@example.com"))?.source, "footer");
    assert.equal((await listed("claims-stripe@example.com"))?.source, "footer");
  });

  it("the form's words hold for every address and name the button that exists", () => {
    // Tests can't load .tsx, so the form and the page are read as text.
    const root = path.resolve(fileURLToPath(import.meta.url), "../..");
    const formSource = readFileSync(path.join(root, "app/components/NewsletterSignup.tsx"), "utf8");
    const pageSource = readFileSync(path.join(root, "app/newsletter/unsubscribe/UnsubscribeForm.tsx"), "utf8");
    assert.match(formSource, /\{SIGNUP_DONE_TITLE\}/);
    assert.match(formSource, /\{SIGNUP_DONE_TEXT\}/);
    assert.doesNotMatch(formSource, /on the list/, "no promise beside the shared words");
    assert.doesNotMatch(SIGNUP_DONE_TITLE, /on the list/);
    // Each half opens with whom it's for, so "on the list" is never said to someone who left.
    assert.match(SIGNUP_DONE_TEXT, /^New here\? You're on the list [^?]*\. Unsubscribed before\? Open the unsubscribe link /);
    assert.equal(SIGNUP_DONE_TEXT.replace(RETURN_BUTTON, "").match(/on the list/g)?.length, 1);
    assert.match(SIGNUP_DONE_TEXT, /in any list email/, "order emails have no such link");
    assert.ok(SIGNUP_DONE_TEXT.includes(RETURN_BUTTON));
    assert.match(pageSource, /\{RETURN_BUTTON\}/);
    assert.match(pageSource, /\{CONSENT_TEXT\}/, "the words they agree to stand beside the button");
  });

  it("while one button saves, the other keeps its own name", () => {
    const root = path.resolve(fileURLToPath(import.meta.url), "../..");
    const pageSource = readFileSync(path.join(root, "app/newsletter/unsubscribe/UnsubscribeForm.tsx"), "utf8");
    assert.match(pageSource, /\{saving === "unsubscribe" \? "Unsubscribing\.\.\." : "Unsubscribe"\}/);
    assert.match(pageSource, />\s*\{RETURN_BUTTON\}\s*<\/button>/);
  });
});

describe("settings the live site needs", () => {
  const signUpBody = { email: "nobody@example.com", consent: true, source: "footer", page: "/", hp: "" };

  it("in production without the setting, sign-ups and print requests answer 503", async () => {
    env.NODE_ENV = "production";
    env.REDIS_URL = "redis://127.0.0.1:1"; // never reached: both routes stop first
    assert.equal(canScrambleAddresses(), false);
    assert.throws(() => scrambleAddress("192.0.2.1"), /must be set in production/);
    for (const response of [
      await signUp(post("/api/newsletter", signUpBody)),
      await printRequest(post("/api/print-requests", { id: "0001", want: true })),
    ]) {
      assert.equal(response.status, 503);
      assert.deepEqual(await response.json(), { error: "unavailable" });
    }
  });

  it("in production with it, both routes go on to read the request", async () => {
    env.NODE_ENV = "production";
    env.REDIS_URL = "redis://127.0.0.1:1"; // never reached: both requests are refused as invalid first
    env.PRINT_REQUEST_SECRET = "one";
    assert.equal((await signUp(post("/api/newsletter", { ...signUpBody, email: "junk" }))).status, 400);
    assert.equal((await printRequest(post("/api/print-requests", { id: "none", want: true }))).status, 400);
    const one = scrambleAddress("192.0.2.1");
    env.PRINT_REQUEST_SECRET = "two";
    assert.notEqual(scrambleAddress("192.0.2.1"), one, "the scrambled form depends on the setting");
  });

  it("local development and tests work without it", () => {
    assert.equal(canScrambleAddresses(), true);
    assert.match(scrambleAddress("192.0.2.1"), /^[0-9a-f]{32}$/);
  });
});
