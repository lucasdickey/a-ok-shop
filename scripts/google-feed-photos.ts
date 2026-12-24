/**
 * The record of every photo Google's feed links (app/data/google-feed-photos.json): each photo's SHA-256, and which
 * photos were replaced under the same file name after the record had them.
 *
 * Google keeps its own copy of each picture by its address. A photo replaced under the same name goes on showing the
 * old picture in Google's listings: the Refusal tee's Green photo, a drawn mockup with a burned-in "DRAWN MOCKUP · NOT A
 * PHOTO" stamp until 15 Dec 2026, still showed the stamp in Merchant Center on 17 Dec. So Google's feed gives a photo
 * the record lists as replaced a new address (googlePhotoLink in app/lib/google-feed.ts), and Google fetches it anew.
 *
 *   npm run google-feed-photos                                                    record new and replaced photos
 *   node --import ./scripts/test/register.mjs scripts/google-feed-photos.ts --check   change nothing; name what is out of date
 *
 * tests/google-feed-photos.test.ts runs the check, so a photo replaced without a new record fails the tests.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { heldBackPhotos } from "@/app/lib/catalog";
import { googleFeedItems } from "@/app/lib/google-feed";

export const GOOGLE_FEED_PHOTO_RECORD = "app/data/google-feed-photos.json";

/** Photo path ("/images/products/tee-red.webp") → SHA-256 of its file; and the photos replaced since first recorded. */
export type GoogleFeedPhotoRecord = { replaced: string[]; photos: Record<string, string> };

const sha256 = (file: string) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const photoFile = (root: string, photo: string) => path.join(root, "public", photo);

/**
 * Every photo Google's feed links (main and additional), by path, sorted. Those the shop holds back (heldBackPhotos)
 * count too, so the record still knows which of them were replaced if they are shown again.
 */
export function googleFeedPhotoPaths(): string[] {
  const urls = googleFeedItems().flatMap((item) => [item.imageLink, ...item.additionalImageLinks]);
  const paths = [...urls.map((url) => new URL(url).pathname), ...heldBackPhotos().map(({ url }) => url)];
  return Array.from(new Set(paths)).sort();
}

function readRecord(root: string): GoogleFeedPhotoRecord {
  const file = path.join(root, GOOGLE_FEED_PHOTO_RECORD);
  return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as GoogleFeedPhotoRecord) : { replaced: [], photos: {} };
}

function writeRecord(root: string, record: GoogleFeedPhotoRecord): void {
  const sorted: GoogleFeedPhotoRecord = {
    replaced: [...record.replaced].sort(),
    photos: Object.fromEntries(Object.keys(record.photos).sort().map((photo) => [photo, record.photos[photo]])),
  };
  fs.writeFileSync(path.join(root, GOOGLE_FEED_PHOTO_RECORD), `${JSON.stringify(sorted, null, 1)}\n`);
}

/** What is out of date in the record, one line each; empty when it matches every photo Google's feed links. */
export function checkGoogleFeedPhotos(root: string, needed: readonly string[] = googleFeedPhotoPaths()): string[] {
  const record = readRecord(root);
  const problems: string[] = [];
  for (const photo of needed) {
    if (!record.photos[photo]) problems.push(`${photo}: in Google's feed, not recorded yet`);
    else if (record.photos[photo] !== sha256(photoFile(root, photo))) problems.push(`${photo}: replaced since recorded, so Google would keep showing the old picture`);
  }
  const wanted = new Set(needed);
  for (const photo of Object.keys(record.photos).filter((p) => !wanted.has(p)).sort()) problems.push(`${photo}: recorded, but no longer in Google's feed`);
  for (const photo of record.replaced.filter((p) => !record.photos[p]).sort()) problems.push(`${photo}: listed as replaced, but not recorded`);
  return problems;
}

/** Records new photos, marks those whose file changed as replaced (with the new hash), and drops photos no longer linked. */
export function recordGoogleFeedPhotos(root: string, needed: readonly string[] = googleFeedPhotoPaths()): { added: string[]; replaced: string[]; dropped: string[] } {
  const record = readRecord(root);
  const photos: Record<string, string> = {};
  const replaced = new Set(record.replaced);
  const added: string[] = [];
  const newlyReplaced: string[] = [];
  for (const photo of needed) {
    const hash = sha256(photoFile(root, photo));
    if (!record.photos[photo]) added.push(photo);
    else if (record.photos[photo] !== hash) {
      replaced.add(photo);
      newlyReplaced.push(photo);
    }
    photos[photo] = hash;
  }
  const dropped = Object.keys(record.photos).filter((photo) => !photos[photo]);
  writeRecord(root, { replaced: Array.from(replaced).filter((photo) => photos[photo]), photos });
  return { added, replaced: newlyReplaced, dropped };
}

function main(): number {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  if (process.argv.includes("--check")) {
    const problems = checkGoogleFeedPhotos(root);
    if (!problems.length) {
      console.log("The record of Google's feed photos is current.");
      return 0;
    }
    console.error(`Google's feed photos out of date in the record (run npm run google-feed-photos, then commit):\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    return 1;
  }
  const result = recordGoogleFeedPhotos(root);
  for (const photo of result.added) console.log(`recorded: ${photo}`);
  for (const photo of result.replaced) console.log(`replaced, so it gets a new address in Google's feed: ${photo}`);
  for (const photo of result.dropped) console.log(`no longer in Google's feed: ${photo}`);
  console.log(`Record in ${GOOGLE_FEED_PHOTO_RECORD}`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
