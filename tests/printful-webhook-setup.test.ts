import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { ensureShippedWebhook, shopWebhookUrl, SHIPPED_EVENT } from "../app/lib/printful-webhook-setup";
import { GET as setupGet, POST as setupPost } from "../app/api/printful/webhook/setup/route";

const SECRET = "s3cret+0123456789abcdef0123456789abcdef";
const SETTINGS = { token: "test-printful-token", siteUrl: "https://a-ok.ai" };
const SHOP_URL = shopWebhookUrl("https://a-ok.ai", SECRET);
const ADDRESS = "https://a-ok.ai/api/printful/webhook";

type Call = { method: string; url: string; headers: Record<string, string>; body?: unknown };

/** A stand-in for Printful's /webhooks: holds one address and its events, like v1 does. */
function fakePrintful(start: { url: string | null; types: string[] }, options: { keep?: boolean; status?: number; message?: string } = {}) {
  const state = { ...start };
  const calls: Call[] = [];
  const fetchImpl = async (url: string, init: RequestInit) => {
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method: String(init.method), url, headers: init.headers as Record<string, string>, body });
    if (options.status) {
      return new Response(JSON.stringify({ code: options.status, error: { message: options.message ?? "" } }), { status: options.status });
    }
    if (init.method === "POST" && options.keep !== false) Object.assign(state, body);
    return new Response(JSON.stringify({ code: 200, result: { url: state.url, types: state.types, params: [] } }), { status: 200 });
  };
  return { state, calls, fetchImpl };
}

describe("ensureShippedWebhook", () => {
  it("asks nothing of Printful without a token or a long enough secret", async () => {
    const printful = fakePrintful({ url: null, types: [] });
    assert.equal((await ensureShippedWebhook({ siteUrl: "https://a-ok.ai" }, SECRET, printful.fetchImpl)).status, "not-configured");
    assert.equal((await ensureShippedWebhook(SETTINGS, undefined, printful.fetchImpl)).status, "not-configured");
    assert.equal((await ensureShippedWebhook(SETTINGS, "short", printful.fetchImpl)).status, "not-configured");
    assert.equal((await ensureShippedWebhook({ ...SETTINGS, siteUrl: "http://a-ok.ai" }, SECRET, printful.fetchImpl)).status, "not-configured");
    assert.equal(printful.calls.length, 0);
  });

  it("registers the shop's address for shipped packages and reads it back", async () => {
    const printful = fakePrintful({ url: null, types: [] });
    const result = await ensureShippedWebhook(SETTINGS, SECRET, printful.fetchImpl);
    assert.deepEqual(result, { status: "registered", address: ADDRESS, events: [SHIPPED_EVENT] });
    assert.deepEqual(printful.calls.map((call) => call.method), ["GET", "POST", "GET"]);
    assert.equal(printful.calls[0].url, "https://api.printful.com/webhooks");
    assert.equal(printful.calls[0].headers.Authorization, "Bearer test-printful-token");
    assert.equal(printful.calls[0].headers["X-PF-Store-Id"], undefined);
    assert.deepEqual(printful.calls[1].body, { url: SHOP_URL, types: [SHIPPED_EVENT] });
    assert.equal(printful.state.url, `${ADDRESS}?token=${encodeURIComponent(SECRET)}`);
    assert.doesNotMatch(JSON.stringify(result), /s3cret/);
  });

  it("sends the store id when one is set", async () => {
    const printful = fakePrintful({ url: null, types: [] });
    await ensureShippedWebhook({ ...SETTINGS, storeId: "12345" }, SECRET, printful.fetchImpl);
    assert.ok(printful.calls.every((call) => call.headers["X-PF-Store-Id"] === "12345"));
  });

  it("changes nothing when Printful already sends shipped packages to the shop", async () => {
    const printful = fakePrintful({ url: SHOP_URL, types: ["order_updated", SHIPPED_EVENT] });
    const result = await ensureShippedWebhook(SETTINGS, SECRET, printful.fetchImpl);
    assert.deepEqual(result, { status: "already", address: ADDRESS, events: ["order_updated", SHIPPED_EVENT] });
    assert.deepEqual(printful.calls.map((call) => call.method), ["GET"]);
  });

  it("updates an old secret on the shop's address, keeping its other events", async () => {
    const printful = fakePrintful({ url: `${ADDRESS}?token=old-secret-0123456789abcdef0123456789`, types: ["order_failed"] });
    const result = await ensureShippedWebhook(SETTINGS, SECRET, printful.fetchImpl);
    assert.equal(result.status, "registered");
    assert.deepEqual(printful.calls[1].body, { url: SHOP_URL, types: ["order_failed", SHIPPED_EVENT] });
  });

  it("leaves another address alone", async () => {
    const printful = fakePrintful({ url: "https://other.example/hook", types: ["order_created"] });
    const result = await ensureShippedWebhook(SETTINGS, SECRET, printful.fetchImpl);
    assert.deepEqual(result, { status: "other-address", events: ["order_created"] });
    assert.deepEqual(printful.calls.map((call) => call.method), ["GET"]);
    assert.doesNotMatch(JSON.stringify(result), /other\.example/);
  });

  it("reports Printful's refusal in the shop's own words, keeping Printful's text, masked, for the log", async () => {
    const printful = fakePrintful({ url: null, types: [] }, { status: 401, message: `Token lacks the webhooks scope for ${SHOP_URL}` });
    const result = await ensureShippedWebhook(SETTINGS, SECRET, printful.fetchImpl);
    assert.equal(result.status, "error");
    if (result.status !== "error") return;
    assert.equal(result.reason, "Printful refused the request (HTTP 401)");
    assert.match(result.detail, /401: .*Token lacks the webhooks scope/);
    assert.doesNotMatch(JSON.stringify(result), /s3cret/);
  });

  // The separate check's probes 1 to 3: an OK answer that doesn't read clearly writes nothing.
  for (const [name, body] of [
    ["a null result", JSON.stringify({ code: 200, result: null })],
    ["an HTML page", "<html>maintenance</html>"],
    ["another shape, while another address is set", JSON.stringify({ data: { default_url: "https://other.example/hook", events: [] } })],
    ["an empty body", ""],
    ["a result without its url", JSON.stringify({ code: 200, result: { types: [] } })],
    ["a url that isn't text", JSON.stringify({ code: 200, result: { url: 5, types: [] } })],
    ["events that aren't a list", JSON.stringify({ code: 200, result: { url: null, types: "package_shipped" } })],
  ]) {
    it(`changes nothing when Printful answers OK with ${name}`, async () => {
      const calls: string[] = [];
      const result = await ensureShippedWebhook(SETTINGS, SECRET, async (_url, init) => {
        calls.push(String(init.method));
        return new Response(body, { status: 200 });
      });
      assert.equal(result.status, "error");
      if (result.status === "error") assert.equal(result.reason, "Printful's answer couldn't be read, so nothing was changed");
      assert.deepEqual(calls, ["GET"]);
    });
  }

  it("says so when the read-back after a change can't be read", async () => {
    const calls: string[] = [];
    const result = await ensureShippedWebhook(SETTINGS, SECRET, async (_url, init) => {
      calls.push(String(init.method));
      const body = calls.length === 1 ? { code: 200, result: { url: null, types: [] } } : calls.length === 2 ? { code: 200, result: {} } : { code: 200 };
      return new Response(JSON.stringify(body), { status: 200 });
    });
    assert.equal(result.status, "error");
    if (result.status === "error") assert.equal(result.reason, "Printful answered the change, but its webhook couldn't be read back");
    assert.deepEqual(calls, ["GET", "POST", "GET"]);
  });

  // The separate check's probes 4 and 5: the key and the secret never come back, plain or encoded.
  it("masks the key and the secret in Printful's text", async () => {
    const token = "tok-SECRET+KEY/123";
    const message = `bad token ${token} or ${encodeURIComponent(token)}; url ...token=${SECRET} and ${encodeURIComponent(SECRET)}`;
    const printful = fakePrintful({ url: null, types: [] }, { status: 400, message });
    const result = await ensureShippedWebhook({ ...SETTINGS, token }, SECRET, printful.fetchImpl);
    assert.equal(result.status, "error");
    if (result.status !== "error") return;
    assert.equal(result.reason, "Printful refused the request (HTTP 400)");
    assert.match(result.detail, /bad token <key> or <key>; url \.\.\.token=<secret> and <secret>/);
    const text = JSON.stringify(result);
    for (const value of [token, encodeURIComponent(token), SECRET, encodeURIComponent(SECRET)]) assert.ok(!text.includes(value), value);
  });

  it("finds the one store of an account-wide key, and uses it for every call", async () => {
    const printful = fakePrintful({ url: null, types: [] });
    const refusal = "This endpoint requires `store_id`!";
    const seen: string[] = [];
    const result = await ensureShippedWebhook({ ...SETTINGS, token: "account-key-setup" }, SECRET, async (url, init) => {
      const store = (init.headers as Record<string, string>)["X-PF-Store-Id"];
      seen.push(`${init.method} ${new URL(url).pathname} ${store ?? "-"}`);
      if (url.endsWith("/stores")) return new Response(JSON.stringify({ code: 200, result: [{ id: 9001, name: "A-OK" }] }), { status: 200 });
      if (!store) return new Response(JSON.stringify({ code: 400, result: refusal, error: { message: refusal } }), { status: 400 });
      return printful.fetchImpl(url, init);
    });
    assert.deepEqual(result, { status: "registered", address: ADDRESS, events: [SHIPPED_EVENT] });
    assert.deepEqual(seen, ["GET /webhooks -", "GET /stores -", "GET /webhooks 9001", "POST /webhooks 9001", "GET /webhooks 9001"]);
  });

  it("changes nothing when an account-wide key reaches no store or several", async () => {
    for (const [token, stores] of [["account-key-no-store", []], ["account-key-stores", [{ id: 1 }, { id: 2 }]]] as const) {
      const methods: string[] = [];
      const result = await ensureShippedWebhook({ ...SETTINGS, token }, SECRET, async (url, init) => {
        methods.push(`${init.method} ${new URL(url).pathname}`);
        if (url.endsWith("/stores")) return new Response(JSON.stringify({ code: 200, result: stores }), { status: 200 });
        return new Response(JSON.stringify({ code: 400, error: { message: "This endpoint requires `store_id`!" } }), { status: 400 });
      });
      assert.equal(result.status, "error");
      if (result.status === "error") {
        assert.equal(result.reason, "The shop couldn't tell which Printful store to use");
        assert.match(result.detail, /PRINTFUL_STORE_ID/);
      }
      assert.deepEqual(methods, ["GET /webhooks", "GET /stores"]);
    }
  });

  it("says so when Printful doesn't keep the change", async () => {
    const printful = fakePrintful({ url: null, types: [] }, { keep: false });
    assert.equal((await ensureShippedWebhook(SETTINGS, SECRET, printful.fetchImpl)).status, "error");
  });

  it("reports Printful not answering", async () => {
    const result = await ensureShippedWebhook(SETTINGS, SECRET, async () => {
      throw new Error("network down");
    });
    assert.equal(result.status, "error");
  });
});

describe("/api/printful/webhook/setup", () => {
  const KEYS = ["PRINTFUL_API_TOKEN", "PRINTFUL_WEBHOOK_SECRET", "PRINTFUL_STORE_ID", "REDIS_URL"] as const;
  const saved: Partial<Record<(typeof KEYS)[number], string>> = {};
  const realFetch = globalThis.fetch;
  const realLog = { log: console.log, warn: console.warn, error: console.error };
  let logged: string[] = [];

  beforeEach(() => {
    for (const key of KEYS) saved[key] = process.env[key];
    delete process.env.REDIS_URL;
    delete process.env.PRINTFUL_STORE_ID;
    process.env.PRINTFUL_API_TOKEN = "test-printful-token";
    process.env.PRINTFUL_WEBHOOK_SECRET = SECRET;
    logged = [];
    for (const level of ["log", "warn", "error"] as const) {
      console[level] = (...args: unknown[]) => void logged.push(args.map(String).join(" "));
    }
  });

  afterEach(() => {
    for (const key of KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    globalThis.fetch = realFetch;
    Object.assign(console, realLog);
  });

  it("registers on a plain read, answers without the secret, and logs none", async () => {
    const printful = fakePrintful({ url: null, types: [] });
    globalThis.fetch = ((url: string, init: RequestInit) => printful.fetchImpl(url, init)) as typeof fetch;
    const response = await setupGet();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const text = await response.text();
    assert.deepEqual(JSON.parse(text), { status: "registered", address: ADDRESS, events: [SHIPPED_EVENT] });
    assert.doesNotMatch(text + logged.join("\n"), /s3cret/);
  });

  it("answers strangers with the shop's own reason only, and logs Printful's text with the key and secret masked", async () => {
    const message = `Invalid token test-printful-token for ${SHOP_URL}`;
    const printful = fakePrintful({ url: null, types: [] }, { status: 401, message });
    globalThis.fetch = ((url: string, init: RequestInit) => printful.fetchImpl(url, init)) as typeof fetch;
    const response = await setupGet();
    assert.equal(response.status, 502);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const text = await response.text();
    assert.deepEqual(JSON.parse(text), { status: "error", reason: "Printful refused the request (HTTP 401)" });
    assert.doesNotMatch(text, /Invalid token|test-printful-token|s3cret/);
    const log = logged.join("\n");
    assert.match(log, /Invalid token <key> for https:\/\/a-ok\.ai\/api\/printful\/webhook\?token=<secret>/);
    assert.doesNotMatch(log, /test-printful-token|s3cret/);
  });

  it("is unavailable until the secret is set", async () => {
    delete process.env.PRINTFUL_WEBHOOK_SECRET;
    globalThis.fetch = (async () => {
      throw new Error("Printful must not be called");
    }) as typeof fetch;
    assert.equal((await setupPost()).status, 503);
  });

  it("limits calls to a few per ten minutes", async () => {
    const printful = fakePrintful({ url: SHOP_URL, types: [SHIPPED_EVENT] });
    globalThis.fetch = ((url: string, init: RequestInit) => printful.fetchImpl(url, init)) as typeof fetch;
    const statuses: number[] = [];
    for (let i = 0; i < 8; i++) statuses.push((await setupPost()).status);
    assert.ok(statuses.includes(429), `expected a 429 among ${statuses.join(",")}`);
    assert.ok(printful.calls.length <= 5);
  });
});
