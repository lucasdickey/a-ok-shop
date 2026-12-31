import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import sharp from "sharp";
import { googleFeedItems } from "@/app/lib/google-feed";
import { AI_COMPOSITE, AI_EDITED, AI_GENERATED, digitalSourceType, markJpeg, markPhoto, markWebp } from "../scripts/chaos-monkeys/lib/ai-photo";
import { copyPath, jpegCopy } from "../scripts/make-feed-photos";

/*
 * Google Merchant Center: "All images created using generative AI must contain meta data indicating that the image
 * was AI-generated" (https://support.google.com/merchants/answer/6324350). So every photo an image model made carries
 * IPTC's Digital Source Type in its own file (scripts/chaos-monkeys/lib/ai-photo.ts), and no other photo does.
 *
 * Which photos an image model made comes from the records, not from how a photo looks:
 * - The design tool's model photos: `chaos print` has GPT-6-Astra draw a model wearing the garment, and `chaos sell`
 *   lists each as "<colour> <title>, worn by a model" (all-over prints: "… on a model") on a product whose print files
 *   are a design-tool run's (merch/<date>…). On 15 Dec 2026 each such photo in the feed was byte for byte a model photo
 *   in a-ok-print-files' merch/<run>/mockups/. Pictures the shop drew from print files say "Drawn mockup … not a photo".
 * - The garment on its own: the catalog says "<colour> <title>, on its own". A "-alone.webp" picture is an AI-made empty
 *   garment with the real print laid on it, so it carries IPTC's mark for a composite with an AI-made part, which
 *   Google's page names. Those of 23 December 2026 (EDITED_ALONE_UNTIL) carry the mark for a picture edited with AI
 *   instead. One `chaos print` has GPT-6-Astra draw whole carries the mark for an AI-made picture.
 * - AI_GENERATED_PHOTOS, AI_EDITED_PHOTOS and AI_COMPOSITE_PHOTOS below: older photos an image model made or changed, or
 *   an AI-made garment with the shop's print laid on it, each with the record that says so.
 * Older photos (Printful renders, recoloured photos, photos from before the design tool) have no such record and stay
 * unmarked; a photo found to be AI-made goes in the list with its record.
 */
// Baby Ape's pictures were made with an image tool, the shirt-only ones too; later the neck label was painted out of
// those two and their own print made smaller (#240, #406).
const AI_GENERATED_PHOTOS: Record<string, string> = Object.fromEntries(
  [0, 1, 2, 3, 4, 5].map((n) => [`/images/products/a-ok-baby-ape-little-operator-${n}.webp`, "the notes kept with the design's artwork"]),
);
const AI_EDITED_PHOTOS: Record<string, string> = {
  // artwork/all-angles-yellow/README.md: "Generated with the built-in imagegen tool from the existing white-front mockup".
  "/images/products/a-ok-all-angles-tee-yellow-front.webp": "artwork/all-angles-yellow/README.md",
};
// The shirts were made with an image tool; the shop's own print was laid on them later.
const AI_COMPOSITE_PHOTOS: Record<string, string> = {
  "/images/products/a-ok-all-angles-tee-white-front.webp": "the same shirt as the Baby Ape tee's white picture (#43)",
  "/images/products/a-ok-all-angles-tee-natural-front.webp": "the same shirt as the Baby Ape tee's natural picture (#43)",
  "/images/products/a-ok-transformer-unit-exploded-view-tee-0.webp": "the notes kept with the design's artwork (#406)",
};

/** The catalog's picture ids count up. The "-alone.webp" pictures up to this one, all of 23 December 2026, carry AI_EDITED. */
const EDITED_ALONE_UNTIL = 89500000002204;

type CatalogImage = { id: string; url: string; altText?: string | null };
type CatalogNode = { handle: string; printful?: { files?: Record<string, string> }; images: { edges: { node: CatalogImage }[] } };
const catalog = JSON.parse(fs.readFileSync("product-catalog.json", "utf8")) as { products: { edges: { node: CatalogNode }[] } };

const fromDesignTool = (product: CatalogNode) =>
  Object.values(product.printful?.files ?? {}).some((file) => /^merch\/\d{4}-\d\d-\d\d/.test(file));
const MODEL_PHOTO = /, (worn by a model|[^,]* on a model)$/;
const ON_ITS_OWN = /, on its own(:|$)/;

/** The mark each catalog photo should carry, by URL, or null. */
function expectedMark(product: CatalogNode, image: CatalogImage): string | null {
  if (AI_GENERATED_PHOTOS[image.url]) return AI_GENERATED;
  if (AI_EDITED_PHOTOS[image.url]) return AI_EDITED;
  if (AI_COMPOSITE_PHOTOS[image.url]) return AI_COMPOSITE;
  if (ON_ITS_OWN.test(image.altText ?? "")) {
    if (!image.url.endsWith("-alone.webp")) return AI_GENERATED;
    return Number(image.id.split("/").pop()) <= EDITED_ALONE_UNTIL ? AI_EDITED : AI_COMPOSITE;
  }
  return fromDesignTool(product) && MODEL_PHOTO.test(image.altText ?? "") ? AI_GENERATED : null;
}

const feedPhotos = new Set(
  googleFeedItems().flatMap((item) => [item.imageLink, ...item.additionalImageLinks]).map((url) => new URL(url).pathname)
);
const expected = new Map<string, string | null>();
for (const { node: product } of catalog.products.edges) {
  for (const { node: image } of product.images.edges) {
    if (feedPhotos.has(image.url) && !expected.has(image.url)) expected.set(image.url, expectedMark(product, image));
  }
}
const photoFile = (url: string) => `public${url}`;

test("every photo in the Google feed an image model made carries the mark, and no other photo does", () => {
  assert.equal(expected.size, feedPhotos.size, "every feed photo is a catalog photo");
  const marked = [...expected.values()].filter(Boolean).length;
  assert.ok(marked >= 138, `the feed's ${marked} AI-made photos include the 138 of 15 Dec 2026`);
  const wrong = [...expected]
    .map(([url, mark]) => ({ url, mark, found: digitalSourceType(fs.readFileSync(photoFile(url))) }))
    .filter(({ mark, found }) => found !== mark)
    .map(({ url, mark, found }) => `${url}: carries ${found ?? "no mark"}, should carry ${mark ?? "none"}`);
  assert.deepEqual(wrong, [], "mark a photo with: node scripts/chaos-monkeys/lib/ai-photo.ts generated|edited|composite <photo>");
});

test("drawn mockups are never marked as made by an image model", () => {
  const drawn = catalog.products.edges.flatMap(({ node }) => node.images.edges.map((edge) => edge.node))
    .filter((image) => /^Drawn mockup\b/.test(image.altText ?? ""));
  assert.ok(drawn.length > 0);
  for (const image of drawn) assert.equal(digitalSourceType(fs.readFileSync(photoFile(image.url))), null, image.url);
});

test("each marked photo's JPEG copy for the ChatGPT feed carries the same mark", () => {
  for (const [url, mark] of expected) {
    const copy = copyPath(url.split("/").pop() as string);
    if (url.endsWith(".webp") && fs.existsSync(copy)) assert.equal(digitalSourceType(fs.readFileSync(copy)), mark, copy);
  }
});

test("chaos print and chaos sell mark every model photo they make or bring into the shop", () => {
  const chaos = fs.readFileSync("scripts/chaos-monkeys/chaos.ts", "utf8");
  assert.equal(chaos.match(/writeFileSync\(path\.join\(dir, (m\.x|photo)\.web\), markPhoto\(await renderer\.render\(/g)?.length, 2);
  assert.equal(chaos.match(/writeFileSync\(path\.join\(SITE_DIR, relative\), markPhoto\(fs\.readFileSync\(/g)?.length, 2);
  assert.doesNotMatch(chaos, /copyFileSync\([^\n]*\.web as string\)/, "no model photo is copied into the shop unmarked");
});

/** Pixels, size and channels, as a decoder sees them. */
async function pixels(file: Buffer) {
  const { data, info } = await sharp(file).raw().toBuffer({ resolveWithObject: true });
  return { data: data.toString("base64"), width: info.width, height: info.height, channels: info.channels };
}

/** The WebP's image data chunk (VP8 or VP8L), whole. */
function imageChunk(file: Buffer): Buffer {
  for (let at = 12; at < file.length; ) {
    const size = file.readUInt32LE(at + 4);
    if (["VP8 ", "VP8L"].includes(file.toString("latin1", at, at + 4))) return file.subarray(at, at + 8 + size);
    at += 8 + size + (size & 1);
  }
  throw new Error("no image data");
}

const square = (alpha: number) =>
  sharp({ create: { width: 37, height: 23, channels: 4, background: { r: 200, g: 40, b: 30, alpha } } });

test("marking a WebP adds only metadata: the picture, its image data and its colour profile stay as they were", async () => {
  const shop = fs.readFileSync("public/images/products/a-ok-key-rotation-tee-red.webp"); // VP8X with a colour profile
  const samples = {
    "lossy, no VP8X": await square(1).webp({ quality: 80 }).toBuffer(),
    "lossless with see-through": await square(0.5).webp({ lossless: true }).toBuffer(),
    "lossy with see-through (VP8X, ALPH)": await square(0.5).webp({ quality: 80 }).toBuffer(),
    "a shop photo with a colour profile": Buffer.from(withoutMark(shop)),
  };
  for (const [name, before] of Object.entries(samples)) {
    const after = markWebp(before, AI_GENERATED);
    assert.equal(digitalSourceType(after), AI_GENERATED, name);
    assert.deepEqual(await pixels(after), await pixels(before), name);
    assert.ok(imageChunk(after).equals(imageChunk(before)), `${name}: image data byte for byte`);
    assert.equal(after.readUInt32LE(4), after.length - 8, `${name}: RIFF size`);
    assert.equal(after.toString("latin1", 12, 16), "VP8X", name);
    assert.equal(after[20] & 0x04, 0x04, `${name}: VP8X announces XMP`);
    const [beforeMeta, afterMeta] = await Promise.all([sharp(before).metadata(), sharp(after).metadata()]);
    assert.equal(afterMeta.hasAlpha, beforeMeta.hasAlpha, `${name}: see-through kept`);
    assert.ok((afterMeta.icc ?? Buffer.alloc(0)).equals(beforeMeta.icc ?? Buffer.alloc(0)), `${name}: colour profile kept`);
    assert.ok(afterMeta.xmp, `${name}: readers find the XMP`);
    assert.equal(markWebp(after, AI_GENERATED), after, `${name}: marking again changes nothing`);
  }
});

/** The shop photo without its mark, as it was before 15 Dec 2026: the XMP chunk dropped and VP8X's flag cleared. */
function withoutMark(file: Buffer): Buffer {
  const parts: Buffer[] = [];
  for (let at = 12; at < file.length; ) {
    const size = file.readUInt32LE(at + 4);
    const chunk = Buffer.from(file.subarray(at, at + 8 + size + (size & 1)));
    if (chunk.toString("latin1", 0, 4) === "VP8X") chunk[8] &= ~0x04;
    if (chunk.toString("latin1", 0, 4) !== "XMP ") parts.push(chunk);
    at += 8 + size + (size & 1);
  }
  const head = Buffer.from("RIFF\0\0\0\0WEBP", "latin1");
  const body = Buffer.concat(parts);
  head.writeUInt32LE(4 + body.length, 4);
  return Buffer.concat([head, body]);
}

test("marking a JPEG adds only an XMP segment after JFIF's", async () => {
  const before = await square(1).flatten().jpeg({ quality: 85, mozjpeg: true }).toBuffer();
  const after = markJpeg(before, AI_EDITED);
  assert.equal(digitalSourceType(after), AI_EDITED);
  assert.deepEqual(await pixels(after), await pixels(before));
  assert.equal(after.length > before.length, true);
  if (before[3] === 0xe0) assert.equal(after.readUInt16BE(2 + 2 + before.readUInt16BE(4)), 0xffe1, "APP1 right after APP0");
  assert.equal(markJpeg(after, AI_EDITED), after, "marking again changes nothing");
  assert.ok((await sharp(after).metadata()).xmp);
});

test("a photo with XMP of its own, or another mark, is refused rather than overwritten", async () => {
  const marked = markWebp(await square(1).webp().toBuffer(), AI_GENERATED);
  assert.throws(() => markWebp(marked, AI_EDITED), /XMP/);
  const withXmp = await square(1).webp().withXmp('<x:xmpmeta xmlns:x="adobe:ns:meta/"></x:xmpmeta>').toBuffer();
  assert.throws(() => markPhoto(withXmp, AI_GENERATED), /XMP/);
  const png = await square(1).png().toBuffer();
  assert.throws(() => markPhoto(png, AI_GENERATED), /WebP and JPEG/);
});

test("the ChatGPT feed's JPEG copy keeps a photo's mark, and an unmarked photo's copy gets none", async () => {
  const plain = await square(1).webp().toBuffer();
  assert.equal(digitalSourceType(await jpegCopy(plain)), null);
  assert.equal(digitalSourceType(await jpegCopy(markWebp(plain, AI_GENERATED))), AI_GENERATED);
  assert.equal(digitalSourceType(await jpegCopy(markWebp(plain, AI_EDITED))), AI_EDITED);
  assert.equal(digitalSourceType(await jpegCopy(markWebp(plain, AI_COMPOSITE))), AI_COMPOSITE);
});
