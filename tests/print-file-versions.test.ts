import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import Stripe from "stripe";
import { NextRequest } from "next/server";
import { findCatalogVariant, getProductByHandle } from "../app/lib/catalog";
import { teePrint } from "../app/lib/tee-print";
import { archiveFileVersion } from "../app/lib/archive-file";
import {
  printFileUrl,
  printfulSettings,
  sendToPrintful,
  signPrintFilePath,
  type FulfilmentOrder,
  type PrintfulOrderRequest,
} from "../app/lib/printful";
import { GOOD_CHARGE, paidAtStripe, standInPayment } from "./support/good-payment";

/*
 * Printful reuses a print file it already fetched from the same address. So a print mended in the archive
 * must get a new address in the next order, an unchanged one must keep its address, and an address already
 * sent must go on giving the file it was sent for, whatever is merged in the archive since.
 *
 * The real webhook and the real print-file route run here, with a made-up Stripe, Printful, Resend, Redis
 * and print-files archive: nothing leaves the test.
 */

const redisData = new Map<string, string>();

/** The few Redis commands the shop's run-once steps and locks use. */
class FakeRedis {
  async get(key: string) {
    return redisData.get(key) ?? null;
  }
  async set(key: string, value: string, ...options: unknown[]) {
    if (options.includes("NX") && redisData.has(key)) return null;
    redisData.set(key, value);
    return "OK";
  }
  async del(key: string) {
    return Number(redisData.delete(key));
  }
}

// @types/node 20 doesn't describe mock.module yet (Node 22.3+, --experimental-test-module-mocks).
const mockModule = (mock as unknown as {
  module(specifier: string, options: { defaultExport?: unknown }): void;
}).module.bind(mock);
mockModule("ioredis", { defaultExport: FakeRedis });
// Loaded now, as mock.restoreAll() undoes the stand-in above for anything loaded after the first test.
const webhook = import("../app/api/stripe/webhook/route");
const printFileRoute = import("../app/api/printful/print-file/route");

const KEY = "github_pat_made_up_print_files_key";
const WEBHOOK_SECRET = "whsec_test_versions";
const TEE = "a-ok-key-rotation-tee";
const OTHER_TEE = "a-ok-drift-tee";
const variantOf = (handle: string) => getProductByHandle(handle)!.variants.edges.find(({ node }) => node.title === "Red / M")!.node;
const fileOf = (handle: string) => teePrint(findCatalogVariant(variantOf(handle).id)!.product.printful!.files.Red)!.path;
const FILE = fileOf(TEE);
const OTHER_FILE = fileOf(OTHER_TEE);

const savedEnv = { ...process.env };
const savedFetch = globalThis.fetch;

/** The archive on GitHub: every merge, oldest first, with the art each file it changed then holds. */
let merges: Array<{ sha: string; files: Record<string, string> }>;
/** What GitHub does when asked for a file's commits. */
let commitsAnswer: "ok" | "refused" | "down" | "unreachable" | "nonsense";
let archiveCalls: URL[];
/** Orders at Printful, by external id. */
let atPrintful: Map<string, { id: number; external_id: string; status: string; request: PrintfulOrderRequest }>;
/** The next order Printful is asked to make is turned away. */
let printfulBusy: boolean;
/** What the shop asked of others, in order. */
let asked: string[];

/** Merges this art into the archive. */
function merge(files: Record<string, string>): string {
  const sha = (merges.length + 1).toString(16).padStart(40, "c");
  merges.push({ sha, files });
  return sha;
}

function archive(url: URL, init: RequestInit): Response {
  archiveCalls.push(url);
  assert.equal(init.method ?? "GET", "GET", "the archive is only read");
  assert.equal(new Headers(init.headers).get("authorization"), `Bearer ${KEY}`);
  const base = "/repos/lucasdickey/a-ok-print-files";
  if (url.pathname === `${base}/contents`) return Response.json([]); // the webhook's look at the key
  if (url.pathname === `${base}/commits`) {
    asked.push("version");
    if (commitsAnswer === "refused") return Response.json({ message: "Bad credentials" }, { status: 401 });
    if (commitsAnswer === "down") return new Response("<html>", { status: 503 });
    if (commitsAnswer === "nonsense") return Response.json([{ sha: "main" }]);
    if (commitsAnswer === "unreachable") throw new Error("connect ETIMEDOUT");
    const path = url.searchParams.get("path")!;
    return Response.json(merges.filter(({ files }) => path in files).map(({ sha }) => ({ sha })).reverse().slice(0, 1));
  }
  const path = decodeURIComponent(url.pathname.slice(`${base}/contents/`.length));
  const ref = url.searchParams.get("ref");
  const upTo = ref ? merges.findIndex(({ sha }) => sha === ref) + 1 : merges.length;
  const last = merges.slice(0, upTo).reverse().find(({ files }) => path in files);
  if (!last) return Response.json({ message: "Not Found" }, { status: 404 });
  return Response.json({ type: "file", download_url: `https://raw.example/${last.files[path]}` });
}

function printful(url: URL, init: RequestInit): Response {
  if (init.method === "GET") {
    asked.push("look up order");
    const found = atPrintful.get(url.pathname.slice("/orders/@".length));
    return Response.json({ result: found ?? "Not Found" }, { status: found ? 200 : 404 });
  }
  assert.equal(url.pathname, "/orders");
  asked.push("make order");
  if (printfulBusy) {
    printfulBusy = false;
    return Response.json({ error: { message: "Try later" } }, { status: 503 });
  }
  const request = JSON.parse(String(init.body)) as PrintfulOrderRequest;
  assert.ok(!atPrintful.has(request.external_id), "Printful was asked to make one order twice");
  const made = { id: 1000 + atPrintful.size, external_id: request.external_id, status: "draft", request };
  atPrintful.set(request.external_id, made);
  return Response.json({ result: made });
}

beforeEach(() => {
  Object.assign(process.env, {
    STRIPE_SECRET_KEY: "sk_test_versions",
    STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    RESEND_API_KEY: "re_test_versions",
    ORDER_NOTIFICATION_EMAIL: "owner@example.com",
    REDIS_URL: "redis://test.invalid",
    PRINTFUL_API_TOKEN: "test-printful-token",
    PRINT_FILES_GITHUB_TOKEN: KEY,
  });
  for (const name of [
    "STRIPE_WEBHOOK_SECRET_1",
    "STRIPE_WEBHOOK_SECRET_2",
    "PRINTFUL_FILE_BASE_URL",
    "PRINTFUL_STORE_ID",
    "PRINTFUL_AUTO_CONFIRM",
    "PRINT_FILES_REPO",
  ]) {
    delete process.env[name];
  }
  redisData.clear();
  merges = [];
  commitsAnswer = "ok";
  archiveCalls = [];
  atPrintful = new Map();
  printfulBusy = false;
  asked = [];
  standInPayment(() => GOOD_CHARGE);
  for (const method of ["log", "warn", "error"] as const) mock.method(console, method, () => {});
  globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (url.host === "api.printful.com") return printful(url, init);
    if (url.host === "api.github.com") return archive(url, init);
    assert.equal(url.href, "https://api.resend.com/emails", "only the made-up services are called");
    return Response.json({ id: "email_1" });
  }) as typeof fetch;
  merge({ [FILE]: "tee-v1.png", [OTHER_FILE]: "other-v1.png" });
});

afterEach(() => {
  process.env = { ...savedEnv };
  globalThis.fetch = savedFetch;
  mock.restoreAll();
});

/** Stripe tells the shop of this paid order (or tells it again). Gives the webhook's status. */
async function deliver(payment: string, handle = TEE): Promise<number> {
  const created = Math.floor(Date.now() / 1000);
  const object = {
    id: payment,
    object: "payment_intent",
    amount: 3600,
    currency: "usd",
    created,
    livemode: true,
    metadata: {
      source: "mpp-agent",
      customerEmail: "ada@example.com",
      items: JSON.stringify([{ handle, variantId: variantOf(handle).id, quantity: 1, size: "M" }]),
    },
    shipping: { name: "Ada Buyer", address: { line1: "1 Main St", city: "Portland", state: "OR", postal_code: "97201", country: "US" } },
  };
  paidAtStripe(object);
  const payload = JSON.stringify({ id: `evt_${payment}`, object: "event", type: "payment_intent.succeeded", created, data: { object } });
  const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
  const { POST } = await webhook;
  const response = await POST(
    new NextRequest("https://a-ok.ai/api/stripe/webhook", { method: "POST", body: payload, headers: { "stripe-signature": signature } })
  );
  return response.status;
}

/** The address Printful was sent for an order's front print. */
function addressSent(payment: string): string {
  const file = atPrintful.get(payment)?.request.items[0].files?.[0];
  assert.ok(file && "url" in file, `${payment} reached Printful with a print-file link`);
  return file.url;
}

async function order(payment: string, handle = TEE): Promise<string> {
  assert.equal(await deliver(payment, handle), 200);
  return addressSent(payment);
}

/** What Printful gets at an address: the art, or the refusal's status. */
async function fetched(address: string | URL): Promise<string | number> {
  const { GET } = await printFileRoute;
  const response = await GET(new NextRequest(String(address)));
  return response.status === 302 ? response.headers.get("location")!.replace("https://raw.example/", "") : response.status;
}

describe("a print file's address in an order", () => {
  it("is new once the print is mended, and the mended print is what it gives", async () => {
    const before = await order("pi_before");
    assert.equal(await fetched(before), "tee-v1.png");
    merge({ [FILE]: "tee-v2.png" });
    const after = await order("pi_after");
    assert.notEqual(after, before);
    assert.equal(await fetched(after), "tee-v2.png");
  });

  it("stays the same while the print does, whatever else is merged", async () => {
    const first = await order("pi_first", OTHER_TEE);
    merge({ [FILE]: "tee-v2.png" });
    merge({ "README.md": "words" });
    assert.equal(await order("pi_second", OTHER_TEE), first);
  });

  it("is new again when a mend is undone, so Printful can't go back to the wrong copy", async () => {
    const addresses = [await order("pi_1")];
    merge({ [FILE]: "tee-v2.png" });
    addresses.push(await order("pi_2"));
    merge({ [FILE]: "tee-v1.png" });
    addresses.push(await order("pi_3"));
    assert.equal(new Set(addresses).size, 3);
    assert.equal(await fetched(addresses[2]), "tee-v1.png");
  });

  it("sent just before a merge still gives the file the order was made with", async () => {
    const address = await order("pi_just_before");
    merge({ [FILE]: "tee-v2.png" });
    assert.equal(await fetched(address), "tee-v1.png");
  });

  it("from before links named versions still gives the newest file", async () => {
    const old = printFileUrl(FILE, printfulSettings())!;
    assert.equal(new URL(old).searchParams.get("v"), null);
    merge({ [FILE]: "tee-v2.png" });
    assert.equal(await fetched(old), "tee-v2.png");
  });
});

describe("a retried order", () => {
  it("finds the order it made, though the print was mended in between", async () => {
    const address = await order("pi_retried");
    merge({ [FILE]: "tee-v2.png" });
    asked = [];
    assert.equal(await deliver("pi_retried"), 200);
    assert.equal(atPrintful.size, 1);
    assert.equal(addressSent("pi_retried"), address);
    assert.deepEqual(asked, ["look up order"], "nothing is asked of the archive or made again");
  });

  it("that Printful turned away first is made once, with the print as it is by then", async () => {
    printfulBusy = true;
    assert.equal(await deliver("pi_busy"), 500, "Stripe will retry");
    assert.equal(atPrintful.size, 0);
    merge({ [FILE]: "tee-v2.png" });
    assert.equal(await fetched(await order("pi_busy")), "tee-v2.png");
    assert.equal(atPrintful.size, 1);
  });
});

describe("when GitHub can't name the version", () => {
  for (const answer of ["refused", "down", "unreachable", "nonsense"] as const) {
    it(`(${answer}) the order still goes, at an address no other order shares`, async () => {
      commitsAnswer = answer;
      const one = await order("pi_one");
      const two = await order("pi_two");
      assert.notEqual(one, two);
      merge({ [FILE]: "tee-v2.png" });
      assert.equal(await fetched(two), "tee-v2.png", "it gives the newest file");
    });
  }

  it("a file the archive doesn't have yet is found at the same address once it is merged", async () => {
    merges = [];
    const address = await order("pi_early");
    assert.equal(await fetched(address), 404);
    merge({ [FILE]: "tee-v1.png" });
    assert.equal(await fetched(address), "tee-v1.png");
  });

  it("the key and the address's signature stay out of the logs", async () => {
    commitsAnswer = "unreachable";
    const sig = new URL(await order("pi_logged")).searchParams.get("sig")!;
    const logged = (["log", "warn", "error"] as const)
      .flatMap((method) => (console[method] as unknown as { mock: { calls: Array<{ arguments: unknown[] }> } }).mock.calls)
      .map((call) => call.arguments.join(" "))
      .join("\n");
    assert.match(logged, /its version couldn't be read: connect ETIMEDOUT/);
    assert.ok(!logged.includes(KEY) && !logged.includes(sig));
  });

  it("asks for one commit, with a time limit, and nothing at all without a key", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const spy = async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return Response.json([{ sha: "a".repeat(40) }]);
    };
    assert.equal(await archiveFileVersion("merch/a/b.png", { PRINT_FILES_GITHUB_TOKEN: KEY, PRINT_FILES_REPO: "o/r" }, { fetch: spy }), "a".repeat(40));
    assert.equal(calls[0].url, "https://api.github.com/repos/o/r/commits?path=merch%2Fa%2Fb.png&per_page=1");
    assert.ok(calls[0].init?.signal);
    assert.equal(await archiveFileVersion("merch/a/b.png", {}, { fetch: spy }), null);
    assert.equal(calls.length, 1);
  });
});

describe("the address is as well protected as before", () => {
  it("refuses any change to the file, the version or the signature, without asking the archive", async () => {
    const address = await order("pi_protected");
    const mended = merge({ [FILE]: "tee-v2.png" });
    const change = (edit: (query: URLSearchParams) => void) => {
      const url = new URL(address);
      edit(url.searchParams);
      return url;
    };
    const unversioned = new URL(printFileUrl(FILE, printfulSettings())!);
    unversioned.searchParams.set("v", mended);
    archiveCalls = [];
    for (const [what, url] of Object.entries({
      "another file": change((q) => q.set("path", OTHER_FILE)),
      "another version": change((q) => q.set("v", mended)),
      "another order's link": change((q) => q.set("v", "order-pi_other")),
      "no version": change((q) => q.delete("v")),
      "an empty version": change((q) => q.set("v", "")),
      "no signature": change((q) => q.delete("sig")),
      "a version added to an older link": unversioned,
    })) {
      assert.equal(await fetched(url), 404, what);
    }
    assert.equal(archiveCalls.length, 0);
  });

  it("never reads a branch or tag, even one signed for", async () => {
    for (const version of ["main", "refs/heads/draft", "c".repeat(39), "C".repeat(40), "order-", `${"c".repeat(40)}\n`]) {
      const query = new URLSearchParams({ path: FILE, sig: signPrintFilePath(FILE, KEY, version), v: version });
      assert.equal(await fetched(`https://a-ok.ai/api/printful/print-file?${query}`), 404, JSON.stringify(version));
    }
  });
});

describe("sending an order", () => {
  const paid = (): FulfilmentOrder => ({
    sessionId: "cs_live_versions",
    paymentIntentId: "pi_versions",
    livemode: true,
    customerName: "Ada Buyer",
    customerEmail: "ada@example.com",
    customerPhone: "",
    shippingName: "Ada Buyer",
    shippingAddress: { line1: "1 Main St", city: "Portland", state: "OR", postal_code: "97201", country: "US" },
    items: ["M", "L"].map((size) => {
      const variant = getProductByHandle(TEE)!.variants.edges.find(({ node }) => node.title === `Red / ${size}`)!.node;
      return { name: TEE, quantity: 1, size, color: "Red", variantId: variant.id, sku: variant.sku ?? "", amountTotal: 3000 };
    }),
  });

  it("asks once for a print two lines share, and reads the payment after that, right before the order is made", async () => {
    const result = await sendToPrintful(paid(), {
      fileVersion: (path) => archiveFileVersion(path),
      paymentProblem: async () => (asked.push("payment"), null),
    });
    assert.equal(result.status, "sent");
    assert.deepEqual(asked, ["look up order", "version", "payment", "make order", "payment"]);
    const [one, two] = atPrintful.get("pi_versions")!.request.items.map((item) => item.files![0]);
    assert.deepEqual(one, two);
  });

  it("names the version in an express order too", async () => {
    const mended = merge({ [FILE]: "tee-v2.png" });
    const result = await sendToPrintful(
      { ...paid(), express: true, customerPhone: "5035550123" },
      {
        fileVersion: (path) => archiveFileVersion(path),
        fetch: async (url, init) =>
          url.endsWith("/shipping/rates") ? Response.json({ result: [{ id: "EXPRESS", name: "Express" }] }) : printful(new URL(url), init),
      }
    );
    assert.equal(result.status, "sent");
    assert.equal(atPrintful.get("pi_versions")!.request.shipping, "EXPRESS");
    assert.equal(new URL(addressSent("pi_versions")).searchParams.get("v"), mended);
  });

  it("leaves the addresses of a copy of the archive (PRINTFUL_FILE_BASE_URL) as they are", async () => {
    process.env.PRINTFUL_FILE_BASE_URL = "https://files.example.com";
    await sendToPrintful(paid(), { fileVersion: (path) => archiveFileVersion(path) });
    assert.equal(addressSent("pi_versions"), `https://files.example.com/${FILE}`);
    assert.equal(archiveCalls.length, 0);
  });
});
