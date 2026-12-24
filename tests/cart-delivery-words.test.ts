import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { getAllProducts, getProductByHandle } from "@/app/lib/catalog";
import { CAP_OFFER_HANDLE } from "@/app/lib/cap-offer";
import { NO_EXPRESS_HANDLES, expressFor } from "@/app/lib/delivery-time";
import { expressGoneNote } from "@/app/lib/express-gone";
import { MONTHLY_DEAL, MONTHLY_DEAL_HANDLE } from "@/app/lib/monthly-deal";
import * as europe from "@/app/lib/europe";
import * as shipping from "@/app/lib/shipping";
import * as usOnly from "@/app/lib/us-only";

/*
 * What the cart says about delivery, in view with Checkout: that an order goes to the US only, and why Express
 * went away when the shopper had ticked it. On 24 December 2026 the first sat in the part that scrolls, and the
 * second wasn't said at all: adding the cap took Express and its price away without a word.
 */

const { DOWNLOAD_HANDLES } = shipping;
const { bareLineTitle, isUsOnly, usOnlyItem, usOnlyNote } = usOnly;
const read = (file: string) => readFileSync(file, "utf8");
const drawer = read("app/components/cart/CartDrawer.tsx");
/** The part of the cart pinned at its foot, with the total and Checkout, and the part above it that scrolls. */
const footAt = drawer.indexOf('className="sticky bottom-0');
const foot = drawer.slice(footAt);
const scrolls = drawer.slice(0, footAt);

const cap = { title: "A-OK Cap - Ivory", handle: CAP_OFFER_HANDLE, color: "Ivory" };
const tee = { title: "A-OK Auto-Compact Tee - M - Black", handle: "a-ok-auto-compact-tee", color: "Black", size: "M" };
const deal = { title: `${MONTHLY_DEAL.title} - M - Navy`, handle: MONTHLY_DEAL_HANDLE, color: "Navy", size: "M" };

test("a cart that loses Express says which item did it, by the rule that decides Express", () => {
  assert.equal(expressGoneNote([tee, cap]), "No Express with the A-OK Cap, so this ships standard.");
  // A hoodie of the deal's name is in the catalog and can go express, so the deal is named as the deal.
  assert.equal(expressGoneNote([tee, deal]), "No Express with the monthly deal, so this ships standard.");
  assert.equal(expressGoneNote([cap, deal]), "No Express with the A-OK Cap and the monthly deal, so this ships standard.");
  // Two colors of the cap are one reason.
  assert.equal(expressGoneNote([cap, { ...cap, title: "A-OK Cap - Black", color: "Black" }]), expressGoneNote([cap]));
  // Never a list so long that the foot hides the items.
  const many = ["One", "Two", "Three"].map((title) => ({ title, handle: null }));
  assert.equal(expressGoneNote(many), "No Express with the One and 2 more items, so this ships standard.");
  assert.equal(expressGoneNote([tee]), "", "a cart that can go express has nothing to say");
});

test("every product gets that line exactly when it can't go express", () => {
  for (const { handle, title } of getAllProducts()) {
    if (DOWNLOAD_HANDLES.has(handle)) continue;
    assert.equal(expressGoneNote([tee, { title, handle }]) === "", expressFor([tee.handle, handle]), handle);
  }
  for (const handle of Array.from(NO_EXPRESS_HANDLES)) {
    const title = getProductByHandle(handle)?.title ?? handle;
    assert.ok(expressGoneNote([{ title, handle }]).includes(`the ${title},`), handle);
  }
});

test("an order to Europe loses Express for where it goes, not for what it holds", () => {
  assert.equal(expressGoneNote([tee, cap], "NO"), "No Express to Norway. Express goes to US addresses only.");
});

test("a line's product alone, without the size and color its title ends with", () => {
  assert.equal(bareLineTitle(tee.title, tee.color, tee.size), "A-OK Auto-Compact Tee");
  assert.equal(bareLineTitle(cap.title, cap.color), "A-OK Cap");
  assert.equal(bareLineTitle("A-OK Long-Running Tee"), "A-OK Long-Running Tee");
});

test("the cart's reason for US only leaves the order's own line to the total; Stripe's page keeps both", () => {
  const slow = [usOnlyItem(cap.title, cap.handle, cap.color)];
  const offer = [usOnlyItem(MONTHLY_DEAL.title, MONTHLY_DEAL_HANDLE, "Navy")];
  const alone = { saysOrder: false };
  assert.equal(usOnlyNote(slow, alone), "We can't yet promise delivery to Canada within two weeks for A-OK Cap in Ivory.");
  assert.equal(usOnlyNote(offer, alone), "A-OK Day 2 Monkey Hoodie in Navy ships to US addresses only.");
  assert.equal(usOnlyNote([...offer, ...slow], alone), `${usOnlyNote(offer, alone)} ${usOnlyNote(slow, alone)}`);
  assert.match(usOnlyNote(slow), /, so this order ships to US addresses only\.$/);
  assert.match(usOnlyNote(offer), /, and so does this order\.$/);
});

test("the shipping row beside the total says US only, for a US-only line and for Express, and is not said twice", () => {
  assert.match(drawer, /const orderUsOnly = !destination && !downloadsOnly && \(express \|\| usOnlyLines\.length > 0\);/);
  const row = foot.indexOf("{orderUsOnly ? `${express ? 'Ships Express' : 'Ships'} to ${usOnlyPlace()}` : 'Shipping'}");
  assert.ok(row > 0 && row < foot.indexOf("<dt>TOTAL</dt>"));
  assert.match(scrolls, /saysPlace=\{!orderUsOnly\}/);
  assert.match(scrolls, /usOnlyNote\(usOnlyLines, \{ saysOrder: false \}\)/);
  assert.match(read("app/components/ShippingNotice.tsx"), /\{saysPlace && `Ships to /);
});

test("why Express went is said between the total and Checkout, and to a screen reader", () => {
  assert.match(drawer, /expressPicked && !offerExpress && !downloadsOnly\s+\? expressGoneNote\(/);
  const total = foot.indexOf("<dt>TOTAL</dt>");
  // The paragraph is always in the page, so a change in it is read out while the cart is open.
  const note = foot.search(/<p id="cart-express-gone" role="status"[^>]*>\s+\{expressGone && /);
  assert.ok(total > 0 && note > total && note < foot.indexOf("onClick={handleCheckout}"));
  // An item added from its own page, with the cart shut: read out as the cart opens.
  assert.match(drawer, /aria-describedby=\{expressGone \? 'cart-express-gone' : undefined\}/);
});

test("the cart's cap offer says the order then goes to the US only, while the cap does", () => {
  const cap = getProductByHandle(CAP_OFFER_HANDLE);
  assert.ok(cap);
  assert.equal(isUsOnly(cap.handle, "Ivory"), true);
  assert.match(
    read("app/components/cart/CapOffer.tsx"),
    /and this order ships free\s+\{isUsOnly\(cap\.handle, variant\.color\) && `, to \$\{usOnlyPlace\(\)\}`\}\./
  );
});

/** The yellow note a visitor in `country` reads under where we ship, or "": the real component, drawn. */
function giftNote(country: string, props: Record<string, unknown>): string {
  const { outputText } = ts.transpileModule(read("app/components/ShippingNotice.tsx"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  const known: Record<string, unknown> = {
    react: { ...React, useState: () => [{ country, known: true }, () => {}] },
    "react/jsx-runtime": jsxRuntime,
    "@/app/lib/shipping": shipping,
    "@/app/lib/europe": europe,
    "@/app/lib/us-only": usOnly,
  };
  const exports: { default?: React.FunctionComponent<Record<string, unknown>> } = {};
  new Function("require", "exports", outputText)((name: string) => known[name], exports);
  const html = renderToStaticMarkup(React.createElement(exports.default!, props));
  return /<p role="note"[^>]*>(.*?)<\/p>/.exec(html)?.[1].replace(/&#x27;/g, "'") ?? "";
}

test("a visitor elsewhere is told where a gift can go, and with Express ticked that is the US only", () => {
  const standard = { saysPlace: true };
  const express = { saysPlace: false }; // As the cart draws it once the total says "Ships Express to the US only".
  const usOnlyItems = { saysPlace: false, countries: ["US"] };
  assert.equal(giftNote("GB", standard), "Outside the US and Canada? We can't ship there. A gift to an address in either works.");
  assert.equal(giftNote("GB", express), "Outside the US and Canada? We can't ship there. A gift to a US address works.");
  assert.equal(giftNote("GB", usOnlyItems), "Outside the US? We can't ship this there. A gift to a US address works.");
  assert.equal(giftNote("CA", usOnlyItems), "We can't ship this to Canada yet. A gift to a US address works.");
  // A product's own page, which says where it ships itself.
  assert.equal(giftNote("CA", { countries: ["US"] }), "We can't ship this to Canada yet. A gift to an address in the US works.");
  assert.equal(giftNote("US", express), "");
});
