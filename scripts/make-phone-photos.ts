/**
 * Smaller copies of the product photos, for phones (app/lib/product-photo.ts picks them).
 *
 * The shop serves its own photos as they are (1122 x 1402 px, 110-490 KB; one PNG is 2.4 MB). A phone asks for a
 * fraction of that: a thumbnail about 384 px wide, a card about 1080. For each photo in public/images/products this
 * writes WebP copies 384, 640 and 1080 px wide (never wider than the photo) to
 * public/images/products/sized/<width>/<name>.webp, keeping only a copy that is at least 15% smaller than the photo,
 * and lists them in app/data/sized-product-photos.json. A photo with no copy is served as it is.
 *
 * A photo wider than a product card's 7:8 box is cropped to fill it, so it is drawn wider than the card: up to 1.8
 * times on the widest photos. On a big phone that can be more than 1080 px, so such a photo also gets a copy up to
 * 1920 px wide (its own width, if less), under the same 15% rule. Without it the phone would load the photo itself,
 * for some a PNG ten times the size, even where the 1080 copy already holds the whole photo.
 *
 * Each photo's SHA-256 goes in app/data/sized-product-photos.sources.json when its copies are made, so a photo that
 * is added or replaced is found by its content, not by file times (git doesn't keep those). Only those photos get
 * new copies; the rest are left byte for byte as they are.
 *
 *   npm run phone-photos         make copies for new or replaced photos, drop copies of photos that are gone
 *   npm run check:phone-photos   change nothing; fail, naming each photo whose copies are missing or out of date
 *
 * `chaos sell` runs the first after it adds a product's photos; the build runs the second (also on Vercel), so a
 * photo without current copies can't reach the shop unnoticed. Making copies needs sharp (a development package);
 * the check needs none.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const PHOTO_DIR = "public/images/products";
export const SIZED_DIR = `${PHOTO_DIR}/sized`;
export const LIST_PATH = "app/data/sized-product-photos.json";
export const SOURCES_PATH = "app/data/sized-product-photos.sources.json";
export const WIDTHS = [384, 640, 1080] as const;
export const WIDE_WIDTH = 1920; // the extra copy for a photo wider than a card's box (see above)
export const CARD_BOX = 7 / 8; // a product card's photo box, width over height (ProductCard's aspect-[7/8])
/** Every width a copy can have, so clean-up and the check also see the 1920 folder. */
export const ALL_WIDTHS = [...WIDTHS, WIDE_WIDTH] as const;
const QUALITY = 85; // WebP quality: no visible change at phone sizes
const KEEP_IF_SMALLER = 0.85; // keep a copy only when it is at least 15% smaller than the photo
const EXTENSIONS = [".webp", ".png", ".jpg", ".jpeg"];
const SAME_COLOUR = 2; // levels of 255: a profile that moves no colour further is sRGB give or take rounding

type Sharp = typeof import("sharp").default;
type List = Record<string, number[]>;
type Sources = Record<string, string>;

const baseName = (name: string) => name.slice(0, name.length - path.extname(name).length);
const copyPath = (name: string, width: number) => `${SIZED_DIR}/${width}/${baseName(name)}.webp`;
const sha256 = (file: string) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");

function readJson<T extends object>(root: string, relative: string): T {
  const file = path.join(root, relative);
  return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as T) : ({} as T);
}

/** JSON as the Python script wrote it (json.dump with indent=0, sort_keys=True), so an unchanged list stays byte for byte. */
function writeJson(root: string, relative: string, value: Record<string, unknown>): void {
  const sorted = Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]));
  const text = JSON.stringify(sorted, null, 1).replace(/\n +/g, "\n");
  fs.writeFileSync(path.join(root, relative), `${text}\n`);
}

/** The photos, by file name, sorted; throws if two share a name before the extension (their copies would clash). */
export function photoNames(root: string): string[] {
  const names = fs
    .readdirSync(path.join(root, PHOTO_DIR))
    .filter((name) => EXTENSIONS.includes(path.extname(name).toLowerCase()) && fs.statSync(path.join(root, PHOTO_DIR, name)).isFile())
    .sort();
  const bases = names.map(baseName);
  const clashes = Array.from(new Set(bases.filter((base, i) => bases.indexOf(base) !== i))).sort();
  if (clashes.length) throw new Error(`Two photos share a name, so their copies would clash: ${clashes.join(", ")}`);
  return names;
}

/** The widths a photo of this size gets copies at, before the 15% rule: a photo wider than a card's box also gets 1920. */
export function copyWidthsFor(width: number, height: number): number[] {
  return width / height > CARD_BOX ? [...ALL_WIDTHS] : [...WIDTHS];
}

function copiesOnDisk(root: string): string[] {
  return ALL_WIDTHS.flatMap((width) => {
    const folder = path.join(root, SIZED_DIR, String(width));
    return fs.existsSync(folder) ? fs.readdirSync(folder).map((copy) => `${SIZED_DIR}/${width}/${copy}`) : [];
  });
}

/**
 * What is wrong with the copies, one line per photo or file, naming it; empty when every photo's copies are current.
 * Reads files only.
 */
export function checkPhoneCopies(root: string): string[] {
  const names = photoNames(root);
  const list = readJson<List>(root, LIST_PATH);
  const sources = readJson<Sources>(root, SOURCES_PATH);
  const problems: string[] = [];
  for (const name of names) {
    const recorded = sources[name];
    if (!recorded) {
      problems.push(`${name}: new photo, no phone copies made yet`);
      continue;
    }
    if (recorded !== sha256(path.join(root, PHOTO_DIR, name))) {
      problems.push(`${name}: photo replaced since its phone copies were made`);
      continue;
    }
    const missing = (list[name] ?? []).filter((width) => !fs.existsSync(path.join(root, copyPath(name, width))));
    if (missing.length) problems.push(`${name}: ${missing.join(", ")} px copy missing`);
  }
  const known = new Set(names);
  for (const name of Object.keys(sources).filter((n) => !known.has(n)).sort()) problems.push(`${name}: recorded, but the photo is gone`);
  for (const name of Object.keys(list).filter((n) => !known.has(n) && !(n in sources)).sort()) problems.push(`${name}: listed, but the photo is gone`);
  const listed = new Set(Object.entries(list).flatMap(([name, widths]) => widths.map((width) => copyPath(name, width))));
  for (const copy of copiesOnDisk(root).filter((c) => !listed.has(c))) problems.push(`${copy}: a copy no listed photo has`);
  return problems;
}

/** The photo's colour profile, if it shows colours other than sRGB (which browsers assume): its copies keep it. */
async function ownColourProfile(sharp: Sharp, source: Buffer): Promise<boolean> {
  const { icc } = await sharp(source).metadata();
  // Only an RGB profile fits the copies; a profile that can't be read is left out, as before.
  if (!icc || icc.length < 20 || icc.subarray(16, 20).toString("latin1") !== "RGB ") return false;
  try {
    const asIs = await sharp(source, { ignoreIcc: true }).removeAlpha().toColourspace("srgb").raw().toBuffer();
    const asSrgb = await sharp(source).removeAlpha().toColourspace("srgb").raw().toBuffer();
    if (asIs.length !== asSrgb.length) return false;
    let shift = 0;
    for (let i = 0; i < asIs.length; i++) shift = Math.max(shift, Math.abs(asIs[i] - asSrgb[i]));
    return shift > SAME_COLOUR;
  } catch {
    return false;
  }
}

/** Python's round(): halves go to the even neighbour, so heights match the copies the Python script made. */
function roundHalfEven(x: number): number {
  const floor = Math.floor(x);
  const diff = x - floor;
  if (diff > 0.5) return floor + 1;
  if (diff < 0.5) return floor;
  return floor % 2 === 0 ? floor : floor + 1;
}

type Photo = { source: Buffer; width: number; height: number; hasAlpha: boolean; keepProfile: boolean };

async function readPhoto(sharp: Sharp, root: string, name: string): Promise<Photo> {
  const source = fs.readFileSync(path.join(root, PHOTO_DIR, name));
  const meta = await sharp(source).metadata();
  const { width, height } = meta;
  if (!width || !height) throw new Error(`${name}: can't read its size`);
  return { source, width, height, hasAlpha: Boolean(meta.hasAlpha), keepProfile: await ownColourProfile(sharp, source) };
}

/** The photo's copy at this width, or null when it isn't at least 15% smaller than the photo (then it isn't kept). */
async function encodeCopy(sharp: Sharp, photo: Photo, target: number): Promise<Buffer | null> {
  const w = Math.min(target, photo.width);
  const h = roundHalfEven((photo.height * w) / photo.width);
  // The pixels as stored, as the Python script copied them: an sRGB-like profile is dropped, never applied.
  let image = sharp(photo.source, { ignoreIcc: true }).resize(w, h, { fit: "fill", kernel: "lanczos3" });
  if (!photo.hasAlpha) image = image.removeAlpha();
  image = image.toColourspace("srgb");
  if (photo.keepProfile) image = image.keepIccProfile(); // attaches the photo's own profile bytes, pixels unchanged
  const webp = await image.webp({ quality: QUALITY, effort: 6 }).toBuffer();
  return webp.length <= photo.source.length * KEEP_IF_SMALLER ? webp : null;
}

/** Whether the photo's copy at this width would be kept, made exactly as the maker makes it; writes nothing. */
export async function keepsCopy(root: string, name: string, target: number): Promise<boolean> {
  const sharp = (await import("sharp")).default;
  return (await encodeCopy(sharp, await readPhoto(sharp, root, name), target)) !== null;
}

/** Writes a photo's copies and returns the widths kept. */
async function makeCopies(sharp: Sharp, root: string, name: string): Promise<number[]> {
  const photo = await readPhoto(sharp, root, name);
  const kept: number[] = [];
  for (const target of copyWidthsFor(photo.width, photo.height)) {
    const file = path.join(root, copyPath(name, target));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const webp = await encodeCopy(sharp, photo, target);
    if (webp) {
      fs.writeFileSync(file, webp);
      kept.push(target);
    } else if (fs.existsSync(file)) {
      fs.rmSync(file);
    }
  }
  return kept;
}

export type MadeCopies = { photos: number; withCopies: number; made: string[]; removed: string[] };

/**
 * Makes copies for every photo that is new or replaced (or whose copies went missing), removes copies of photos that
 * are gone, and rewrites the list and the photos' fingerprints. Photos whose copies are current are not touched.
 */
export async function makePhoneCopies(root: string): Promise<MadeCopies> {
  const names = photoNames(root);
  const list = readJson<List>(root, LIST_PATH);
  const sources = readJson<Sources>(root, SOURCES_PATH);
  const nextList: List = {};
  const nextSources: Sources = {};
  const made: string[] = [];
  let sharp: Sharp | undefined;
  for (const name of names) {
    const hash = sha256(path.join(root, PHOTO_DIR, name));
    const widths = list[name] ?? [];
    const current = sources[name] === hash && widths.every((width) => fs.existsSync(path.join(root, copyPath(name, width))));
    if (current) {
      if (widths.length) nextList[name] = widths;
    } else {
      sharp ??= (await import("sharp")).default;
      for (const width of ALL_WIDTHS) fs.rmSync(path.join(root, copyPath(name, width)), { force: true });
      const kept = await makeCopies(sharp, root, name);
      if (kept.length) nextList[name] = kept;
      made.push(name);
    }
    nextSources[name] = hash;
  }
  // Copies of photos that are gone, or no longer smaller.
  const listed = new Set(Object.entries(nextList).flatMap(([name, widths]) => widths.map((width) => copyPath(name, width))));
  const removed = copiesOnDisk(root).filter((copy) => !listed.has(copy));
  for (const copy of removed) fs.rmSync(path.join(root, copy));
  writeJson(root, LIST_PATH, nextList);
  writeJson(root, SOURCES_PATH, nextSources);
  return { photos: names.length, withCopies: Object.keys(nextList).length, made, removed };
}

async function main(): Promise<number> {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  if (process.argv.includes("--check")) {
    const problems = checkPhoneCopies(root);
    if (!problems.length) {
      console.log("Every product photo's phone copies are current.");
      return 0;
    }
    console.error(`Product photos whose phone copies are missing or out of date (run npm run phone-photos, then commit):\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    return 1;
  }
  const result = await makePhoneCopies(root);
  for (const name of result.made) console.log(`made copies: ${name}`);
  for (const copy of result.removed) console.log(`removed: ${copy}`);
  console.log(`${result.withCopies} of ${result.photos} photos have smaller copies; list in ${LIST_PATH}`);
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
