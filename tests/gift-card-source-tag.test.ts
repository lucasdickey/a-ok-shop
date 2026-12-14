import { test, mock } from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { SOURCE_TAG_LASTING_KEY, getSourceTag, rememberSourceTag } from "@/app/lib/source-tag";

// @types/node 20 doesn't describe mock.module yet (Node 22.3+, --experimental-test-module-mocks).
const mockModule = (mock as unknown as {
  module: (specifier: string, options: { namedExports?: Record<string, unknown> }) => void;
}).module.bind(mock);

// No browser here: React's effect runs as soon as the component does, as it would after the page shows.
mockModule("react", { namedExports: { useEffect: (effect: () => void) => void effect() } });

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

/** Stands in for the browser's storage. */
function memoryStorage() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
}

const LANDED = Date.UTC(2026, 11, 14, 12);
const DAY = 24 * 60 * 60 * 1000;

/** A device that came from a post's link (?src=x01), as the gift card buyer's did. */
function deviceFromPost() {
  const tab = memoryStorage();
  const device = memoryStorage();
  rememberSourceTag("?src=x01", tab, device, LANDED);
  assert.equal(getSourceTag(memoryStorage(), device, LANDED + DAY), "x01", "a later visit would credit the post");
  return device;
}

/** Runs the gift card thank-you page's ForgetSourceTag on `device`, as the browser would. */
async function visitPaidCard(device: ReturnType<typeof memoryStorage>) {
  const { default: ForgetSourceTag } = await import("@/app/checkout/gift-card/ForgetSourceTag");
  const globals = globalThis as { window?: unknown };
  const before = globals.window;
  globals.window = { localStorage: device, sessionStorage: memoryStorage() };
  try {
    assert.equal(ForgetSourceTag(), null, "it shows nothing");
  } finally {
    globals.window = before;
  }
}

test("after a paid gift card, the device no longer holds the post's tag", async () => {
  const device = deviceFromPost();
  await visitPaidCard(device);
  assert.equal(device.values.has(SOURCE_TAG_LASTING_KEY), false);
  // A later shop order on this device credits no post a second time.
  assert.equal(getSourceTag(memoryStorage(), device, LANDED + 2 * DAY), null);
});

test("an unpaid gift card keeps the post's tag: only the paid card runs ForgetSourceTag", () => {
  const thanks = read("app/checkout/gift-card/page.tsx");
  const page = thanks.slice(
    thanks.indexOf("export default async function GiftCardThanksPage"),
    thanks.indexOf("function GiftCodeCard(")
  );
  const card = thanks.slice(thanks.indexOf("function GiftCodeCard("), thanks.indexOf("function Notice("));
  const notice = thanks.slice(thanks.indexOf("function Notice("));
  assert.match(thanks, /import ForgetSourceTag from "\.\/ForgetSourceTag";/);
  // Rendered once, inside the paid card, and nowhere else on the page.
  assert.equal(thanks.match(/<ForgetSourceTag \/>/g)?.length, 1);
  assert.match(card, /<ForgetSourceTag \/>/);
  assert.doesNotMatch(notice, /ForgetSourceTag/);
  // The card is reached only once Stripe shows the checkout paid; every other answer is a notice first.
  for (const status of ["unpaid", "refunded", "disputed", "off"]) {
    const branch = page.indexOf(`answer.status === "${status}"`);
    assert.ok(branch > 0, `checks ${status}`);
    assert.ok(branch < page.indexOf("<GiftCodeCard"), `${status} returns before the card`);
  }

  // So an unpaid visit leaves the device as it was.
  const device = deviceFromPost();
  assert.equal(getSourceTag(memoryStorage(), device, LANDED + 2 * DAY), "x01");
});

test("ForgetSourceTag is a client component that forgets the tag after the page shows", () => {
  const component = read("app/checkout/gift-card/ForgetSourceTag.ts");
  assert.match(component, /^"use client";/);
  assert.match(component, /useEffect\(\(\) => \{\n    forgetLastingSourceTag\(\);\n  \}, \[\]\);/);
});
