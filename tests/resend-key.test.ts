import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { checkResendKey, resendKeyLine, RESEND_ANSWER_MAX_BYTES, RESEND_KEY_TIMEOUT_MS, type ResendKeyCheck } from "@/app/lib/resend-key";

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

/** The real fetch, sent to a server on this machine in Resend's place. */
async function withServer(listener: RequestListener, run: (fetchThere: (url: string, init?: RequestInit) => Promise<Response>) => Promise<void>) {
  const server = createServer(listener);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await run((url, init) => fetch(`http://127.0.0.1:${port}${new URL(url).pathname}`, init));
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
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

test("the key goes exactly as set, as the shop's emails send it", async () => {
  // A non-breaking space is a character a header can carry, and Resend sees it.
  for (const key of [KEY, ` ${KEY}`, `${KEY} `, `${KEY}\n`, `\u00a0${KEY}`, `${KEY}\u00a0`]) {
    const calls: Call[] = [];
    await checkResendKey({ ...ENV, RESEND_API_KEY: key }, { fetch: answering(200, { data: [] }, calls) });
    const asEmailsDo = new Request("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${key}` } });
    assert.equal(new Headers(calls[0].init?.headers).get("Authorization"), asEmailsDo.headers.get("Authorization"), JSON.stringify(key));
  }
});

test("a key that no request can carry is called unusable, without asking Resend or showing the key", async () => {
  for (const key of [`\n${KEY}`, `\ufeff${KEY}`, `${KEY}\ufeff`, `re_NEVER\n_PRINT`, `re_NEVER\u200b_PRINT`, `re_NEVER\x01_PRINT`, `${KEY}\x7f`]) {
    const env = { ...ENV, RESEND_API_KEY: key };
    // The emails can't send it either: the same header, and nothing reaches the server.
    let reached = 0;
    await withServer(
      (_request, response) => {
        reached++;
        response.end();
      },
      async (fetchThere) => {
        await assert.rejects(fetchThere("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${key}` }, body: "{}" }));
      }
    );
    assert.equal(reached, 0);
    const calls: Call[] = [];
    const check = await checkResendKey(env, { fetch: answering(200, { data: [] }, calls) });
    assert.deepEqual(check, { kind: "unsendable" }, JSON.stringify(key));
    assert.equal(calls.length, 0);
    const line = resendKeyLine(check, env);
    assert.match(line, /: UNUSABLE, it holds a character that no request can carry, .* so no email can be sent with it\. /);
    assert.doesNotMatch(line, /ACCEPTED|NEVER|PRINT|\n/);
  }
});

test("a successful answer that isn't the list of domains accepts nothing", async () => {
  for (const body of ["<html>Back soon</html>", "", "null", "[]", "{}", { data: null }, { data: "a-ok.ai" }, { message: "ok" }]) {
    assert.match(await lineFor(200, body), /: couldn't tell, Resend's answer \(200\) wasn't about the key\./, JSON.stringify(body));
  }
  const empty = await checkResendKey(ENV, { fetch: async () => new Response(null, { status: 204 }) });
  assert.deepEqual(empty, { kind: "no-answer", why: 204 });
});

test("a redirect isn't followed, even to an answer that looks right", async () => {
  const asked: string[] = [];
  await withServer(
    (request, response) => {
      asked.push(request.url ?? "");
      if (request.url === "/domains") response.writeHead(302, { Location: "/elsewhere" }).end();
      else response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ data: [] }));
    },
    async (fetchThere) => {
      assert.deepEqual(await checkResendKey(ENV, { fetch: fetchThere }), { kind: "no-answer", why: 302 });
    }
  );
  assert.deepEqual(asked, ["/domains"]);
});

test("an endless answer is dropped at the size limit, whatever its status", async () => {
  for (const status of [200, 500]) {
    let given = 0;
    const endless = async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            given += 64 * 1024;
            controller.enqueue(new Uint8Array(64 * 1024).fill(32));
          },
        }),
        { status }
      );
    assert.deepEqual(await checkResendKey(ENV, { fetch: endless }), { kind: "no-answer", why: status });
    assert.ok(given <= RESEND_ANSWER_MAX_BYTES + 3 * 64 * 1024, `${given} bytes were made`);
  }
});

test("a long list of domains is still read, in whatever pieces it comes", async () => {
  const list = JSON.stringify({ object: "list", data: Array.from({ length: 100 }, (_, i) => ({ id: `${i}`, name: `d\u00e9${i}.example` })) });
  await withServer(
    (_request, response) => {
      const bytes = Buffer.from(list);
      response.writeHead(200, { "Content-Type": "application/json" });
      for (let at = 0; at < bytes.length; at += 7) response.write(bytes.subarray(at, at + 7));
      response.end();
    },
    async (fetchThere) => {
      assert.deepEqual(await checkResendKey(ENV, { fetch: fetchThere }), { kind: "accepted", access: "full" });
    }
  );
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
    { kind: "unsendable" },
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

test("the build's script never shows a key that no request can carry", () => {
  // Such a key is never sent, so this asks nobody anything either.
  const env: NodeJS.ProcessEnv = { ...process.env, RESEND_API_KEY: `\n${KEY}`, ORDER_NOTIFICATION_EMAIL: ENV.ORDER_NOTIFICATION_EMAIL };
  delete env.PRINT_FILES_GITHUB_TOKEN;
  const run = spawnSync(process.execPath, ["--no-warnings", "--import", "./scripts/test/register.mjs", "scripts/automatic-orders-line.ts"], { env, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /^Email key \(RESEND_API_KEY\): UNUSABLE, /m);
  assert.doesNotMatch(run.stdout + run.stderr, /NEVER_PRINT|private\.owner/);
});
