#!/usr/bin/env node
/*
 * Points Printful's webhook at the shop, so buyers get an email with tracking when a package ships
 * (app/api/printful/webhook). The live shop can do this itself, with the token and secret it holds:
 * open https://a-ok.ai/api/printful/webhook/setup (app/api/printful/webhook/setup). This script does
 * the same from a computer. Run it once, after PRINTFUL_API_TOKEN and PRINTFUL_WEBHOOK_SECRET are set:
 *
 *   node scripts/register-printful-webhook.mjs          # shows what Printful has and what would change
 *   node scripts/register-printful-webhook.mjs --send   # makes the change
 *
 * Reads PRINTFUL_API_TOKEN (needs the "webhooks" scope), PRINTFUL_STORE_ID (account-level tokens
 * only), PRINTFUL_WEBHOOK_SECRET (32 characters or more) and NEXT_PUBLIC_SITE_URL (default
 * https://a-ok.ai) from the environment.
 *
 * Printful's v1 API keeps one webhook address per store, and setting it replaces the old one. So
 * the script keeps any event types already on the shop's address, and stops if another address is
 * set, unless --replace is given. It never prints the secret.
 */

const API = "https://api.printful.com";
const EVENT = "package_shipped";

const args = new Set(process.argv.slice(2));
const send = args.has("--send");
const replace = args.has("--replace");

const token = process.env.PRINTFUL_API_TOKEN?.trim();
const storeId = process.env.PRINTFUL_STORE_ID?.trim();
const secret = process.env.PRINTFUL_WEBHOOK_SECRET?.trim();
const site = (process.env.NEXT_PUBLIC_SITE_URL || "https://a-ok.ai").trim().replace(/\/+$/, "");

function fail(message) {
  console.error(message);
  process.exit(1);
}

if (!token) fail("Set PRINTFUL_API_TOKEN (a Printful private token with the webhooks scope).");
if (!secret || secret.length < 32) {
  fail("Set PRINTFUL_WEBHOOK_SECRET to 32 or more random characters, e.g. the output of: openssl rand -hex 32");
}
if (!site.startsWith("https://")) fail(`The site address must start with https:// (got ${site}).`);

const url = `${site}/api/printful/webhook?token=${encodeURIComponent(secret)}`;
const hidden = (value) => (value ? value.replace(/([?&]token=)[^&]*/, "$1<secret>") : "(none)");

async function printful(method, path, body) {
  const headers = { Authorization: `Bearer ${token}` };
  if (storeId) headers["X-PF-Store-Id"] = storeId;
  if (body) headers["Content-Type"] = "application/json";
  const response = await fetch(`${API}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const json = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = json?.error?.message || json?.result || response.statusText;
    fail(`Printful ${method} ${path}: ${response.status} ${typeof detail === "string" ? detail : JSON.stringify(detail)}`);
  }
  return json?.result ?? {};
}

const current = await printful("GET", "/webhooks");
const currentTypes = Array.isArray(current.types) ? current.types : [];
const sameAddress = (current.url || "").split("?")[0] === url.split("?")[0];

console.log(`Printful's webhook now: ${hidden(current.url)} for [${currentTypes.join(", ") || "no events"}]`);

if (current.url && !sameAddress && !replace) {
  fail(
    "Printful already sends events to another address, and it allows only one. " +
      "Run again with --replace to point it at the shop instead (the other address stops getting events)."
  );
}

const types = Array.from(new Set([...(sameAddress ? currentTypes : []), EVENT]));
console.log(`Would set:              ${hidden(url)} for [${types.join(", ")}]`);

if (!send) {
  console.log("Nothing changed. Run again with --send to make the change.");
  process.exit(0);
}

const result = await printful("POST", "/webhooks", { url, types });
console.log(`Done. Printful now sends [${(result.types || types).join(", ")}] to ${hidden(result.url || url)}`);
