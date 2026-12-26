import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

/*
 * iPhones zoom the page in when a shopper opens a box whose text is under 16 pixels, and leave it zoomed. So every
 * box to type in or pick from is text-base (16px) or larger, at every width: a phone held sideways is wider than "sm".
 */

/** Boxes no phone zooms in on or no shopper meets: ticks, the bots' trap, and the game's notes (?debug=1 only). */
const LEFT_OUT = /type="(checkbox|radio|hidden)"|tabIndex=\{-1\}|id="mark-note"|value=\{notes\}/;

test("every box a shopper can open on a phone has text of at least 16 pixels", () => {
  let checked = 0;
  for (const file of readdirSync("app", { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".tsx"))) {
    // A tag ends at the first ">" that isn't an arrow function's.
    for (const tag of readFileSync(`app/${file}`, "utf8").match(/<(?:select|textarea|input)\b[\s\S]*?(?<!=)>/g) ?? []) {
      if (LEFT_OUT.test(tag)) continue;
      const large = /(?<![\w:-])text-(base|lg|\d?xl)\b/.test(tag) && !/\btext-(xs|sm)\b/.test(tag);
      assert.ok(large, `app/${file}: give this box text-base, or iPhones zoom in on it:\n${tag}`);
      checked += 1;
    }
  }
  assert.ok(checked >= 10, `only ${checked} boxes found`);
});
