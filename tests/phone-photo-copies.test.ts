import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import {
  LIST_PATH,
  PHOTO_DIR,
  SIZED_DIR,
  SOURCES_PATH,
  WIDE_WIDTH,
  checkPhoneCopies,
  copyWidthsFor,
  keepsCopy,
  makePhoneCopies,
  photoNames,
} from "../scripts/make-phone-photos";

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
  assert.match(scripts["vercel-build"], /check:phone-photos && next build --webpack/);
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

/*
 * Wide photos (9 December 2026, with #150). A photo wider than a card's 7:8 box is drawn wider than the card, so it
 * also gets a copy up to 1920 px (its own width, if less), else a big phone loads the photo itself. These fail if the
 * maker stops making that copy, if clean-up or the check stop seeing the 1920 folder, or if a wide photo in the shop
 * is missing a 1920 copy that the 15% rule would keep.
 */

/** A noisy photo of any shape, so WebP keeps every copy. */
const shapedPhoto = (seed: number, width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: "#000", noise: { type: "gaussian", mean: 100 + seed, sigma: 40 } } })
    .png()
    .toBuffer();

test("a wide photo gets a 1920 copy when it is added or replaced, and loses it when removed", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "phone-photos-wide-"));
  try {
    fs.mkdirSync(path.join(root, PHOTO_DIR), { recursive: true });
    fs.mkdirSync(path.join(root, "app/data"), { recursive: true });
    const put = async (name: string, seed: number, width: number, height: number) =>
      fs.writeFileSync(path.join(root, PHOTO_DIR, name), await shapedPhoto(seed, width, height));
    const copy = (name: string, width: number) => path.join(root, SIZED_DIR, String(width), `${name}.webp`);
    const list = () => JSON.parse(fs.readFileSync(path.join(root, LIST_PATH), "utf8")) as Record<string, number[]>;
    await put("wide-tee.png", 1, 1200, 900); // 4:3, like Hallucination Club, and wider than 1080
    await put("card-tee.png", 2, 280, 320); // exactly 7:8: fits the box, no 1920 copy
    await put("square-tee.png", 3, 300, 294); // a little wider than 7:8, and narrower than 1080

    await makePhoneCopies(root);
    assert.deepEqual(list(), {
      "card-tee.png": [384, 640, 1080],
      "square-tee.png": [384, 640, 1080, WIDE_WIDTH],
      "wide-tee.png": [384, 640, 1080, WIDE_WIDTH],
    });
    assert.equal((await sharp(copy("wide-tee", WIDE_WIDTH)).metadata()).width, 1200, "never wider than the photo");
    assert.equal((await sharp(copy("square-tee", WIDE_WIDTH)).metadata()).width, 300);
    assert.ok(!fs.existsSync(copy("card-tee", WIDE_WIDTH)));
    assert.deepEqual(checkPhoneCopies(root), []);

    // Replaced: the 1920 copy is made again from the new photo.
    const before = fs.readFileSync(copy("wide-tee", WIDE_WIDTH));
    await put("wide-tee.png", 40, 1200, 900);
    assert.deepEqual((await makePhoneCopies(root)).made, ["wide-tee.png"]);
    assert.deepEqual(list()["wide-tee.png"], [384, 640, 1080, WIDE_WIDTH]);
    assert.ok(!fs.readFileSync(copy("wide-tee", WIDE_WIDTH)).equals(before), "the replaced photo's 1920 copy is new");

    // Replaced by a photo that fits the box: its old 1920 copy goes.
    await put("wide-tee.png", 41, 280, 320);
    assert.deepEqual((await makePhoneCopies(root)).removed, []);
    assert.deepEqual(list()["wide-tee.png"], [384, 640, 1080]);
    assert.ok(!fs.existsSync(copy("wide-tee", WIDE_WIDTH)));

    // A 1920 copy that no listed photo has is named, and removed.
    fs.writeFileSync(copy("stray", WIDE_WIDTH), "x");
    assert.deepEqual(checkPhoneCopies(root), [`${SIZED_DIR}/${WIDE_WIDTH}/stray.webp: a copy no listed photo has`]);
    assert.deepEqual((await makePhoneCopies(root)).removed, [`${SIZED_DIR}/${WIDE_WIDTH}/stray.webp`]);

    // A lost 1920 copy is named, and made again.
    fs.rmSync(copy("square-tee", WIDE_WIDTH));
    assert.deepEqual(checkPhoneCopies(root), [`square-tee.png: ${WIDE_WIDTH} px copy missing`]);
    assert.deepEqual((await makePhoneCopies(root)).made, ["square-tee.png"]);
    assert.ok(fs.existsSync(copy("square-tee", WIDE_WIDTH)));

    // Removed: every copy goes, the 1920 one too.
    fs.rmSync(path.join(root, PHOTO_DIR, "square-tee.png"));
    assert.deepEqual(
      (await makePhoneCopies(root)).removed,
      [384, 640, 1080, WIDE_WIDTH].map((w) => `${SIZED_DIR}/${w}/square-tee.webp`),
    );
    assert.deepEqual(checkPhoneCopies(root), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("every wide photo in the shop has its 1920 copy, unless the 15% rule drops it", async () => {
  const list = JSON.parse(fs.readFileSync(LIST_PATH, "utf8")) as Record<string, number[]>;
  const toRemake: string[] = [];
  let wide = 0;
  for (const name of photoNames(".")) {
    const { width, height } = await sharp(path.join(PHOTO_DIR, name)).metadata();
    assert.ok(width && height, `${name}: can't read its size`);
    const widths = list[name] ?? [];
    if (!copyWidthsFor(width, height).includes(WIDE_WIDTH)) {
      assert.ok(!widths.includes(WIDE_WIDTH), `${name}: fits a card's box, but has a 1920 copy`);
      continue;
    }
    wide++;
    if (widths.includes(WIDE_WIDTH)) continue;
    // No wider than 1080: its 1920 copy would be the same pixels as its 1080 copy, so it has both or neither.
    if (width <= 1080) assert.ok(!widths.includes(1080), `${name}: wide, has a 1080 copy but no 1920 copy (run npm run phone-photos)`);
    else toRemake.push(name);
  }
  assert.ok(wide >= 41, `only ${wide} wide photos found`);
  // Wider than 1080 and no 1920 copy: make that copy as the maker would, and the 15% rule must drop it again.
  const kept = await Promise.all(toRemake.map((name) => keepsCopy(".", name, WIDE_WIDTH)));
  const wrong = toRemake.filter((_, i) => kept[i]);
  assert.deepEqual(wrong, [], "wide, and a 1920 copy would be kept, but none is listed (run npm run phone-photos)");
});
