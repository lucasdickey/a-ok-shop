import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { cleanPagePath, describeErrorForLog, isSignupSource, normalizeEmail } from "../app/lib/newsletter";
import { exportTokenMatches } from "../app/lib/newsletter-admin";
import {
  emailFromUnsubscribeToken,
  listUnsubscribeHeaders,
  unsubscribeToken,
  unsubscribeUrl,
} from "../app/lib/newsletter-unsubscribe";

test("emails are trimmed and lower-cased; junk is refused", () => {
  assert.equal(normalizeEmail("  Ape@Example.COM "), "ape@example.com");
  assert.equal(normalizeEmail("ape+drops@a-ok.ai"), "ape+drops@a-ok.ai");
  for (const bad of ["", "ape", "ape@", "@a-ok.ai", "ape@a-ok", "ape @a-ok.ai", "a@b.c", 42, null, undefined]) {
    assert.equal(normalizeEmail(bad), null, String(bad));
  }
  assert.equal(normalizeEmail(`${"a".repeat(250)}@x.io`), null);
  // Never a spreadsheet formula in the owner's export.
  for (const formula of ["=cmd@x.io", "+1@x.io", "-sum@x.io"]) assert.equal(normalizeEmail(formula), null, formula);
});

test("only known sources count", () => {
  assert.ok(isSignupSource("footer"));
  assert.ok(isSignupSource("checkout_success"));
  assert.ok(isSignupSource("wallpapers"));
  assert.ok(isSignupSource("press"));
  assert.equal(isSignupSource("popup"), false);
});

test("stored page is a same-site path without query", () => {
  assert.equal(cleanPagePath("/products/zero-shot?utm_source=x#top"), "/products/zero-shot");
  assert.equal(cleanPagePath("https://evil.example/"), "");
  assert.equal(cleanPagePath("//evil.example/"), "");
  assert.equal(cleanPagePath(undefined), "");
});

/**
 * Fails if `text` shows `email`: the address or its local part, in plain text (any case), URL-encoded,
 * hex, or base64/base64url at any byte alignment. Search strings under 8 characters are skipped, so
 * random ciphertext can't match one by chance (odds well under one in a trillion per check).
 */
function assertHidesAddress(text: string, email: string): void {
  const MIN = 8;
  const plain = [email, email.split("@")[0]].filter((needle) => needle.length >= MIN);
  const lowered = text.toLowerCase();
  for (const needle of plain) {
    for (const form of [needle, encodeURIComponent(needle)]) {
      assert.ok(!lowered.includes(form.toLowerCase()), `shows ${needle} as ${form}`);
    }
    const bytes = Buffer.from(needle, "utf8");
    const encoded = [bytes.toString("hex")];
    for (let pad = 0; pad < 3; pad++) {
      const full = Buffer.concat([Buffer.alloc(pad), bytes]).toString("base64url");
      // Only the characters that come wholly from the address, whatever bytes stand before or after it.
      const steady = full.slice(Math.ceil((pad * 4) / 3), Math.floor(((pad + bytes.length) * 4) / 3));
      encoded.push(steady, steady.replaceAll("-", "+").replaceAll("_", "/"));
    }
    for (const form of encoded) {
      if (form.length >= MIN) assert.ok(!text.includes(form), `shows ${needle} encoded as ${form}`);
    }
  }
}

test("the address check catches a token that shows the address", () => {
  const email = "ape+drops@a-ok.ai";
  const noise = (n: number) => randomBytes(n);
  const leaks = [
    `x${email}y`,
    encodeURIComponent(email),
    Buffer.from(email).toString("hex"),
    ...[0, 1, 2].flatMap((pad) => [
      Buffer.concat([noise(pad), Buffer.from(email), noise(5)]).toString("base64url"),
      Buffer.concat([noise(pad), Buffer.from(email), noise(5)]).toString("base64"),
      Buffer.concat([noise(pad), Buffer.from("ape+drops"), noise(5)]).toString("base64url"),
    ]),
  ];
  for (const leak of leaks) assert.throws(() => assertHidesAddress(leak, email), leak);
  assertHidesAddress(randomBytes(64).toString("base64url"), email);
});

test("unsubscribe links carry an encrypted token, never the address", () => {
  const previous = process.env.NEWSLETTER_SECRET;
  try {
    delete process.env.NEWSLETTER_SECRET;
    assert.equal(unsubscribeToken("ape@a-ok.ai"), null);
    assert.equal(unsubscribeUrl("https://a-ok.ai", "ape@a-ok.ai"), null);
    assert.equal(listUnsubscribeHeaders("https://a-ok.ai", "ape@a-ok.ai"), null);
    assert.equal(emailFromUnsubscribeToken("anything"), null);

    process.env.NEWSLETTER_SECRET = "test-secret";
    const token = unsubscribeToken(" Ape+drops@A-OK.ai ");
    assert.ok(token);
    assertHidesAddress(token, "ape+drops@a-ok.ai");
    assert.equal(emailFromUnsubscribeToken(token), "ape+drops@a-ok.ai");

    // Damaged, forged or foreign tokens are refused.
    const last = token.at(-1) === "A" ? "B" : "A";
    assert.equal(emailFromUnsubscribeToken(token.slice(0, -1) + last), null);
    assert.equal(emailFromUnsubscribeToken("forged"), null);
    assert.equal(emailFromUnsubscribeToken(undefined), null);
    process.env.NEWSLETTER_SECRET = "another-secret";
    assert.equal(emailFromUnsubscribeToken(token), null);
    process.env.NEWSLETTER_SECRET = "test-secret";

    const url = new URL(unsubscribeUrl("https://a-ok.ai", "ape+drops@a-ok.ai")!);
    assert.equal(url.pathname, "/newsletter/unsubscribe");
    assert.deepEqual(Array.from(url.searchParams.keys()), ["t"]);
    assertHidesAddress(url.search, "ape+drops@a-ok.ai");
    assert.equal(emailFromUnsubscribeToken(url.searchParams.get("t")), "ape+drops@a-ok.ai");

    const headers = listUnsubscribeHeaders("https://a-ok.ai", "ape@a-ok.ai")!;
    assert.equal(headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
    const oneClick = new URL(headers["List-Unsubscribe"].slice(1, -1));
    assert.equal(oneClick.pathname, "/api/newsletter/unsubscribe");
    assert.equal(emailFromUnsubscribeToken(oneClick.searchParams.get("t")), "ape@a-ok.ai");
  } finally {
    if (previous === undefined) delete process.env.NEWSLETTER_SECRET;
    else process.env.NEWSLETTER_SECRET = previous;
  }
});

test("a store error is logged without the address that ioredis attaches to it", () => {
  // The shape ioredis gives a Redis reply error: the command and its arguments ride along.
  const replyError = Object.assign(new Error("WRONGTYPE Operation against a key holding the wrong kind of value"), {
    name: "ReplyError",
    command: { name: "hgetall", args: ["newsletter:contact:ape@example.com"] },
  });
  const logged = describeErrorForLog(replyError);
  assert.equal(logged, "ReplyError: WRONGTYPE Operation against a key holding the wrong kind of value");
  assert.ok(!logged.includes("example.com"));
  // An address in the message itself is blanked too.
  assert.equal(
    describeErrorForLog(new Error("ERR bad key newsletter:contact:ape+drops@a-ok.ai")),
    "Error: ERR bad key newsletter:contact:[address]"
  );
  assert.equal(describeErrorForLog("ape@example.com"), "Unknown error");
});

test("the subscriber export takes its key from a header, never from the address", () => {
  const saved = process.env.NEWSLETTER_ADMIN_TOKEN;
  try {
    const url = "https://a-ok.ai/api/newsletter/export";
    delete process.env.NEWSLETTER_ADMIN_TOKEN;
    assert.equal(exportTokenMatches(new Request(url, { headers: { "X-Admin-Token": "" } })), false);

    process.env.NEWSLETTER_ADMIN_TOKEN = "right-key";
    assert.equal(exportTokenMatches(new Request(url, { headers: { "X-Admin-Token": "right-key" } })), true);
    assert.equal(exportTokenMatches(new Request(url, { headers: { "X-Admin-Token": "wrong-key" } })), false);
    assert.equal(exportTokenMatches(new Request(`${url}?token=right-key`)), false);
    assert.equal(exportTokenMatches(new Request(url)), false);
  } finally {
    if (saved === undefined) delete process.env.NEWSLETTER_ADMIN_TOKEN;
    else process.env.NEWSLETTER_ADMIN_TOKEN = saved;
  }
});
