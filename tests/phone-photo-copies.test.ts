import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { LIST_PATH, PHOTO_DIR, SIZED_DIR, SOURCES_PATH, checkPhoneCopies, makePhoneCopies } from "../scripts/make-phone-photos";

/*
 * Phone-sized photo copies made with the product, not by a step someone has to remember (9 December 2026).
 * `chaos sell` runs scripts/make-phone-photos.ts after it adds a product's photos; the build (locally and on
 * Vercel) runs its check, which names every photo that is new, replaced, or missing a copy since copies were made.
 * A photo is known by its SHA-256, not its file time, so a replaced photo is caught on a fresh checkout too.
 */

test("the shop's photos all have current phone copies (else run npm run phone-photos)", () => {
  assert.deepEqual(checkPhoneCopies("."), []);
});

test("the build and the design tool's sell step run it", () => {
  const scripts = JSON.parse(fs.readFileSync("package.json", "utf8")).scripts as Record<string, string>;
  assert.match(scripts.prebuild, /check:phone-photos/);
  assert.match(scripts["vercel-build"], /check:phone-photos && next build/);
  assert.match(scripts["check:phone-photos"], /make-phone-photos\.ts --check/);
  const chaos = fs.readFileSync("scripts/chaos-monkeys/chaos.ts", "utf8");
  const sell = chaos.slice(chaos.indexOf("async function sell("));
  assert.ok(sell.indexOf("makePhoneCopies()") > 0 && sell.indexOf("makePhoneCopies()") < sell.indexOf("verifySite()"));
});

/** A photo that WebP shrinks well below its PNG size, so every copy is kept. */
const photo = (seed: number, width = 900) =>
  sharp({ create: { width, height: Math.round(width * 1.25), channels: 3, background: "#000", noise: { type: "gaussian", mean: 100 + seed, sigma: 40 } } })
    .png()
    .toBuffer();

test("a new, replaced or removed photo, or a lost copy, is named by the check and put right by the maker", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "phone-photos-"));
  try {
    fs.mkdirSync(path.join(root, PHOTO_DIR), { recursive: true });
    fs.mkdirSync(path.join(root, "app/data"), { recursive: true });
    const put = async (name: string, seed: number) => fs.writeFileSync(path.join(root, PHOTO_DIR, name), await photo(seed));
    await put("tee-black.png", 1);
    await put("tee-white.png", 2);

    // New photos: named, then made.
    assert.deepEqual(checkPhoneCopies(root), ["tee-black.png: new photo, no phone copies made yet", "tee-white.png: new photo, no phone copies made yet"]);
    const first = await makePhoneCopies(root);
    assert.deepEqual(first.made, ["tee-black.png", "tee-white.png"]);
    assert.deepEqual(checkPhoneCopies(root), []);
    const list = JSON.parse(fs.readFileSync(path.join(root, LIST_PATH), "utf8"));
    assert.deepEqual(list, { "tee-black.png": [384, 640, 1080], "tee-white.png": [384, 640, 1080] });
    const copy = (name: string, width: number) => path.join(root, SIZED_DIR, String(width), `${name}.webp`);
    assert.equal((await sharp(copy("tee-black", 384)).metadata()).width, 384);
    assert.equal((await sharp(copy("tee-black", 1080)).metadata()).width, 900, "never wider than the photo");

    // A replaced photo: named, and only it gets new copies.
    const whiteBefore = fs.readFileSync(copy("tee-white", 640));
    const blackBefore = fs.readFileSync(copy("tee-black", 640));
    await put("tee-black.png", 30);
    assert.deepEqual(checkPhoneCopies(root), ["tee-black.png: photo replaced since its phone copies were made"]);
    assert.deepEqual((await makePhoneCopies(root)).made, ["tee-black.png"]);
    assert.ok(fs.readFileSync(copy("tee-white", 640)).equals(whiteBefore), "other photos' copies are left as they are");
    assert.ok(!fs.readFileSync(copy("tee-black", 640)).equals(blackBefore), "the replaced photo's copies are new");
    assert.deepEqual(checkPhoneCopies(root), []);

    // A lost copy, and a copy that belongs to no photo.
    fs.rmSync(copy("tee-white", 640));
    fs.writeFileSync(copy("stray", 384), "x");
    assert.deepEqual(checkPhoneCopies(root), ["tee-white.png: 640 px copy missing", `${SIZED_DIR}/384/stray.webp: a copy no listed photo has`]);
    const fixed = await makePhoneCopies(root);
    assert.deepEqual(fixed.made, ["tee-white.png"]);
    assert.deepEqual(fixed.removed, [`${SIZED_DIR}/384/stray.webp`]);
    assert.deepEqual(checkPhoneCopies(root), []);

    // A removed photo: named, and its copies go.
    fs.rmSync(path.join(root, PHOTO_DIR, "tee-white.png"));
    assert.deepEqual(checkPhoneCopies(root), ["tee-white.png: recorded, but the photo is gone"]);
    const gone = await makePhoneCopies(root);
    assert.deepEqual(gone.removed, [384, 640, 1080].map((w) => `${SIZED_DIR}/${w}/tee-white.webp`));
    assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(root, SOURCES_PATH), "utf8"))), ["tee-black.png"]);
    assert.deepEqual(checkPhoneCopies(root), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("the list keeps the Python script's layout, so an unchanged list stays byte for byte", () => {
  const text = fs.readFileSync(LIST_PATH, "utf8");
  assert.match(text, /^\{\n"[^"]+": \[\n384,\n640/);
  assert.ok(text.endsWith("]\n}\n"));
});
