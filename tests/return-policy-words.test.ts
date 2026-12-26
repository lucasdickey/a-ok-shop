import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// The Return Policy (/returns) says only what is true of an order today, and asks a buyer for nothing the
// Contact and Shipping pages say isn't needed.

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
/** A page's source as one line of words: tags out, entities read, spaces joined. */
const words = (file: string) =>
  readFileSync(path.join(root, file), "utf8")
    .replace(/<[^>]*>/g, " ")
    .replace(/&apos;/g, "'")
    .replace(/\s+/g, " ");
const returns = words("app/returns/page.tsx");

test("cancellations: one rule on both pages, said as the shop's choice, and no claim that production has started", () => {
  // "don't", not "can't": an order waits as a draft first, and Printful cancels until it starts making the piece.
  const thanks = words("app/checkout/success/page.tsx");
  assert.match(returns, /Each piece is made for you, so we don't change or cancel an order once it's paid\./);
  // The Return Policy lets a late order be cancelled, so the thank-you page points to it.
  assert.match(thanks, /we don't change or cancel an order once it's paid, except as our Return Policy allows\./);
  for (const text of [returns, thanks]) {
    assert.doesNotMatch(text, /(cannot|can't) (change|cancel|modify)/);
  }
  // Each order waits to be placed with the print partner (app/lib/delivery-time.ts), so nothing starts at once.
  assert.doesNotMatch(returns, /immediately|right away|production begins/i);
});

test("a buyer who writes from the address they ordered with needs no order number, as Contact and Shipping say", () => {
  assert.match(returns, /Write from the email address you ordered with: no order number needed/);
  for (const file of ["app/contact/page.tsx", "app/shipping/page.tsx"]) {
    assert.match(words(file), /write from the address you ordered with: no order number needed/, file);
  }
  assert.doesNotMatch(returns, /Include your order number|Reference your order number/);
});

test("AI assistant orders: the order number is asked for only when the order has no email address (optional in app/api/mpp/purchase)", () => {
  assert.match(
    returns,
    /Write from the email address on the order: no order number needed\. If the order has no email address, send its order number instead/
  );
});
