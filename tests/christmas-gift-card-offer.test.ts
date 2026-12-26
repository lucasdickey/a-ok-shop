import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  CHRISTMAS_GIFT_CARD_LINE,
  GIFT_CARD_OFFER_PATH,
  GIFT_CARD_OFFER_TEXT,
  NO_GIFT_CARD_OFFER_PLACEMENTS,
  christmasGiftCardLine,
  christmasGiftCardOffer,
  christmasOrderByLine,
} from "@/app/lib/christmas-delivery";
import { GIFT_CARD_PATH, giftCardsOn } from "@/app/lib/gift-code";
import { MONTHLY_DEAL_HANDLE } from "@/app/lib/monthly-deal";

// The A–OK gift card offered with the Christmas notices (app/lib/christmas-delivery.ts,
// christmasGiftCardOffer): only while gift cards are on sale (SELL_GIFT_CARDS), and only on the
// days an order may not arrive by Christmas. Switched off, the notices are exactly as before.

const TEE = { handle: "a-ok-local-minimum-tee", color: "Black" };
const read = (file: string) => readFileSync(file, "utf8");
const noonEastern = (day: string) => new Date(`${day}T17:00:00Z`);
const DECEMBER = Array.from({ length: 31 }, (_, i) => `2026-12-${String(i + 1).padStart(2, "0")}`);
const SHOPPER_PLACES = [undefined, "product_page", "cart", "llm_shirts", "agent_shirts", "data_scientists", "machine_learning_shirts"];

test("switched off, the gift card is never offered, on any day or page", () => {
  for (const day of DECEMBER) {
    for (const placement of SHOPPER_PLACES.concat(Array.from(NO_GIFT_CARD_OFFER_PLACEMENTS))) {
      assert.equal(christmasGiftCardOffer([TEE], noonEastern(day), { giftCardsOn: false, placement }), false, `${day} ${placement}`);
      assert.equal(christmasGiftCardOffer([TEE], noonEastern(day), { giftCardsOn: false, placement, express: true }), false);
    }
  }
  // The switch's own reading: no value, or anything but "true", is off.
  for (const value of [undefined, "", "false", "1"]) {
    assert.equal(christmasGiftCardOffer([TEE], noonEastern("2026-12-15"), { giftCardsOn: giftCardsOn(value) }), false);
  }
});

test("switched on, it is offered on exactly the days the late line shows, every December day of 2026", () => {
  for (const day of DECEMBER) {
    const late = christmasGiftCardLine([TEE], noonEastern(day)) === CHRISTMAS_GIFT_CARD_LINE;
    assert.equal(late, day >= "2026-12-08" && day <= "2026-12-25", day);
    for (const placement of SHOPPER_PLACES) {
      assert.equal(christmasGiftCardOffer([TEE], noonEastern(day), { giftCardsOn: true, placement }), late, `${day} ${placement}`);
    }
  }
  assert.equal(christmasGiftCardOffer([TEE], noonEastern("2026-12-15"), { giftCardsOn: giftCardsOn("true") }), true);
});

test("switched on, it changes with the late line at midnight Eastern", () => {
  const at = (iso: string) => christmasGiftCardOffer([TEE], new Date(iso), { giftCardsOn: true });
  assert.equal(at("2026-12-08T04:59:59Z"), false); // still 7 December in the shop's zone
  assert.equal(at("2026-12-08T05:00:00Z"), true);
  assert.equal(at("2026-12-26T04:59:59Z"), true);
  assert.equal(at("2026-12-26T05:00:00Z"), false);
});

test("switched on, it follows the cart's lines and express choice like the late line", () => {
  const now = noonEastern("2026-12-16");
  // Express ticked, past express's own date: "Even with express, ..." shows, so the offer does.
  assert.match(christmasOrderByLine([TEE], now, { express: true })!, /Even with express/);
  assert.equal(christmasGiftCardOffer([TEE], now, { giftCardsOn: true, placement: "cart", express: true }), true);
  // A line with no delivery time on record still gets the late line, so the offer too.
  assert.equal(christmasGiftCardOffer([{ handle: MONTHLY_DEAL_HANDLE }], now, { giftCardsOn: true }), true);
  // An empty cart, or a page that ships nowhere the line covers: nothing.
  assert.equal(christmasGiftCardOffer([], now, { giftCardsOn: true, placement: "cart" }), false);
  assert.equal(christmasGiftCardOffer([TEE], now, { giftCardsOn: true, countries: ["GB"] }), false);
});

test("never on the gift guide's header line, the agents page or team orders", () => {
  assert.deepEqual(Array.from(NO_GIFT_CARD_OFFER_PLACEMENTS).sort(), ["agents_page", "gift_guide", "team_orders"]);
  for (const placement of Array.from(NO_GIFT_CARD_OFFER_PLACEMENTS)) {
    assert.equal(christmasGiftCardOffer([TEE], noonEastern("2026-12-15"), { giftCardsOn: true, placement }), false, placement);
  }
  // The gift guide's header already offers the card, whenever the switch is on.
  assert.match(read("app/gift-guide/page.tsx"), /\{giftCardsOn\(\) && \(/);
});

test("the offer links the gift card page and is calm and plain", () => {
  assert.equal(GIFT_CARD_OFFER_PATH, GIFT_CARD_PATH);
  assert.equal(GIFT_CARD_OFFER_TEXT, "An A–OK gift card arrives at once: a code you get as soon as you pay, to print or send on. Sold in the US only.");
  assert.doesNotMatch(GIFT_CARD_OFFER_TEXT, /\d|!|hurry|last chance|don't miss|guarantee|perfect|free|still time/i);
  assert.doesNotMatch(GIFT_CARD_OFFER_TEXT, /a-ok\.ai|https?:/);
});

test("the layout hands the server's switch to the notices; the browser never reads it", () => {
  const layout = read("app/layout.tsx");
  assert.match(layout, /<GiftCardsOnProvider on=\{giftCardsOn\(\)\}>/);
  assert.match(layout, /import \{ giftCardsOn \} from "\.\/lib\/gift-code";/);
  const context = read("app/components/GiftCardOffer.tsx");
  assert.match(context, /createContext\(false\)/); // off outside the provider
  assert.match(context, /value=\{on === true\}/);
  // Browser files: no gift-code import (it holds server code) and no reading of the setting.
  for (const file of ["app/components/GiftCardOffer.tsx", "app/components/ChristmasOrderBy.tsx", "app/gift-guide/ChristmasLateNote.tsx"]) {
    const source = read(file);
    assert.match(source, /^'use client';/, file);
    assert.doesNotMatch(source, /from ['"][^'"]*gift-code['"]|process\.env/, file);
  }
});

test("the notices add the offer only when it is due, and are otherwise as before", () => {
  const orderBy = read("app/components/ChristmasOrderBy.tsx");
  assert.match(orderBy, /const giftCardsOn = useGiftCardsOn\(\);/);
  assert.match(orderBy, /const offer = giftCard \? christmasGiftCardOffer\(lines, now, \{ countries, express, giftCardsOn, placement \}\) : false;/);
  assert.equal(orderBy.match(/<GiftCardOfferSentence \/>/g)?.length, 1);
  assert.match(orderBy, /\{offer && \(\s*<p className="mt-1">\s*<GiftCardOfferSentence \/>\s*<\/p>\s*\)\}/);
  const lateNote = read("app/gift-guide/ChristmasLateNote.tsx");
  assert.match(lateNote, /const offer = now \? christmasGiftCardOffer\(lines, now, \{ giftCardsOn \}\) : false;/);
  assert.match(lateNote, /\{note\} \{CHRISTMAS_GIFT_CARD_DETAIL\}\s*\{offer && \(/);
  const sentence = read("app/components/GiftCardOffer.tsx");
  // A plain link inside the sentence, so it gets the shop's link underline (globals.css).
  assert.match(sentence, /An <Link href=\{GIFT_CARD_OFFER_PATH\}>\{GIFT_CARD_OFFER_LINK_TEXT\}<\/Link>/);
});
