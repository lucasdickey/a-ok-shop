// The agent purchase's two error logs that used to print the raw error: reading a saved order
// (getOrder) and parsing the Authorization: Payment header. A JSON error quotes the text it
// couldn't read, which here can hold the buyer's email, so both go through errorForLog.
import { mock, test } from "node:test";
import assert from "node:assert/strict";

const EMAIL = "jane.buyer@example.com";
// What a log must not hold: the email, or the parts a JSON error quotes.
const PARTS = [EMAIL, "jane.buyer", "example.com"];

/** Broken JSON whose error quotes part of the email, as checked here, so the tests mean something. */
const SAVED_ORDER = `{"orderId":"mpp_1","email":${EMAIL}}`;
const CREDENTIAL = `{"payload":{"spt":"spt_1"},"email":${EMAIL}}`;
for (const text of [SAVED_ORDER, CREDENTIAL]) {
  assert.throws(() => JSON.parse(text), (error: Error) => error.message.includes("jane.buyer"));
}

function assertNoEmail(logs: string) {
  for (const part of PARTS) assert.ok(!logs.includes(part), `logs must not contain "${part}":\n${logs}`);
}

// @types/node 20 doesn't describe mock.module yet (Node 22.3+, --experimental-test-module-mocks).
const mockModule = (mock as unknown as {
  module: (specifier: string, options: { defaultExport?: unknown }) => void;
}).module.bind(mock);

// Redis stand-in: the saved order comes back damaged, so it isn't valid JSON.
class BrokenRedis {
  async get() {
    return SAVED_ORDER;
  }
}
mockModule("ioredis", { defaultExport: BrokenRedis });

/** Everything written by console.log/info/warn/error/debug while `fn` runs. */
async function captureLogs(fn: () => Promise<unknown> | unknown): Promise<string> {
  const lines: string[] = [];
  const methods = ["log", "info", "warn", "error", "debug"] as const;
  const saved = methods.map((method) => console[method]);
  for (const method of methods) {
    console[method] = (...args: unknown[]) => {
      lines.push(args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg) ?? String(arg))).join(" "));
    };
  }
  try {
    await fn();
  } finally {
    methods.forEach((method, i) => (console[method] = saved[i]));
  }
  return lines.join("\n");
}

test("a saved order that can't be read is logged without the buyer's email", async () => {
  process.env.REDIS_URL = "redis://stand-in";
  const { getOrder } = await import("@/app/lib/mpp-order-store");
  let order: unknown = "not called";
  const logs = await captureLogs(async () => {
    order = await getOrder("mpp_1");
  });
  assert.equal(order, null, "the purchase then relies on Stripe's own repeat check");
  assert.match(logs, /Error reading order: mpp_1 SyntaxError: Unexpected token 'j', \[text\] is not valid JSON/);
  assertNoEmail(logs);
});

test("a payment header that isn't valid JSON is logged without the buyer's email", async () => {
  const { parsePaymentAuthorization } = await import("@/app/lib/mpp-payment-verifier");
  const header = `Payment ${Buffer.from(CREDENTIAL).toString("base64url")}`;
  let parsed: unknown;
  const logs = await captureLogs(() => {
    parsed = parsePaymentAuthorization(header);
  });
  assert.deepEqual(parsed, { method: "unknown" });
  assert.match(logs, /Error parsing Authorization header: SyntaxError: Unexpected token 'j', \[text\] is not valid JSON/);
  assertNoEmail(logs);
});

test("errorForLog replaces the text a JSON error quotes, short or cut", async () => {
  const { errorForLog } = await import("@/app/lib/log-safe");
  for (const text of [`{"e":jo@ex.io}`, `"${EMAIL}"x`, `[${EMAIL}]`, SAVED_ORDER]) {
    let thrown: unknown;
    try {
      JSON.parse(text);
    } catch (error) {
      thrown = error;
    }
    const logged = errorForLog(thrown);
    assert.ok(!logged.includes("jo@ex") && !logged.includes("jane.buyer") && !logged.includes("example.com"), logged);
    assert.match(logged, /^SyntaxError: /);
  }
  // Other errors keep their text.
  assert.match(errorForLog(new Error("Redis timeout after 5s")), /^Error: Redis timeout after 5s/);
});
