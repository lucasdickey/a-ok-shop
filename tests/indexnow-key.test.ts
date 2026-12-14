import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import robots from "@/app/robots";

/*
 * IndexNow (indexnow.org, used by Bing and others) lets the shop tell search engines about its pages.
 * An engine trusts a submission only if https://a-ok.ai/<key>.txt answers with the key itself, so the
 * key lives in public/ as a file named after it. The key is public by design. If it is ever changed,
 * rename the file and its contents together, and submit with the new key.
 */

const keyFiles = readdirSync(path.join(process.cwd(), "public")).filter((name) => /^[a-f0-9]{32}\.txt$/.test(name));

test("public/ holds one IndexNow key file whose contents are its own name", () => {
  assert.equal(keyFiles.length, 1, `expected one key file, found ${keyFiles.join(", ") || "none"}`);
  const [file] = keyFiles;
  const key = readFileSync(path.join(process.cwd(), "public", file), "utf8");
  assert.equal(key, file.replace(/\.txt$/, ""));
  assert.match(key, /^[a-zA-Z0-9-]{8,128}$/);
});

test("robots.txt lets search engines read the key file", () => {
  const rules = robots().rules;
  const disallowed = (Array.isArray(rules) ? rules : [rules]).flatMap((rule) => rule.disallow ?? []);
  for (const file of keyFiles) {
    assert.ok(!disallowed.some((prefix) => `/${file}`.startsWith(prefix)), `robots.txt blocks /${file}`);
  }
});
