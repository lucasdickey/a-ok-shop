/**
 * JPEG copies of the WebP product photos the ChatGPT feed shows (app/lib/chatgpt-feed.ts).
 *
 * OpenAI's product feed asks for "a direct image URL, such as a JPEG or PNG"
 * (https://developers.openai.com/commerce/specs/file-upload/products.md) and names no other format, while most of
 * the shop's photos are WebP. For each WebP photo in public/images/products that the shopping feeds use, this writes
 * a JPEG copy of the same size to public/images/feed-photos/<name>.jpg (a see-through background goes white, as JPEG
 * has none) and records the photo's SHA-256 in app/data/feed-photos.json. The ChatGPT feed shows a listed photo's copy
 * and every other photo (PNG) as it is. Google's feed and the shop's pages keep the WebP photos.
 *
 *   npm run feed-photos                                   make copies for new or replaced photos, drop left-over ones
 *   node --import ./scripts/test/register.mjs scripts/make-feed-photos.ts --check   change nothing; name what is out of date
 *
 * `chaos sell` runs the first with the phone copies (scripts/chaos-monkeys/lib/publish.ts); tests/chatgpt-feed.test.ts
 * runs the check. Making copies needs sharp (a development package); the check needs none.
 *
 * A photo marked as made by an image model (scripts/chaos-monkeys/lib/ai-photo.ts) passes its mark to its copy, as
 * converting would otherwise drop it.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { heldBackPhotos } from "@/app/lib/catalog";
import { chatGptFeedItems } from "@/app/lib/chatgpt-feed";
import catalog from "@/product-catalog.json";
import { digitalSourceType, isAiSource, markJpeg } from "./chaos-monkeys/lib/ai-photo";

export const PHOTO_DIR = "public/images/products";
export const FEED_PHOTO_DIR = "public/images/feed-photos";
export const FEED_PHOTO_LIST = "app/data/feed-photos.json";
const QUALITY = 85; // JPEG quality: no visible change from the WebP at feed sizes

/**
 * Copies of photos the feeds no longer show, kept on purpose: feed readers may still ask for these addresses. Any
 * other copy without a feed photo is left over, and is dropped or reported.
 */
export const KEPT_COPIES: ReadonlySet<string> = new Set(
  [
    "1984-ape-black-front.jpg",
    "1984-ape-white-front.jpg",
    "a-ok-backprop-tee-white.jpg",
    "a-ok-black-box-tee-black.jpg",
    "a-ok-black-box-tee-white.jpg",
    "a-ok-bubble-hoodie-bone.jpg",
    "a-ok-bubble-hoodie-white.jpg",
    "a-ok-distilled-tee-green.jpg",
    "a-ok-distilled-tee-red.jpg",
    "a-ok-distilled-tee-white.jpg",
    "a-ok-embodied-tee-black.jpg",
    "a-ok-embodied-tee-red.jpg",
    "a-ok-for-america-black-front.jpg",
    "a-ok-neural-net-tee-white.jpg",
    "a-ok-neural-net-tee-yellow.jpg",
    "a-ok-refusal-tee-green.jpg",
    "a-ok-self-replicating-tee-black.jpg",
    "a-ok-self-replicating-tee-white.jpg",
    "a-ok-shape-mismatch-tee-black.jpg",
    "a-ok-shape-mismatch-tee-navy.jpg",
    "a-ok-shape-mismatch-tee-white.jpg",
    "a-ok-temperature-zero-tee-black.jpg",
    "a-ok-the-typewriter-beige-front.jpg",
    "a-ok-the-typewriter-brown-front.jpg",
    "a-ok-transformer-unit-exploded-view-tee-1.jpg",
    "a-ok-virtual-machine-tee-white.jpg",
    "ape-ocalypse-drip-dress-for-the-unknown-gray-back.jpg",
    "ape-ocalypse-drip-dress-for-the-unknown-gray-front.jpg",
    "ape-ocalypse-drip-dress-for-the-unknown-navy-back.jpg",
    "ape-ocalypse-drip-dress-for-the-unknown-navy-front.jpg",
    "ape-ocalypse-drip-dress-for-the-unknown-white-back.jpg",
    "ape-ocalypse-drip-dress-for-the-unknown-white-front.jpg",
    "hallucination-club-2026-edition-0.jpg",
    "hallucination-club-2026-edition-1.jpg",
    "hallucination-club-2026-edition-2.jpg",
    "hallucination-club-inference-error-edition-white-front.jpg",
    "same-vibes-but-more-black-front.jpg",
  ].map((name) => `${FEED_PHOTO_DIR}/${name}`),
);

/** Photo file name → SHA-256 of the photo its copy was made from. */
type List = Record<string, string>;

const PRODUCT_WEBP = /\/images\/products\/([^/?#]+\.webp)$/;

/** The copy's path for a photo: "tee-red.webp" → "public/images/feed-photos/tee-red.jpg". */
export const copyPath = (name: string) => `${FEED_PHOTO_DIR}/${name.replace(/\.webp$/, ".jpg")}`;

const sha256 = (file: string) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");

/**
 * The WebP product photos the ChatGPT feed shows (main and additional), by file name, sorted. Those the shop holds back
 * (heldBackPhotos) count too, so their copies stay: feed readers may still ask for these addresses.
 */
export function feedWebpPhotos(): string[] {
  const shown = chatGptFeedItems().flatMap((item) => [item.imageLink, ...item.additionalImageLinks]);
  const urls = [...shown, ...heldBackPhotos().map(({ url }) => url)];
  const names = urls.map((url) => PRODUCT_WEBP.exec(url)?.[1]).filter((name): name is string => Boolean(name));
  return Array.from(new Set(names)).sort();
}

function readList(root: string): List {
  const file = path.join(root, FEED_PHOTO_LIST);
  return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as List) : {};
}

function writeList(root: string, list: List): void {
  const sorted = Object.fromEntries(Object.keys(list).sort().map((name) => [name, list[name]]));
  fs.writeFileSync(path.join(root, FEED_PHOTO_LIST), `${JSON.stringify(sorted, null, 1)}\n`);
}

/** The copies of archived products' photos. They stay as well: feed readers may still ask for them, and a product can return. */
function archivedCopies(): Set<string> {
  const products = catalog.products.edges.map(({ node }) => node as { archived?: boolean; images: { edges: Array<{ node: { url: string } }> } });
  const urls = products.filter((product) => product.archived).flatMap((product) => product.images.edges.map(({ node }) => node.url));
  return new Set(urls.map((url) => copyPath(path.basename(url))));
}

/** The copies on disk that no photo in `list`, no archived product and no entry in KEPT_COPIES accounts for. */
function leftOverCopies(root: string, list: List): string[] {
  const folder = path.join(root, FEED_PHOTO_DIR);
  if (!fs.existsSync(folder)) return [];
  const listed = new Set(Object.keys(list).map(copyPath));
  const archived = archivedCopies();
  return fs
    .readdirSync(folder)
    .map((file) => `${FEED_PHOTO_DIR}/${file}`)
    .filter((copy) => !listed.has(copy) && !archived.has(copy) && !KEPT_COPIES.has(copy));
}

/** What is wrong with the copies, one line each; empty when every feed photo has a current copy. Reads files only. */
export function checkFeedPhotos(root: string, needed: readonly string[] = feedWebpPhotos()): string[] {
  const list = readList(root);
  const problems: string[] = [];
  for (const name of needed) {
    if (!list[name]) problems.push(`${name}: in the feed, no JPEG copy made yet`);
    else if (list[name] !== sha256(path.join(root, PHOTO_DIR, name))) problems.push(`${name}: photo replaced since its JPEG copy was made`);
    else if (!fs.existsSync(path.join(root, copyPath(name)))) problems.push(`${name}: JPEG copy missing`);
  }
  const wanted = new Set(needed);
  for (const name of Object.keys(list).filter((n) => !wanted.has(n)).sort()) problems.push(`${name}: listed, but no longer in the feed`);
  for (const copy of leftOverCopies(root, list)) problems.push(`${copy}: a copy no listed photo has`);
  return problems;
}

/** The photo as a JPEG of the same size, on white where it is see-through, with the photo's image-model mark if it has one. */
export async function jpegCopy(source: Buffer): Promise<Buffer> {
  const sharp = (await import("sharp")).default;
  const copy = await sharp(source).flatten({ background: "#ffffff" }).toColourspace("srgb").jpeg({ quality: QUALITY, mozjpeg: true }).toBuffer();
  const mark = digitalSourceType(source);
  return isAiSource(mark) ? markJpeg(copy, mark) : copy;
}

export type MadeFeedPhotos = { photos: number; made: string[]; removed: string[] };

/** Makes copies for feed photos that are new or replaced (or whose copy went missing) and removes left-over ones. */
export async function makeFeedPhotos(root: string, needed: readonly string[] = feedWebpPhotos()): Promise<MadeFeedPhotos> {
  const list = readList(root);
  const next: List = {};
  const made: string[] = [];
  fs.mkdirSync(path.join(root, FEED_PHOTO_DIR), { recursive: true });
  for (const name of needed) {
    const source = path.join(root, PHOTO_DIR, name);
    const hash = sha256(source);
    if (list[name] !== hash || !fs.existsSync(path.join(root, copyPath(name)))) {
      fs.writeFileSync(path.join(root, copyPath(name)), await jpegCopy(fs.readFileSync(source)));
      made.push(name);
    }
    next[name] = hash;
  }
  const removed = leftOverCopies(root, next);
  for (const copy of removed) fs.rmSync(path.join(root, copy));
  writeList(root, next);
  return { photos: needed.length, made, removed };
}

async function main(): Promise<number> {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  if (process.argv.includes("--check")) {
    const problems = checkFeedPhotos(root);
    if (!problems.length) {
      console.log("Every feed photo's JPEG copy is current.");
      return 0;
    }
    console.error(`Feed photos whose JPEG copies are missing or out of date (run npm run feed-photos, then commit):\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    return 1;
  }
  const result = await makeFeedPhotos(root);
  for (const name of result.made) console.log(`made JPEG copy: ${name}`);
  for (const copy of result.removed) console.log(`removed: ${copy}`);
  console.log(`${result.photos} WebP feed photos have JPEG copies; list in ${FEED_PHOTO_LIST}`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(
    (code) => process.exit(code),
    (error: Error) => {
      console.error(error.message);
      process.exit(1);
    },
  );
}
