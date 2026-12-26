import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import postcss from "postcss";
import tailwindcss from "tailwindcss";

// Every page asks for its lettering ahead of its style sheet, so on a weak signal it shows only after both. Two of the
// four files held a lighter headline weight that few pages use and a heavier one that none does.

const layout = readFileSync("app/layout.tsx", "utf8");
const faces = Array.from(layout.matchAll(/Barlow_Condensed\(\{([^}]*)\}\)/g), ([, options]) => ({
  weights: (/weight: ([^\n]*)/.exec(options)?.[1].match(/\d+/g) ?? []).map(Number),
  first: !/preload: false/.test(options),
  variable: /variable: '([^']+)'/.exec(options)?.[1],
}));

/** The font-weight the built style sheet gives each selector set in the headline face. */
async function headlineWeights() {
  const css = await postcss([tailwindcss("./tailwind.config.js")]).process(readFileSync("app/globals.css", "utf8"), { from: "app/globals.css" });
  // One selector's declarations can be spread over several rules.
  const rules: Record<string, Record<string, string>> = {};
  css.root.walkRules((rule) => {
    if (rule.parent?.type === "root") rule.walkDecls((decl) => void ((rules[rule.selector] ??= {})[decl.prop] = decl.value));
  });
  const weights: Record<string, number> = {};
  for (const [selector, rule] of Object.entries(rules))
    if (/--font-display/.test(rule["font-family"] ?? "") && !/^\.font-/.test(selector)) weights[selector] = Number(rule["font-weight"]);
  return weights;
}

test("only the weight that headlines use is fetched ahead of every page", async () => {
  assert.deepEqual(faces.filter((face) => face.first).map((face) => face.weights), [[800]]);
  const weights = await headlineWeights();
  assert.ok("h1" in weights && ".display-heading" in weights, "the headline rules were found");
  for (const [selector, weight] of Object.entries(weights)) assert.equal(weight, 800, selector);
});

test("the lighter weight is there for the pages that show it, and nothing asks for a heavier one", () => {
  assert.deepEqual(faces.flatMap((face) => face.weights).sort(), [700, 800]);
  for (const face of faces) assert.equal(face.variable, "--font-display");
  assert.match(layout, /<body className=\{`[^`]*\$\{barlowCondensed\.variable\} \$\{barlowCondensedBold\.variable\}`\}>/);
  const files = readdirSync("app", { recursive: true, encoding: "utf8" }).filter((file) => /\.(tsx|css)$/.test(file));
  for (const file of files) assert.doesNotMatch(readFileSync(`app/${file}`, "utf8"), /\bfont-black\b|font-weight: ?900|fontWeight: ?["']?900/, file);
});
