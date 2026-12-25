import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { checkResendKey, resendKeyLine, RESEND_KEY_TIMEOUT_MS, type ResendKeyCheck } from "@/app/lib/resend-key";

/*
 * The build log's line on whether Resend accepts the shop's key (app/lib/resend-key.ts): one read-only
 * request, never an email, never the key or an address in the log, and never a build held up.
 */

const KEY = "re_NEVER_PRINT_THIS_KEY_123";
const ENV = { RESEND_API_KEY: KEY, ORDER_NOTIFICATION_EMAIL: "private.owner@example.com" };

type Call = { url: string; init?: RequestInit };

/** A Resend that answers with this status and body, and records what it was asked. */
function answering(status: number, body: unknown = {}, calls: Call[] = []) {
  return async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  };
}

const lineFor = async (status: number, body?: unknown) => resendKeyLine(await checkResendKey(ENV, { fetch: answering(status, body) }), ENV);

test("asks once, with a read-only request that can't send an email", async () => {
  const calls: Call[] = [];
  await checkResendKey(ENV, { fetch: answering(200, { data: [] }, calls) });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.resend.com/domains");
  assert.equal(calls[0].init?.method, "GET");
  assert.equal(calls[0].init?.body, undefined);
  const headers = new Headers(calls[0].init?.headers);
  assert.equal(headers.get("Authorization"), `Bearer ${KEY}`);
  assert.ok(headers.get("User-Agent"), "Resend turns away a request without one");
  assert.ok(calls[0].init?.signal, "the request has a time limit");
});

test("a working key is accepted, with full access or only sending", async () => {
  assert.match(await lineFor(200, { data: [{ name: "a-ok.ai" }] }), /: ACCEPTED by Resend \(full access\)\./);
  const sendingOnly = { statusCode: 401, name: "restricted_api_key", message: "This API key is restricted to only send emails." };
  assert.match(await lineFor(401, sendingOnly), /: ACCEPTED by Resend \(may only send\)\./);
});

test("a wrong, deleted, inactive or suspended key is refused", async () => {
  const refusals: Array<[number, string, string]> = [
    [400, "validation_error", "API key is invalid"],
    [401, "validation_error", "API key is invalid"],
    [403, "validation_error", "API key is invalid"],
    [403, "invalid_api_key", "API key is invalid"],
    [401, "missing_api_key", "Missing API Key"],
    [403, "restricted_api_key", "API key is not active"],
    [403, "suspended_api_key", "This API key is suspended"],
  ];
  for (const [status, name, message] of refusals) {
    assert.match(await lineFor(status, { statusCode: status, name, message }), new RegExp(`: REFUSED by Resend \\(${status}\\)\\.`), `${status} ${name}`);
  }
});

test("an answer that isn't about the key is neither accepted nor refused", async () => {
  const others: Array<[number, unknown]> = [
    [429, { name: "rate_limit_exceeded", message: "Too many requests." }],
    [500, { name: "application_error", message: "An unexpected error occurred." }],
    [503, "<html>down</html>"],
    [403, "error code: 1010"],
    [401, ""],
    [400, { name: "validation_error", message: "Something else is wrong" }],
    [404, "null"],
  ];
  for (const [status, body] of others) {
    assert.match(await lineFor(status, body), new RegExp(`: couldn't tell, Resend's answer \\(${status}\\) wasn't about the key\\.`), `${status}`);
  }
});

test("Resend being slow or out of reach never throws and never holds up the build", async () => {
  // As the real fetch does: it ends when its signal does.
  const slow = (_url: string, init?: RequestInit) =>
    new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)));
  const held = setTimeout(() => {}, 10_000);
  const timedOut = await checkResendKey(ENV, { fetch: slow, timeoutMs: 20 });
  clearTimeout(held);
  assert.deepEqual(timedOut, { kind: "no-answer", why: "timed-out" });
  assert.ok(RESEND_KEY_TIMEOUT_MS <= 5_000);
  assert.match(resendKeyLine(timedOut, ENV), /: couldn't tell, Resend didn't answer within 5 seconds\./);

  const unreachable = await checkResendKey(ENV, { fetch: async () => { throw new Error(`no route for ${KEY}`); } });
  assert.match(resendKeyLine(unreachable, ENV), /: couldn't tell, Resend couldn't be reached\./);
});

test("with no key, nothing is asked", async () => {
  const calls: Call[] = [];
  for (const env of [{}, { RESEND_API_KEY: "  " }]) {
    const check = await checkResendKey(env, { fetch: answering(200, {}, calls) });
    assert.equal(resendKeyLine(check, env), "Email key (RESEND_API_KEY): not set, so nothing was checked. ORDER_NOTIFICATION_EMAIL ends in @a-ok.ai: not set.");
  }
  assert.equal(calls.length, 0);
});

test("says whether the alert address ends in @a-ok.ai, and never which address", () => {
  const ends = (addresses: string) => resendKeyLine({ kind: "unset" }, { ORDER_NOTIFICATION_EMAIL: addresses }).split("@a-ok.ai: ")[1];
  assert.equal(ends("Owner@A-OK.ai"), "yes.");
  assert.equal(ends("Owner <owner@a-ok.ai>, second@a-ok.ai"), "yes.");
  assert.equal(ends("owner@example.com, owner@a-ok.ai"), "some of them.");
  assert.equal(ends("owner@example.com"), "no.");
  assert.equal(ends("owner@nota-ok.ai.example, a-ok.ai@example.com, owner@not-a-ok.ai"), "no.");
});

test("no line holds the key, an address, or anything Resend wrote", async () => {
  const told = { name: "validation_error", message: `API key is invalid: ${KEY} private.owner@example.com SECRET` };
  const checks: ResendKeyCheck[] = [
    { kind: "unset" },
    { kind: "accepted", access: "full" },
    { kind: "accepted", access: "sending only" },
    await checkResendKey(ENV, { fetch: answering(400, told) }),
    await checkResendKey(ENV, { fetch: answering(500, told.message) }),
    await checkResendKey(ENV, { fetch: async () => { throw new Error(told.message); } }),
  ];
  for (const check of checks) {
    const line = resendKeyLine(check, ENV);
    assert.doesNotMatch(line, /NEVER_PRINT|private|example\.com|SECRET/);
    assert.ok(!line.includes("\n"), "one line");
  }
});

test("the build's script prints the line and carries on", () => {
  const env: NodeJS.ProcessEnv = { ...process.env };
  // No keys, so the script asks nobody anything.
  for (const name of ["RESEND_API_KEY", "ORDER_NOTIFICATION_EMAIL", "PRINT_FILES_GITHUB_TOKEN"]) delete env[name];
  const run = spawnSync(process.execPath, ["--no-warnings", "--import", "./scripts/test/register.mjs", "scripts/automatic-orders-line.ts"], { env, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout.match(/^Email key \(RESEND_API_KEY\): not set, so nothing was checked\./gm)?.length, 1, run.stdout);
});
