import type Stripe from "stripe";

import { hideStretches, stretchesOf, type HiddenStretch } from "@/app/lib/log-safe";

/*
 * The buyer's gift note: an optional line they type on Stripe's checkout page, printed on Printful's
 * packing slip (which shows no prices on US orders), shown in the owner's order email so it can be
 * pasted in while orders are placed by hand, and on the order's printable gift card.
 *
 * It is the buyer's own words, so:
 * - It is cleaned to plain text, one line, at most GIFT_MESSAGE_MAX_LENGTH characters, before it
 *   is used anywhere: no tags, control or invisible characters, or emoji a slip printer may not print.
 * - It never goes into the server logs (sendToPrintful takes it out of Printful's error text).
 * - It is shown only to the owner, on that order's own packing slip, and on that order's gift card.
 */

/** Stripe's key for the field: letters and digits only. */
export const GIFT_MESSAGE_FIELD_KEY = "giftnote";

/**
 * The longest note kept. Stripe's page stops the buyer here (its own cap is 255); Printful publishes
 * no limit for the packing slip message, and a short note fits the slip.
 */
export const GIFT_MESSAGE_MAX_LENGTH = 200;

/** What the buyer sees above the field. Stripe allows 50 characters and marks it optional itself. */
export const GIFT_MESSAGE_LABEL = "Gift note for the packing slip";

/** The optional text field on Stripe's checkout page. */
export function giftMessageField(): Stripe.Checkout.SessionCreateParams.CustomField {
  return {
    key: GIFT_MESSAGE_FIELD_KEY,
    label: { type: "custom", custom: GIFT_MESSAGE_LABEL },
    type: "text",
    optional: true,
    text: { maximum_length: GIFT_MESSAGE_MAX_LENGTH },
  };
}

// Patterns that need the "u" flag are built from strings: it can't be written as a literal for the
// project's ES5 target.

// Control characters, and invisible ones that can hide or reorder text: soft hyphen, the combining
// grapheme joiner, the Arabic letter mark, the Mongolian vowel separator, Hangul fillers, zero-width
// spaces, direction marks and overrides, word joiners, variation selectors, the byte-order mark,
// interlinear annotation marks, and Unicode's "tag" characters. Zero-width joiners (U+200C, U+200D)
// are handled apart, below, since Persian and Indic spelling needs them.
const HIDDEN = new RegExp(
  "[\\u0000-\\u001F\\u007F-\\u009F\\u00AD\\u034F\\u061C\\u115F\\u1160\\u180E\\u200B\\u200E\\u200F" +
    "\\u202A-\\u202E\\u2060-\\u206F\\u3164\\uFE00-\\uFE0F\\uFEFF\\uFFA0\\uFFF9-\\uFFFB" +
    "\\u{E0000}-\\u{E007F}\\u{E0100}-\\u{E01EF}]",
  "gu"
);
// A zero-width joiner or non-joiner kept only between two letters (as in Persian), dropped elsewhere.
const LOOSE_JOINER = new RegExp("(?<![\\p{L}\\p{M}])[\\u200C\\u200D]|[\\u200C\\u200D](?![\\p{L}\\p{M}])", "gu");
// Emoji that show as pictures by default, flags, keycap marks and skin tones. Symbols that are text by
// default, like (c), (tm), a heart or a double exclamation mark, stay.
const EMOJI = new RegExp("[\\p{Emoji_Presentation}\\u{1F1E6}-\\u{1F1FF}\\u20E3\\u{1F3FB}-\\u{1F3FF}]", "gu");
// An HTML comment or declaration, or a tag with a real HTML element's name, so "<3" and "<from Dad>" stay.
const TAG =
  /<!--[\s\S]*?(?:-->|$)|<![^<>]*>|<\/?(?:a|abbr|b|base|big|blink|blockquote|body|br|button|center|code|del|div|em|embed|font|form|frame|frameset|h[1-6]|head|hr|html|i|iframe|img|input|ins|label|li|link|marquee|math|meta|object|ol|option|p|pre|q|s|script|select|small|source|span|strike|strong|style|sub|sup|svg|table|tbody|td|template|textarea|th|title|tr|tt|u|ul|video|audio|xmp)(?:[\s/][^<>]*)?>/gi;

/** The note as plain text, one line, trimmed and cut to the limit. "" when there is nothing left. */
export function cleanGiftMessage(raw: unknown): string {
  if (typeof raw !== "string") return "";
  let text = raw
    .normalize("NFC")
    .replace(/[\r\n\t\u2028\u2029]+/g, " ")
    // Invisible characters and emoji first, so none of them can hide a tag from the step after.
    .replace(HIDDEN, "")
    .replace(LOOSE_JOINER, "")
    .replace(EMOJI, "");
  // Again until nothing changes, so taking out one tag can't leave another behind ("<scr<b>ipt>").
  for (let before = ""; before !== text; ) {
    before = text;
    text = text.replace(TAG, " ");
  }
  text = text.replace(/\s+/g, " ").trim();
  // Cut by characters, not UTF-16 units, so a letter outside the basic plane is never split.
  const chars = Array.from(text);
  return chars.length > GIFT_MESSAGE_MAX_LENGTH ? chars.slice(0, GIFT_MESSAGE_MAX_LENGTH).join("").trim() : text;
}

/** The cleaned gift note a Checkout Session carries, or "" when the buyer left it empty. */
export function giftMessageFromSession(session: Pick<Stripe.Checkout.Session, "custom_fields">): string {
  const field = session.custom_fields?.find((entry) => entry.key === GIFT_MESSAGE_FIELD_KEY);
  return field?.type === "text" ? cleanGiftMessage(field.text?.value) : "";
}

/** Notes this short say nothing about the buyer, and taking them out would garble the text around them. */
const SHORTEST_SCRUBBED = 4;
/** How much of the note's start counts as a cut-off copy at the end of a text. */
const SHORTEST_CUT_COPY = 8;

/** What stands in Printful's text, in a log line or the owner's email, where the gift note was. */
export const GIFT_NOTE_LABEL = "[gift note]";

/**
 * Where the gift note stands in a text, as stretches to hide (see hideStretches): as written, escaped
 * as JSON or HTML, and cut off at the end of the text (an error body is kept to its first 200
 * characters). None when there is no note, or one under four characters. Found in the text as
 * received, before anything else in it is masked, so the note is always found whole.
 */
export function giftMessageStretches(text: string, message: string | undefined): HiddenStretch[] {
  if (!message || message.length < SHORTEST_SCRUBBED) return [];
  const html = message
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
  const forms = Array.from(new Set([message, JSON.stringify(message).slice(1, -1), html]));
  const found = forms.flatMap((form) => stretchesOf(text, form, GIFT_NOTE_LABEL));
  // A copy cut off by the end of the text: the longest start of each form that the text ends with.
  for (const form of forms) {
    for (let length = form.length - 1; length >= SHORTEST_CUT_COPY; length--) {
      if (text.endsWith(form.slice(0, length))) {
        found.push({ start: text.length - length, end: text.length, label: GIFT_NOTE_LABEL });
        break;
      }
    }
  }
  return found;
}

/**
 * Text with the gift note taken out, for anything that may be logged (Printful's error text can
 * quote the order back). For Printful's text, maskPrintfulSecrets does this together with masking
 * the key and other secrets, so neither stops the other.
 */
export function withoutGiftMessage(text: string, message: string | undefined): string {
  return hideStretches(text, giftMessageStretches(text, message));
}
