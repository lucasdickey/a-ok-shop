import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { buildGoogleFeedXml, googlePhotoLink } from "@/app/lib/google-feed";
import { isDrawnMockup, needsDrawnMockupBadge } from "@/app/lib/drawn-mockup";
import savedRecord from "@/app/data/google-feed-photos.json";
import {
  checkGoogleFeedPhotos,
  googleFeedPhotoPaths,
  recordGoogleFeedPhotos,
  GOOGLE_FEED_PHOTO_RECORD,
  type GoogleFeedPhotoRecord,
} from "../scripts/google-feed-photos";

/*
 * No picture with a burned-in label goes to Google, and Google shows each photo as it is now.
 *
 * Drawn mockups carry a "DRAWN MOCKUP · NOT A PHOTO" stamp: a red box with white letters near the top left. Google's
 * image rules turn away text over a product photo, and a shopper reading "not a photo" is unlikely to click. The feed
 * leaves out photos whose alt text says "Drawn mockup", so this looks at the pictures themselves.
 *
 * On 17 Dec 2026 Merchant Center showed the Refusal tee (Green) with that stamp although its file had been a model
 * photo since 15 Dec (#310 replaced the drawn mockup under the same name): Google keeps its copy by address. So a photo
 * replaced under the same name gets a new address in the XML (googlePhotoLink), and the record of every feed photo's
 * hash (scripts/google-feed-photos.ts) fails here when a photo changes without one.
 */

type CatalogImage = { url: string; altText?: string | null };
const catalog = JSON.parse(fs.readFileSync("product-catalog.json", "utf8")) as {
  products: { edges: { node: { images: { edges: { node: CatalogImage }[] } } }[] };
};
const catalogImages = catalog.products.edges.flatMap(({ node }) => node.images.edges.map((edge) => edge.node));
const drawnMockups = Array.from(new Set(catalogImages.filter((image) => /^drawn mockup\b/i.test(image.altText ?? "")).map((image) => image.url)));

/** Share of pixels in a box, given as fractions of the picture's width and height, that pass a colour test. */
type Box = [x0: number, x1: number, y0: number, y1: number];
const isStampRed = (r: number, g: number, b: number) => r > 150 && g < 70 && b < 80;
const isWhite = (r: number, g: number, b: number) => r > 220 && g > 220 && b > 220;

/**
 * Whether a picture carries the drawn-mockup stamp, by its pixels: at 6–54% across and 13–17% down (where every
 * stamped mockup has it), mostly the stamp's red with some white letters, and no red just above (a red shirt or hood
 * there is red above too, and has no white letters). On 17 Dec 2026 this told the stamped mockups from all 272
 * product pictures in public/images/products, with no other picture over half red in the box.
 */
async function hasStamp(file: string): Promise<boolean> {
  const { data, info } = await sharp(file).flatten({ background: "#ffffff" }).raw().toBuffer({ resolveWithObject: true });
  const share = ([x0, x1, y0, y1]: Box, pass: (r: number, g: number, b: number) => boolean) => {
    let hits = 0;
    let all = 0;
    for (let y = Math.round(y0 * info.height); y < Math.round(y1 * info.height); y++) {
      for (let x = Math.round(x0 * info.width); x < Math.round(x1 * info.width); x++) {
        const i = (y * info.width + x) * info.channels;
        all++;
        if (pass(data[i], data[i + 1], data[i + 2])) hits++;
      }
    }
    return all ? hits / all : 0;
  };
  const stamp: Box = [0.07, 0.53, 0.132, 0.164];
  const above: Box = [0.07, 0.53, 0.11, 0.122];
  return share(stamp, isStampRed) >= 0.5 && share(stamp, isWhite) >= 0.05 && share(above, isStampRed) <= 0.1;
}

const photoFile = (url: string) => `public${url}`;
const record: GoogleFeedPhotoRecord = savedRecord;

test("no photo Google's feed sends carries the drawn-mockup stamp, whatever its alt text", async () => {
  const photos = googleFeedPhotoPaths();
  assert.ok(photos.length >= 183, `${photos.length} photos, the 183 of 17 Dec 2026 or more`);
  const stamped: string[] = [];
  for (const photo of photos) if (await hasStamp(photoFile(photo))) stamped.push(photo);
  assert.deepEqual(stamped, [], "a stamped picture needs a real photo before its colour goes to Google");
});

test("the stamp check finds the stamp on the catalog's stamped drawn mockups, and on a photo stamped like them", async () => {
  const found: string[] = [];
  for (const url of drawnMockups) if (await hasStamp(photoFile(url))) found.push(url);
  // The cap's three drawings carry no stamp, and the long-sleeve tees' drawings say "Drawn mockup · not a photo" in small
  // grey letters at the bottom instead; the nine tees and hoodies of 17 Dec 2026 carry the red stamp.
  assert.ok(found.length >= 9, `found ${found.length}: ${found.join(", ")}`);
  for (const url of drawnMockups.filter((u) => !/-cap-|-long-sleeve-tee-/.test(u))) assert.ok(found.includes(url), url);

  // A model photo with the stamp drawn over it, as a stamped file under another name or alt text would be.
  const clean = photoFile("/images/products/a-ok-refusal-tee-green.webp");
  assert.equal(await hasStamp(clean), false);
  const { width = 0, height = 0 } = await sharp(clean).metadata();
  const label = Buffer.from(
    `<svg width="${width}" height="${height}"><rect x="${0.062 * width}" y="${0.128 * height}" width="${0.474 * width}" height="${0.04 * height}" rx="8" fill="#c8102e"/>` +
      `<text x="${0.08 * width}" y="${0.158 * height}" font-family="sans-serif" font-weight="bold" font-size="${0.024 * height}" fill="#ffffff">DRAWN MOCKUP · NOT A PHOTO</text></svg>`
  );
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stamp-"));
  const stamped = path.join(dir, "stamped.png");
  await sharp(clean).composite([{ input: label }]).png().toFile(stamped);
  assert.equal(await hasStamp(stamped), true);
});

test("a product card's \"Drawn mockup\" badge goes on exactly the drawings with no stamp painted in", async () => {
  // app/lib/drawn-mockup.ts lists the stamped drawings by address; a wrong entry would leave a drawing unlabelled on
  // its card, or label a stamped one twice.
  const drawings = Array.from(
    new Map(catalogImages.filter((image) => isDrawnMockup(image)).map((image) => [image.url, image])).values()
  );
  assert.ok(drawings.length >= 21, `${drawings.length} drawings`);
  const wrong: string[] = [];
  for (const image of drawings) {
    if ((await hasStamp(photoFile(image.url))) === needsDrawnMockupBadge(image)) wrong.push(image.url);
  }
  assert.deepEqual(wrong, [], "stamped drawings are listed in app/lib/drawn-mockup.ts, unstamped ones are not");
});

test("the record of Google's feed photos matches every photo the feed sends", () => {
  assert.deepEqual(checkGoogleFeedPhotos("."), [], "run npm run google-feed-photos, then commit");
});

/**
 * Google left the white Key Rotation tee's photo on "In progress" at its first new address (?v=4a5dbcdac171), so while
 * its file is unchanged it has a second one: the next 12 characters of its hash.
 */
const REFETCHED = "/images/products/a-ok-key-rotation-tee-white.webp";
const STUCK_HASH = "4a5dbcdac171d31865d7a04b29d077f07602b658df3c2d8883de693fe381a950";

const feedPhotoLinks = () =>
  Array.from(buildGoogleFeedXml().matchAll(/<g:(?:additional_)?image_link>([^<]+)<\/g:(?:additional_)?image_link>/g), (m) =>
    m[1].replace(/&amp;/g, "&")
  );

test("in Google's XML, a replaced photo has a new address and every other photo its plain one", () => {
  const links = feedPhotoLinks();
  assert.ok(links.length > 0);
  for (const link of links) {
    const url = new URL(link);
    const hash = record.photos[url.pathname];
    const version = hash === STUCK_HASH ? hash.slice(12, 24) : hash.slice(0, 12);
    if (record.replaced.includes(url.pathname)) assert.equal(url.search, `?v=${version}`, link);
    else assert.equal(url.search, "", link);
  }
  // The All Angles tee's White photo, replaced on 13-14 Dec 2026, is one.
  const white = links.filter((link) => link.includes("/images/products/a-ok-all-angles-tee-white-front.webp"));
  assert.ok(white.length >= 5, `${white.length} All Angles White sizes show its photo`);
  for (const link of white) assert.match(link, /\?v=[0-9a-f]{12}$/);
});

test("the white Key Rotation tee's photo, stuck at Google under its first new address, goes with a second one", () => {
  // Merchant Center showed "Missing image / In progress" for items …841 and …843 from the 19 Dec 2026 fetch to at least
  // 20 Dec 01:07 UTC, with no warning, while 10 other photos given new addresses the same day showed within an hour.
  // The shop holds this picture back now (isHeldBackPhoto), so no item carries it; its address is settled if one does again.
  const white = [googlePhotoLink(`https://a-ok.ai${REFETCHED}`), ...feedPhotoLinks().filter((link) => new URL(link).pathname === REFETCHED)];
  for (const link of white) {
    assert.match(link, /\?v=[0-9a-f]{12}$/, "the same shape as every other new address");
    assert.doesNotMatch(link, /\?v=4a5dbcdac171$/, "not the address Google left stuck");
  }
  // While the file is the one Google left stuck, that address is the next 12 characters of its hash. Once the picture
  // is replaced, its new hash gives it the usual new address (checked for every photo in the test above).
  if (record.photos[REFETCHED] === STUCK_HASH) for (const link of white) assert.ok(link.endsWith("?v=d31865d7a04b"), link);
});

test("the photos replaced on 13-14 Dec 2026, before the record began, go to Google with a new address", () => {
  // Google's feed went live on 11 Dec; these pictures changed under the same name on 13-14 Dec (#240, #245, #254,
  // #262, #274), before #320 made the record. On 18 Dec Merchant Center still showed the old Blueprint Team Royal and
  // 2034 Prophecy pictures. Typewriter Beige (#262) already showed its new picture, so it keeps its address.
  const replacedBeforeRecord = [
    "1984-ape-0.png",
    "1984-ape-black-front.webp",
    "1984-ape-white-front.webp",
    "a-ok-all-angles-tee-natural-front.webp",
    "a-ok-all-angles-tee-white-front.webp",
    "a-ok-all-angles-tee-yellow-front.webp",
    "a-ok-baby-ape-little-operator-0.webp",
    "a-ok-baby-ape-little-operator-1.webp",
    "a-ok-blueprint-sweatshirt-team-royal-front.png",
    "a-ok-key-rotation-tee-white.webp",
    "ape-ocalypse-drip-dress-for-the-unknown-navy-back.webp",
    "ape-ocalypse-drip-dress-for-the-unknown-navy-front.webp",
  ].map((name) => `/images/products/${name}`);
  const sent = new Set(googleFeedPhotoPaths());
  for (const photo of replacedBeforeRecord) {
    if (!sent.has(photo)) continue; // a colour taken off sale no longer goes to Google
    assert.ok(record.replaced.includes(photo), `${photo} is marked replaced`);
  }
  assert.ok(replacedBeforeRecord.some((photo) => sent.has(photo)));
});

test("a photo replaced under the same name is marked replaced, and each replacement changes its address", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "google-feed-photos-"));
  fs.mkdirSync(path.join(root, "public/images/products"), { recursive: true });
  fs.mkdirSync(path.join(root, path.dirname(GOOGLE_FEED_PHOTO_RECORD)), { recursive: true });
  const photo = "/images/products/tee-red.webp";
  const write = (bytes: string) => fs.writeFileSync(path.join(root, "public", photo), bytes);
  const read = () => JSON.parse(fs.readFileSync(path.join(root, GOOGLE_FEED_PHOTO_RECORD), "utf8")) as GoogleFeedPhotoRecord;

  write("drawn mockup");
  assert.deepEqual(recordGoogleFeedPhotos(root, [photo]).added, [photo]);
  assert.deepEqual(read().replaced, []);
  assert.deepEqual(checkGoogleFeedPhotos(root, [photo]), []);

  write("model photo");
  assert.equal(checkGoogleFeedPhotos(root, [photo]).length, 1, "the test fails until the record is made again");
  assert.deepEqual(recordGoogleFeedPhotos(root, [photo]).replaced, [photo]);
  const first = read().photos[photo];
  assert.deepEqual(read().replaced, [photo]);

  write("better model photo");
  recordGoogleFeedPhotos(root, [photo]);
  assert.notEqual(read().photos[photo].slice(0, 12), first.slice(0, 12), "a new address again");

  assert.deepEqual(recordGoogleFeedPhotos(root, []).dropped, [photo]);
  assert.deepEqual(read(), { replaced: [], photos: {} });
});
