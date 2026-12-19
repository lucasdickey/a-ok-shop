import { test } from "node:test";
import assert from "node:assert/strict";
import type Stripe from "stripe";
import { ownerAlertEmail, toOrder } from "@/app/lib/paid-orders";
import {
  ARCHIVE_KEY_TIMEOUT_MS,
  archiveKeyLine,
  archiveKeyOwnerLine,
  checkArchiveKey,
  type ArchiveKeyCheck,
} from "@/app/lib/archive-file";

/*
 * The shop's one read-only look at the print-files key (app/lib/archive-file.ts): the build log says
 * whether it works and when it ends, and the owner's order email warns when GitHub refuses it or it
 * ends within two weeks. None of it ever shows the key, and none of it can hold up a build.
 */

const KEY = "github_pat_NEVER_PRINT_THIS_KEY_123";
const ENV = { PRINT_FILES_GITHUB_TOKEN: KEY };
const NOW = new Date("2026-12-19T08:00:00Z");

type Call = { url: string; init?: RequestInit };

/** A fetch that answers with this status and headers, and records what it was asked. */
function answering(status: number, headers: Record<string, string> = {}, calls: Call[] = []) {
  return async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ full_name: "lucasdickey/a-ok-print-files" }), { status, headers });
  };
}

/** Every line the shop could write about a check: the build log's and the owner's email's. */
function allLines(check: ArchiveKeyCheck): string[] {
  return [archiveKeyLine(check, NOW, ENV), archiveKeyOwnerLine(check, NOW) ?? ""];
}

test("a working key: the build line gives its end date and how far away it is", async () => {
  const calls: Call[] = [];
  const check = await checkArchiveKey(ENV, {
    fetch: answering(200, { "GitHub-Authentication-Token-Expiration": "2027-01-13 14:02:33 UTC" }, calls),
  });
  assert.equal(check.kind, "works");
  assert.equal(
    archiveKeyLine(check, NOW, ENV),
    "Print-files key (PRINT_FILES_GITHUB_TOKEN): works, ends 13 January 2027 at 14:02 UTC (in 25 days)."
  );

  // One read-only GET of the archive's top-level file list (needs "read contents", as the shop's routes do), and nothing else.
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.github.com/repos/lucasdickey/a-ok-print-files/contents");
  assert.equal(calls[0].init?.method, "GET");
  assert.equal(calls[0].init?.body, undefined);
  assert.equal((calls[0].init?.headers as Record<string, string>).Authorization, `Bearer ${KEY}`);
  assert.ok(calls[0].init?.signal, "the request has a time limit");
});

test("the archive named in PRINT_FILES_REPO is the one checked", async () => {
  const calls: Call[] = [];
  await checkArchiveKey({ ...ENV, PRINT_FILES_REPO: " someone/other-archive " }, { fetch: answering(200, {}, calls) });
  assert.equal(calls[0].url, "https://api.github.com/repos/someone/other-archive/contents");
});

test("GitHub's end date with an offset is read in UTC", async () => {
  const check = await checkArchiveKey(ENV, {
    fetch: answering(200, { "github-authentication-token-expiration": "2027-03-01 16:00:00 -0800" }),
  });
  assert.deepEqual(check, { kind: "works", ends: new Date("2027-03-02T00:00:00Z") });
});

test("a working key with no end date says so", async () => {
  const check = await checkArchiveKey(ENV, { fetch: answering(200) });
  assert.deepEqual(check, { kind: "works", ends: "never" });
  assert.equal(archiveKeyLine(check, NOW, ENV), "Print-files key (PRINT_FILES_GITHUB_TOKEN): works, no end date.");
  assert.equal(archiveKeyOwnerLine(check, NOW), null);
});

test("an end date GitHub wrote some other way is called unreadable, not missing, and never echoed", async () => {
  const check = await checkArchiveKey(ENV, {
    fetch: answering(200, { "github-authentication-token-expiration": `soon <b>${KEY}</b>` }),
  });
  assert.deepEqual(check, { kind: "works", ends: "unreadable" });
  assert.match(archiveKeyLine(check, NOW, ENV), /works; GitHub's end date for it couldn't be read\.$/);
  for (const line of allLines(check)) assert.ok(!line.includes(KEY) && !line.includes("soon"), line);
});

test("a refused key: the build line gives GitHub's status and what it means", async () => {
  const wrong = await checkArchiveKey(ENV, { fetch: answering(401) });
  assert.deepEqual(wrong, { kind: "refused", status: 401 });
  assert.equal(
    archiveKeyLine(wrong, NOW, ENV),
    "Print-files key (PRINT_FILES_GITHUB_TOKEN): GitHub refused it (401): the key is wrong, revoked or has ended. Until that's fixed, Printful can't fetch print files and buyers' downloads fail."
  );

  for (const status of [403, 404]) {
    const blind = await checkArchiveKey(ENV, { fetch: answering(status) });
    assert.deepEqual(blind, { kind: "refused", status });
    assert.match(archiveKeyLine(blind, NOW, ENV), new RegExp(`GitHub refused it \\(${status}\\): the key can't read lucasdickey/a-ok-print-files \\(check PRINT_FILES_REPO`));
  }
});

test("GitHub busy, rate-limited or down is not a refusal of the key, and the owner isn't told to renew it", async () => {
  const busy = [
    answering(500),
    answering(503),
    answering(429, { "retry-after": "60" }),
    answering(403, { "x-ratelimit-remaining": "0" }),
    answering(403, { "retry-after": "30" }),
  ];
  for (const fetch of busy) {
    const check = await checkArchiveKey(ENV, { fetch });
    assert.equal(check.kind, "no-answer", JSON.stringify(check));
    assert.match(archiveKeyLine(check, NOW, ENV), /: couldn't check, GitHub was busy or down \(\d+\)\.$/);
    assert.equal(archiveKeyOwnerLine(check, NOW, ENV), null);
  }
});

test("with print files served from PRINTFUL_FILE_BASE_URL, only downloads are said to depend on the key", () => {
  const env = { ...ENV, PRINTFUL_FILE_BASE_URL: "https://files.example/print" };
  const refused: ArchiveKeyCheck = { kind: "refused", status: 401 };
  assert.match(archiveKeyLine(refused, NOW, env), /Until that's fixed, buyers' downloads fail\.$/);
  assert.doesNotMatch(archiveKeyOwnerLine(refused, NOW, env) ?? "", /Printful/);
});

test("no key set: nothing is asked of GitHub", async () => {
  const calls: Call[] = [];
  for (const env of [{}, { PRINT_FILES_GITHUB_TOKEN: "  " }]) {
    const check = await checkArchiveKey(env, { fetch: answering(200, {}, calls) });
    assert.deepEqual(check, { kind: "unset" });
    assert.equal(archiveKeyLine(check, NOW, env), "Print-files key (PRINT_FILES_GITHUB_TOKEN): not set, so nothing was checked.");
    assert.equal(archiveKeyOwnerLine(check, NOW), null, "the email's other lines already name an unset key");
  }
  assert.equal(calls.length, 0);
});

test("GitHub not answering in time ends the check, even when the fetch ignores its time limit", async () => {
  const hangs = () => new Promise<Response>(() => {});
  const started = Date.now();
  const check = await checkArchiveKey(ENV, { fetch: hangs, timeoutMs: 50 });
  assert.ok(Date.now() - started < 2_000, "the check stopped waiting");
  assert.deepEqual(check, { kind: "no-answer", why: "timed-out" });
  assert.equal(
    archiveKeyLine(check, NOW, ENV),
    `Print-files key (PRINT_FILES_GITHUB_TOKEN): couldn't check, GitHub didn't answer within ${ARCHIVE_KEY_TIMEOUT_MS / 1000} seconds.`
  );
  assert.equal(archiveKeyOwnerLine(check, NOW), null, "no answer says nothing about the key");

  // A fetch that honours its signal, as the real one does, ends the same way.
  const honours = (_url: string, init?: RequestInit) =>
    new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)));
  assert.deepEqual(await checkArchiveKey(ENV, { fetch: honours, timeoutMs: 50 }), { kind: "no-answer", why: "timed-out" });
});

test("the time limit is a few seconds, so a build never waits long", () => {
  assert.ok(ARCHIVE_KEY_TIMEOUT_MS <= 10_000);
});

test("a network error never throws, and its text, even holding the key, is never shown", async () => {
  const fails = async () => {
    throw new Error(`connect ECONNREFUSED: Authorization: Bearer ${KEY}`);
  };
  const check = await checkArchiveKey(ENV, { fetch: fails });
  assert.deepEqual(check, { kind: "no-answer", why: "unreachable" });
  assert.equal(archiveKeyLine(check, NOW, ENV), "Print-files key (PRINT_FILES_GITHUB_TOKEN): couldn't check, GitHub couldn't be reached.");
  for (const line of allLines(check)) assert.ok(!line.includes(KEY) && !line.includes("ECONNREFUSED"), line);
});

test("no line about any check ever holds the key", async () => {
  const checks = [
    await checkArchiveKey(ENV, { fetch: answering(200, { "github-authentication-token-expiration": "2026-12-20 08:00:00 UTC" }) }),
    await checkArchiveKey(ENV, { fetch: answering(200) }),
    await checkArchiveKey(ENV, { fetch: answering(401) }),
    await checkArchiveKey(ENV, { fetch: answering(404) }),
    await checkArchiveKey(ENV, { fetch: () => new Promise<Response>(() => {}), timeoutMs: 20 }),
  ];
  for (const check of checks) {
    assert.ok(!JSON.stringify(check).includes(KEY), "the result itself holds no key");
    for (const line of allLines(check)) assert.ok(!line.includes(KEY) && !line.includes("NEVER_PRINT"), line);
  }
});

test("the owner's email warns when the key ends within two weeks or GitHub refuses it, and not otherwise", () => {
  const endsIn = (days: number): ArchiveKeyCheck => ({ kind: "works", ends: new Date(NOW.getTime() + days * 24 * 60 * 60 * 1000) });

  assert.equal(archiveKeyOwnerLine(endsIn(14.5), NOW), null);
  assert.equal(archiveKeyOwnerLine(endsIn(25), NOW), null);
  assert.equal(
    archiveKeyOwnerLine(endsIn(13.5), NOW),
    "PRINT-FILES KEY ENDS 1 January 2027 at 20:00 UTC (in 13 days): after that Printful can't fetch print files and buyers' downloads fail. Renew it on GitHub (Settings, Developer settings, Fine-grained tokens), put the new key in Vercel's PRINT_FILES_GITHUB_TOKEN, then redeploy."
  );
  assert.match(archiveKeyOwnerLine(endsIn(0.5), NOW) ?? "", /\(in less than a day\)/);
  assert.match(archiveKeyOwnerLine(endsIn(-1), NOW) ?? "", /\(already past\)/);

  assert.match(archiveKeyOwnerLine({ kind: "refused", status: 401 }, NOW, ENV) ?? "", /^PRINT-FILES KEY REFUSED: GitHub refused the shop's key \(401\).*Renew it on GitHub/);
  // A key that can't see the archive usually means the wrong archive or access, not an old key.
  const blind = archiveKeyOwnerLine({ kind: "refused", status: 404 }, NOW, ENV) ?? "";
  assert.match(blind, /Check PRINT_FILES_REPO in Vercel and that the key is allowed to read lucasdickey\/a-ok-print-files\.$/);
  assert.doesNotMatch(blind, /Renew/);
});

test("the owner's order email carries the warning, and only when there is one", () => {
  const session = {
    id: "cs_test_archive_key",
    created: 1765180800,
    livemode: false,
    payment_intent: "pi_test_archive_key",
    metadata: { source: "a-ok-shop-catalog" },
    customer_details: { name: "Ada Buyer", email: "ada@example.com", phone: "" },
    collected_information: {
      shipping_details: { name: "Ada Buyer", address: { line1: "1 Main St", line2: null, city: "Portland", state: "OR", postal_code: "97201", country: "US" } },
    },
    amount_subtotal: 3000,
    amount_total: 3999,
    total_details: { amount_shipping: 999, amount_tax: 0 },
  } as unknown as Stripe.Checkout.Session;
  const email = (archiveKey?: ArchiveKeyCheck) =>
    ownerAlertEmail(toOrder(session, []), { status: "nothing-to-ship" }, NOW, NOW, archiveKey);

  const refused = email({ kind: "refused", status: 401 });
  assert.match(refused.text, /PRINT-FILES KEY REFUSED/);
  assert.match(refused.html, /PRINT-FILES KEY REFUSED/);
  assert.match(email({ kind: "works", ends: new Date("2026-12-25T00:00:00Z") }).text, /PRINT-FILES KEY ENDS 25 December 2026/);

  for (const quiet of [undefined, { kind: "works", ends: "never" } as const, { kind: "unset" } as const]) {
    assert.doesNotMatch(email(quiet).text, /PRINT-FILES KEY/);
  }
});

test("a response whose body never finishes cancelling still ends within the time limit", async () => {
  const stuckBody = async () => {
    const body = new ReadableStream({ cancel: () => new Promise<void>(() => {}) });
    return new Response(body, { status: 200 });
  };
  const started = Date.now();
  assert.deepEqual(await checkArchiveKey(ENV, { fetch: stuckBody, timeoutMs: 50 }), { kind: "no-answer", why: "timed-out" });
  assert.ok(Date.now() - started < 2_000);
});

test("GitHub's end date is read in its other written forms too", async () => {
  for (const [header, iso] of [
    ["2027-01-13T14:02:33Z", "2027-01-13T14:02:33Z"],
    ["2027-01-13 15:02:33 +01:00", "2027-01-13T14:02:33Z"],
  ]) {
    const check = await checkArchiveKey(ENV, { fetch: answering(200, { "github-authentication-token-expiration": header }) });
    assert.deepEqual(check, { kind: "works", ends: new Date(iso) }, header);
  }
});
