import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/*
 * Every button in the browser that opens a Stripe checkout sends the tag of the post or ad that
 * brought the visitor (app/lib/source-tag.ts), so a paid order from a launch post's link
 * (a-ok.ai/agents?src=hn) shows `source_tag` on its Stripe session. Tests can't load .tsx, so this
 * reads the source of each file under app/ (not the routes in app/api) that names a checkout route.
 */

const root = path.resolve(fileURLToPath(import.meta.url), "../..");

function sourceFiles(dir: string): string[] {
  return readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) return rel === path.join("app", "api") ? [] : sourceFiles(rel);
    return /\.tsx?$/.test(entry.name) ? [rel] : [];
  });
}

// The routes that open a Stripe Checkout Session for a shopper's browser.
const CHECKOUT_ROUTES = ["/api/catalog/checkout", "/api/gift-card/checkout", "/api/monthly-deals/create-checkout-session"];

test("every browser checkout call sends the visit's source tag", () => {
  for (const route of CHECKOUT_ROUTES) {
    assert.ok(existsSync(path.join(root, "app", route, "route.ts")), `${route} has moved: update this list`);
  }
  const callers = sourceFiles("app").filter((file) => {
    const text = readFileSync(path.join(root, file), "utf8");
    return CHECKOUT_ROUTES.some((route) => text.includes(`"${route}"`) || text.includes(`'${route}'`));
  });
  // The cart drawer, the monthly deal's page, the gift card and the WebMCP tool, at least.
  assert.ok(callers.length >= 4, `found only ${callers.join(", ")}`);
  for (const file of callers) {
    assert.match(readFileSync(path.join(root, file), "utf8"), /source_tag:\s*getSourceTag\(\)/, `${file} opens a checkout without source_tag`);
  }
});
