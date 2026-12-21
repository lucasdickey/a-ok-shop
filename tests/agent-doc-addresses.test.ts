import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Every address the shop tells AI agents about must answer. An agent that follows the
// published docs to a "not found" may give up on the shop, so these tests read the docs
// and check each address against the routes under app/ and the files under public/.

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const readJson = (file: string) => JSON.parse(read(file));

/** The docs and examples agents (or the people building them) read. */
const AGENT_DOCS = [
  "public/.well-known/openapi.json",
  "public/.well-known/acp.json",
  "public/.well-known/ai-plugin.json",
  "README.md",
  "MPP_X402_IMPLEMENTATION.md",
  "scripts/test-mpp-flow.js",
  "app/lib/agent-docs.ts",
  "app/lib/agent-builders-page.ts",
];

/** Does a route under app/ serve this path? Folders like [handle] match any one segment. */
function hasRoute(segments: string[], dir = path.join(root, "app")): boolean {
  if (segments.length === 0) {
    return ["route.ts", "route.js"].some((file) => existsSync(path.join(dir, file)));
  }
  const [head, ...rest] = segments;
  const entries = readdirSync(dir).filter((name) => statSync(path.join(dir, name)).isDirectory());
  return entries.some(
    (name) => (name === head || /^\[[^.\]]+\]$/.test(name)) && hasRoute(rest, path.join(dir, name))
  );
}

/** Does this address answer: an API route, or a file published under public/? */
function answers(address: string): boolean {
  const clean = address.split(/[?#]/)[0].replace(/[.,;:)]+$/, "");
  if (clean.startsWith("/.well-known/")) {
    return existsSync(path.join(root, "public", clean));
  }
  // A folder written as a prefix ("/api/acp/") is fine if it holds routes.
  if (clean.endsWith("/")) {
    return existsSync(path.join(root, "app", clean));
  }
  // Source paths like /api/acp/checkout/route.ts name the route file itself.
  const routePath = clean.replace(/\/route(\.(ts|js))?$/, "");
  return hasRoute(routePath.split("/").filter(Boolean));
}

/** Every /api/... and /.well-known/... address written in a file. */
function addressesIn(file: string): string[] {
  const text = read(file);
  return Array.from(new Set(text.match(/\/(?:api|\.well-known)\/[A-Za-z0-9_./{}\[\]-]*/g) ?? []));
}

test("every path in the OpenAPI description has a route", () => {
  const openapi = readJson("public/.well-known/openapi.json");
  const paths = Object.keys(openapi.paths);
  assert.ok(paths.length > 0, "the OpenAPI description lists paths");
  for (const p of paths) {
    assert.ok(answers(p), `openapi.json lists ${p}, which has no route under app/api`);
  }
});

test("every endpoint in the ACP manifest has a route", () => {
  const acp = readJson("public/.well-known/acp.json");
  const endpoints = Object.entries(acp.endpoints) as [string, { url: string }][];
  assert.ok(endpoints.length > 0, "the ACP manifest lists endpoints");
  for (const [name, endpoint] of endpoints) {
    const { pathname } = new URL(endpoint.url);
    assert.ok(answers(pathname), `acp.json's ${name} points at ${pathname}, which has no route under app/api`);
  }
  // The manifest's own documentation link is published too.
  assert.ok(answers(new URL(acp.documentation).pathname), "acp.json's documentation link is published");
});

test("the plugin manifest points at a published OpenAPI description", () => {
  const plugin = readJson("public/.well-known/ai-plugin.json");
  assert.ok(answers(new URL(plugin.api.url).pathname), "ai-plugin.json's api.url is published");
});

test("every agent address in the docs and examples answers", () => {
  const dead: string[] = [];
  for (const file of AGENT_DOCS) {
    for (const address of addressesIn(file)) {
      if (!answers(address)) dead.push(`${address} (in ${file})`);
    }
  }
  assert.deepEqual(dead, [], `these documented addresses have no route: ${dead.join(", ")}`);
});

test("the OpenAPI checkout request lists every field the ACP checkout reads", () => {
  const source = read("app/api/acp/checkout/route.ts");
  // parseRequest reads the body as `data`: data.cart, data.success_url, data.locale...
  const fields = Array.from(new Set(Array.from(source.matchAll(/\bdata\.([A-Za-z_]+)/g), (m) => m[1])));
  assert.ok(fields.includes("cart") && fields.includes("locale"), "found the fields the checkout reads");

  const openapi = readJson("public/.well-known/openapi.json");
  const documented = Object.keys(openapi.components.schemas.CheckoutRequest.properties);
  const missing = fields.filter((field) => !documented.includes(field));
  assert.deepEqual(missing, [], `openapi.json's CheckoutRequest leaves out ${missing.join(", ")}`);
});

test("the OpenAPI descriptions say which routes read the Idempotency-Key header", () => {
  // The ACP checkout passes the header to Stripe, so its description lists it, as optional.
  const checkout = read("app/api/acp/checkout/route.ts");
  assert.match(checkout, /headers\.get\("idempotency-key"\)/, "the ACP checkout reads the header");
  const openapi = readJson("public/.well-known/openapi.json");
  const header = (openapi.paths["/api/acp/checkout"].post.parameters ?? []).find(
    (p: { in: string; name: string }) => p.in === "header" && p.name.toLowerCase() === "idempotency-key"
  );
  assert.ok(header, "/.well-known/openapi.json lists the Idempotency-Key header on the checkout");
  assert.equal(header.required, false);

  // The purchase route keys retries on its payment request instead, and /openapi.json says it
  // ignores the header: that stays true only while the route doesn't read it.
  assert.doesNotMatch(read("app/api/mpp/purchase/route.ts"), /idempotency-key/i);
  assert.match(read("app/openapi.json/route.ts"), /without an Idempotency-Key header, which this route ignores/);
});

test("example variant ids in the docs are in the catalog", () => {
  const catalog = read("product-catalog.json");
  for (const file of ["README.md", "MPP_X402_IMPLEMENTATION.md"]) {
    for (const id of read(file).match(/gid:\/\/a-ok\/ProductVariant\/\d+/g) ?? []) {
      assert.ok(catalog.includes(`"${id}"`), `${file} uses ${id}, which is not in the catalog`);
    }
  }
});

test("the address check catches a dead address", () => {
  assert.equal(answers("/api/acp/delegate-payment"), false);
  assert.equal(answers("/api/mpp/buy"), false);
  assert.equal(answers("/api/mpp/purchase"), true);
  assert.equal(answers("/api/catalog/some-handle"), true, "a [handle] folder matches any handle");
  assert.equal(answers("/.well-known/openapi.json"), true);
  assert.equal(answers("/.well-known/nothing.json"), false);
});
