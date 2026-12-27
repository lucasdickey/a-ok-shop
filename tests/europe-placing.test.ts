import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { getAgentProducts } from "@/app/lib/catalog";
import { europeShortLine, longestBusinessDays } from "@/app/lib/delivery-time";
import { EUROPE_COLORS, TWO_WEEKS_BUSINESS_DAYS, fitsTwoWeeks, heldEuropeCountries, openEuropeCountries } from "@/app/lib/europe";
import { CHECKING_BUSINESS_DAYS, PLACING_BUSINESS_DAYS, europePlacingBusinessDays } from "@/app/lib/placing";
import { europePlacingDays, europeVariantIds, placingBusinessDays } from "@/app/lib/placing-days";

/*
 * Norway, too slow while orders are placed by hand, opens by itself once automatic Printful orders
 * are fully on for every piece that may ship to Europe: the build works the wait out from the shop's
 * settings (europePlacingDays) and puts it in the site's code (europePlacingBusinessDays), so the
 * browser and the server agree, and nobody edits the hand-placing figure.
 */

/** Every setting the automatic order path needs, with made-up values. */
const ALL_ON: Record<string, string> = {
  STRIPE_SECRET_KEY: "sk_live_NEVER_PRINT_1",
  STRIPE_WEBHOOK_SECRET_1: "whsec_NEVER_PRINT_2",
  PRINTFUL_API_TOKEN: "pf_NEVER_PRINT_3",
  REDIS_URL: "redis://user:NEVER_PRINT_4@redis.example:6379",
  PRINTFUL_AUTO_CONFIRM: "true",
  PRINT_FILES_GITHUB_TOKEN: "github_pat_NEVER_PRINT_5",
};

const BUILD_FIGURE = "AOK_EUROPE_PLACING_DAYS";
const saved = process.env[BUILD_FIGURE];

function setBuildFigure(value: string | undefined) {
  if (value === undefined) delete process.env[BUILD_FIGURE];
  else process.env[BUILD_FIGURE] = value;
}

/** What the build writes about the print-files key: when it ends, or "" unless GitHub accepted it. */
const KEY_ENDS = "AOK_PRINT_FILES_KEY_ENDS";
beforeEach(() => void (process.env[KEY_ENDS] = "never"));

afterEach(() => {
  setBuildFigure(saved);
  delete process.env[KEY_ENDS];
});

/** Node options that put this in place of GitHub in the build's child process, so nothing leaves the test. */
const inPlaceOfGitHub = (answer: string) =>
  `--import=data:text/javascript,${encodeURIComponent(`globalThis.fetch = async (url) => { if (!url.startsWith("https://api.github.com/")) throw new Error(url); ${answer} };`)}`;

const colorOf = (node: { selectedOptions?: Array<{ name: string; value: string }> }) =>
  node.selectedOptions?.find((option) => option.name.toLowerCase() === "color")?.value ?? "";

test("the hand-placing wait lives in one place, and the Europe wait is that wait until the build says 0", () => {
  assert.equal(PLACING_BUSINESS_DAYS, 2, "the hand-placing wait changed: check the wording still reads well");
  setBuildFigure(undefined);
  assert.equal(europePlacingBusinessDays(), PLACING_BUSINESS_DAYS);
  setBuildFigure("0");
  assert.equal(europePlacingBusinessDays(), 0);
  // Anything but the build's exact "0" counts as placed by hand.
  for (const value of ["", "2", "1", " 0", "00", "false", "true", "-1"]) {
    setBuildFigure(value);
    assert.equal(europePlacingBusinessDays(), PLACING_BUSINESS_DAYS, JSON.stringify(value));
  }
});

test("the items that may ship to Europe are exactly the products and colors in EUROPE_COLORS that are on sale", () => {
  const ids = new Set(europeVariantIds());
  assert.ok(ids.size > 0);
  const expected = new Set<string>();
  const handlesSeen = new Set<string>();
  for (const product of getAgentProducts()) {
    const colors = (EUROPE_COLORS[product.handle] ?? []).map((color) => color.toLowerCase());
    for (const { node } of product.variants.edges) {
      if (node.availableForSale && colors.includes(colorOf(node).toLowerCase())) {
        expected.add(node.id);
        handlesSeen.add(product.handle);
      }
    }
  }
  assert.deepEqual(Array.from(ids).sort(), Array.from(expected).sort());
  // Every entry of the Europe list is on sale in at least one of its colors, so none is skipped quietly.
  assert.deepEqual(Array.from(handlesSeen).sort(), Object.keys(EUROPE_COLORS).sort());
});

test("Europe's wait is short only when every setting is on and every Europe item goes to Printful by itself", () => {
  assert.equal(europePlacingDays({}), PLACING_BUSINESS_DAYS, "nothing set: placed by hand");
  for (const name of Object.keys(ALL_ON)) {
    const env = { ...ALL_ON };
    delete env[name];
    assert.equal(europePlacingDays(env), PLACING_BUSINESS_DAYS, `without ${name}`);
  }
  process.env[KEY_ENDS] = "";
  assert.equal(europePlacingDays(ALL_ON), PLACING_BUSINESS_DAYS, "GitHub refused the print-files key");
  process.env[KEY_ENDS] = "never";
  assert.equal(europePlacingDays(ALL_ON), CHECKING_BUSINESS_DAYS, "every setting on: every Europe item goes by itself today");
  // The same answer, item by item, as each order's own delivery time gives (app/lib/placing-days.ts):
  // once Europe's wait is short, no order to Europe can still wait to be placed by hand.
  assert.equal(placingBusinessDays(europeVariantIds(), ALL_ON), CHECKING_BUSINESS_DAYS);
  // The whole shop may still have items placed by hand; Norway doesn't wait on those.
  assert.ok(europePlacingDays(ALL_ON) <= placingBusinessDays(null, ALL_ON));
});

test("Norway stays closed on the hand-placing wait and opens on the build's 0, and its time then fits two weeks", () => {
  setBuildFigure(undefined);
  assert.deepEqual(openEuropeCountries({ NO: "true", GB: "true" }), ["GB"]);
  assert.deepEqual(heldEuropeCountries({ NO: "true" }), ["NO"]);
  assert.equal(fitsTwoWeeks("NO"), false);
  assert.match(europeShortLine("NO"), /Allow up to 12 business days\.$/);

  setBuildFigure("0");
  assert.deepEqual(openEuropeCountries({ NO: "true", GB: "true" }), ["GB", "NO"]);
  assert.deepEqual(heldEuropeCountries({ NO: "true" }), []);
  assert.equal(fitsTwoWeeks("NO"), true);
  assert.equal(longestBusinessDays("NO", europePlacingBusinessDays()), TWO_WEEKS_BUSINESS_DAYS);
  assert.match(europeShortLine("NO"), /Allow up to 10 business days\.$/);
  // Its setting still decides: the build's 0 opens nothing that is off.
  assert.deepEqual(openEuropeCountries({}), []);
  assert.deepEqual(openEuropeCountries({ NO: "false" }), []);
});

test("the build works the figure out from the settings, and a value set by hand under its name is ignored", () => {
  const require = createRequire(import.meta.url);
  const configPath = require.resolve("../next.config.js");
  const keep = { ...process.env };
  try {
    // The check runs in a child process with this environment: none of the automatic-order settings.
    for (const name of Object.keys(ALL_ON)) delete process.env[name];
    delete process.env.STRIPE_WEBHOOK_SECRET;
    delete process.env.STRIPE_WEBHOOK_SECRET_2;
    delete process.env.PRINTFUL_FILE_BASE_URL;
    process.env[BUILD_FIGURE] = "0";
    delete require.cache[configPath];
    assert.deepEqual(require(configPath).env, { [BUILD_FIGURE]: String(PLACING_BUSINESS_DAYS), [KEY_ENDS]: "" });

    // Every setting on: both figures now follow what GitHub says about the print-files key.
    Object.assign(process.env, ALL_ON);
    const ending = `return new Response("[]", { headers: { "github-authentication-token-expiration": "2099-01-13 14:02:33 UTC" } });`;
    for (const [answer, days, ends] of [
      [`return new Response("[]");`, "1", "never"],
      [ending, "1", "2099-01-13T14:02:33.000Z"],
      [ending.replace("2099", "2020"), "2", "2020-01-13T14:02:33.000Z"],
      [ending.replace("2099-01-13 14:02:33 UTC", "soon"), "2", ""],
      [`return new Response("", { status: 404 });`, "2", ""],
      [`return new Response("", { status: 401 });`, "2", ""],
      [`return new Response("", { status: 503 });`, "2", ""],
      [`throw new Error("no network");`, "2", ""],
    ]) {
      process.env.NODE_OPTIONS = inPlaceOfGitHub(answer);
      delete require.cache[configPath];
      assert.deepEqual(require(configPath).env, { [BUILD_FIGURE]: days, [KEY_ENDS]: ends }, answer);
    }
  } finally {
    for (const name of Object.keys(process.env)) if (!(name in keep)) delete process.env[name];
    Object.assign(process.env, keep);
    delete require.cache[configPath];
  }
});

test("if the build's check fails or prints anything but digits, the figure is still set, to the hand-placing wait", () => {
  const require = createRequire(import.meta.url);
  const configPath = require.resolve("../next.config.js");
  const childProcess = require("node:child_process") as { execFileSync: (...args: unknown[]) => unknown };
  const realExecFileSync = childProcess.execFileSync;
  const keep = { ...process.env };
  const configWith = (check: () => unknown) => {
    childProcess.execFileSync = check;
    delete require.cache[configPath];
    return require(configPath).env;
  };
  try {
    // A value set by hand under the figure's name, with every setting on: none of it may reach the server.
    Object.assign(process.env, ALL_ON);
    process.env[BUILD_FIGURE] = "0";
    const hand = { [BUILD_FIGURE]: String(PLACING_BUSINESS_DAYS), [KEY_ENDS]: "" };
    assert.deepEqual(
      configWith(() => {
        throw new Error("the check couldn't run");
      }),
      hand
    );
    assert.deepEqual(configWith(() => "Error: something went wrong\n"), hand);
    assert.deepEqual(configWith(() => ""), hand);
    assert.deepEqual(configWith(() => " 0 x"), hand);
    assert.deepEqual(configWith(() => "0"), hand);
    assert.deepEqual(configWith(() => "0\nyes\n"), hand);
    // The check's own answer still goes through.
    assert.deepEqual(configWith(() => "0\nnever\n"), { [BUILD_FIGURE]: "0", [KEY_ENDS]: "never" });
    assert.deepEqual(configWith(() => "2\n\n"), hand);
  } finally {
    childProcess.execFileSync = realExecFileSync;
    for (const name of Object.keys(process.env)) if (!(name in keep)) delete process.env[name];
    Object.assign(process.env, keep);
    delete require.cache[configPath];
  }
});

test("next.config.js's hand-placing fallback is the shop's hand-placing wait", () => {
  const config = readFileSync("next.config.js", "utf8");
  assert.ok(config.includes(`const HAND_PLACING_DAYS = '${PLACING_BUSINESS_DAYS}';`));
  assert.ok(
    config.includes("env: { AOK_EUROPE_PLACING_DAYS: europePlacingDays, AOK_PRINT_FILES_KEY_ENDS: printFilesKeyEnds },"),
    "both are always set"
  );
});
