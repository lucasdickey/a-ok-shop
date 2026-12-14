import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");

// The "Discount Code Testing" page's button makes a real single-use 25% Stripe code without
// playing the game. `next dev` runs with NODE_ENV "development"; the live shop, Vercel previews
// and `next start` run with "production", so the page answers "not found" on all three.
test("the discount test page opens only on a local development server", () => {
  const page = read("app/test-discount/page.tsx");
  assert.match(page, /^import \{ notFound \} from "next\/navigation";/m);
  assert.match(
    page,
    /export default function TestDiscountPage\(\) \{\n  if \(process\.env\.NODE_ENV !== "development"\) notFound\(\);\n  return \(/
  );
  // The guard runs before anything renders, the code-making offer included.
  assert.ok(page.indexOf("notFound();") < page.indexOf("<SpecialOffer />"));
});

// The page's offer and the game's win share /api/discount, so the route itself stays open:
// closing it on the live shop would take a real winner's code away too.
test("a game winner on the live shop still gets a code from /api/discount", () => {
  const offer = read("app/components/SpecialOffer.tsx");
  const game = read("app/modules/game/components/RunHumanRun.tsx");
  assert.match(offer, /fetch\("\/api\/discount"/);
  assert.match(game, /fetch\("\/api\/discount"/);
  const route = read("app/api/discount/route.ts");
  assert.doesNotMatch(route, /NODE_ENV/);
  assert.doesNotMatch(route, /notFound/);
});
