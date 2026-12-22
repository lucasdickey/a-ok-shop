/**
 * The 12 x 16 inch copies of the tee files that the shop sends to Printful (app/lib/tee-print.ts).
 *
 * The design tool draws a tee on 15 x 18 inches at 300 pixels an inch, mostly empty margin, and Printful prints a
 * tee's front on 12 x 16 inches. For each tee file this cuts a 12 x 16 piece out of it, or adds clear pixels where
 * the piece is larger than the file, and writes it to merch/tees-12x16 in the print-files archive. No pixel is
 * resized or recoloured, and the design tool's own file stays as it is.
 *
 * The art prints at its true size, centred as in the file, inside the 11.5 x 13.8 inches that Printful's product
 * page gives for sizes XS to M: art ending lower than that is moved up, and art too tall for it goes on a larger
 * piece, with more pixels to the inch, so it prints just small enough to fit.
 *
 *   npm run tee-files         make the copies that are missing (never writes over a file)
 *   npm run check:tee-files   change nothing; compare every copy with its own file, pixel by pixel
 *
 * Both read the print-files archive at PRINT_FILES_DIR, ../a-ok-print-files if unset. Needs sharp, a development
 * package. A copy can be packed smaller before it is committed (oxipng, with no change of colour type).
 */
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { TEE_FILES, teePrint } from "@/app/lib/tee-print";

/** The design tool's tee files: 15 inches wide at 300 pixels an inch. */
const FILE_DPI = 300;
/** Printful's print area on the front of a tee, in inches. */
const AREA = { width: 12, height: 16 };
/** Where the art may print on every size, in inches: centred left to right, from the area's top edge down. */
const ART_AREA = { width: 11.5, height: 13.8 };
/** Kept free of art when it is shrunk to fit, in inches. */
const SPARE = 0.1;
/** Alpha up to this, of 255, counts as clear: it can't be seen in print. */
const CLEAR = 8;

/**
 * Copies that differ from their own file on purpose: bits of the old paper background, left when the art was cut
 * out, were cleared on 22 December 2026. The number is how many pixels changed, each of them clearer than it was.
 * merch/tees-12x16/README.md in the archive shows what went. This script checks these but can't make them.
 */
export const CLEANED: Readonly<Record<string, number>> = {
  "merch/2026-10-05-apparel-15/a-ok-local-minimum-tee-print.png": 105772,
  "merch/2026-10-18-apparel-11/a-ok-deepfake-tee-print.png": 69643,
  "merch/2026-11-08-blogs-15/a-ok-embodied-tee-print.png": 825381,
};

type Picture = { width: number; height: number; rgba: Buffer };
/** The art's edges in a file, in pixels: right and bottom are the first clear column and row after it. */
type Edges = { left: number; top: number; right: number; bottom: number };
/** The 12 x 16 piece of a file, in the file's own pixels. */
type Piece = { left: number; top: number; width: number; height: number };

/** A file's pixels exactly as stored: a colour profile in the file is not applied to them. */
async function read(file: string): Promise<Picture> {
  const { data, info } = await sharp(file, { ignoreIcc: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  if (info.channels !== 4) throw new Error(`${file} has ${info.channels} channels, not 4`);
  return { width: info.width, height: info.height, rgba: data };
}

export function artEdges({ width, height, rgba }: Picture): Edges {
  const edges = { left: width, top: height, right: 0, bottom: 0 };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (rgba[(y * width + x) * 4 + 3] <= CLEAR) continue;
      if (x < edges.left) edges.left = x;
      if (x >= edges.right) edges.right = x + 1;
      if (y < edges.top) edges.top = y;
      edges.bottom = y + 1;
    }
  }
  if (!edges.right) throw new Error("the file is empty: every pixel is clear");
  return edges;
}

/** Which 12 x 16 piece of a file to print. */
export function pieceFor(fileWidth: number, art: Edges): Piece {
  // The file is centred, so the art's edge farther from the file's middle is the one that must fit.
  const reach = Math.max(fileWidth / 2 - art.left, art.right - fileWidth / 2) / FILE_DPI;
  const tall = (art.bottom - art.top) / FILE_DPI;
  const fits = Math.min(1, (ART_AREA.width - SPARE) / 2 / reach, (ART_AREA.height - SPARE) / tall);
  // A multiple of 6 keeps the piece exactly 3:4 and the file's middle on a whole pixel.
  const width = Math.ceil((AREA.width * FILE_DPI) / fits / 6) * 6;
  const lowest = (ART_AREA.height * width) / AREA.width;
  return {
    left: (fileWidth - width) / 2,
    top: Math.max(0, Math.ceil(art.bottom - lowest)),
    width,
    height: (width * AREA.height) / AREA.width,
  };
}

/** The piece's columns that lie inside the file. */
function overlap(file: Picture, piece: Piece): { from: number; to: number } {
  return { from: Math.max(0, piece.left), to: Math.min(file.width, piece.left + piece.width) };
}

/** The piece's own pixels: the file's, and clear ones wherever the piece reaches past the file. */
export function cut(file: Picture, piece: Piece): Picture {
  const rgba = Buffer.alloc(piece.width * piece.height * 4);
  const { from, to } = overlap(file, piece);
  for (let y = 0; y < piece.height; y++) {
    const row = piece.top + y;
    if (row >= file.height) break;
    file.rgba.copy(rgba, (y * piece.width + from - piece.left) * 4, (row * file.width + from) * 4, (row * file.width + to) * 4);
  }
  return { width: piece.width, height: piece.height, rgba };
}

/** What is wrong with a copy of a file, or nothing. `cleaned` is how many of its pixels were cleared on purpose. */
export function compare(file: Picture, copy: Picture, cleaned = 0): string[] {
  const piece = pieceFor(file.width, artEdges(file));
  if (copy.width !== piece.width || copy.height !== piece.height) {
    return [`is ${copy.width} x ${copy.height} px, not ${piece.width} x ${piece.height}`];
  }
  const problems: string[] = [];

  // Nothing that prints is cut off.
  const { from, to } = overlap(file, piece);
  let lost = 0;
  for (let y = 0; y < file.height; y++) {
    const inside = y >= piece.top && y < piece.top + piece.height;
    for (let x = 0; x < file.width; x++) {
      if (inside && x === from) x = to;
      if (x < file.width && file.rgba[(y * file.width + x) * 4 + 3] > CLEAR) lost++;
    }
  }
  if (lost) problems.push(`leaves out ${lost} pixels of the art`);

  // Every pixel in it is the file's own, or clear where the file has none, except those cleared on purpose.
  const want = cut(file, piece).rgba;
  let changed = 0;
  let wrong = 0;
  if (!want.equals(copy.rgba)) {
    for (let at = 0; at < want.length; at += 4) {
      if (want.readUInt32LE(at) === copy.rgba.readUInt32LE(at)) continue;
      changed++;
      if (copy.rgba[at + 3] >= want[at + 3]) wrong++;
    }
  }
  if (changed !== cleaned) problems.push(`differs from its own file in ${changed} pixels, not ${cleaned}`);
  if (wrong) problems.push(`has ${wrong} changed pixels that aren't clearer than they were`);
  return problems;
}

/** Runs `work` on every item, a few at a time: a file's pixels take about 100 MB. */
async function eachOf<T>(items: readonly T[], atOnce: number, work: (item: T) => Promise<void>): Promise<void> {
  const left = [...items];
  await Promise.all(
    Array.from({ length: atOnce }, async () => {
      for (let item = left.shift(); item !== undefined; item = left.shift()) await work(item);
    })
  );
}

async function main(): Promise<void> {
  const checkOnly = process.argv.includes("--check");
  const archive = process.env.PRINT_FILES_DIR?.trim() || "../a-ok-print-files";
  const problems: string[] = [];
  let made = 0;
  await eachOf(TEE_FILES, 4, async (own) => {
    const copyName = teePrint(own)!.path;
    const copyFile = path.join(archive, copyName);
    if (!fs.existsSync(copyFile)) {
      if (checkOnly) return void problems.push(`${copyName} is missing: npm run tee-files`);
      if (CLEANED[own]) return void problems.push(`${copyName} is missing, and was cleaned by hand: take it from the archive's history`);
      const file = await read(path.join(archive, own));
      const copy = cut(file, pieceFor(file.width, artEdges(file)));
      fs.mkdirSync(path.dirname(copyFile), { recursive: true });
      await sharp(copy.rgba, { raw: { width: copy.width, height: copy.height, channels: 4 } })
        .png({ compressionLevel: 9, adaptiveFiltering: true })
        .toFile(copyFile);
      made++;
      console.log(`made ${copyName}`);
    }
    const [file, copy] = await Promise.all([read(path.join(archive, own)), read(copyFile)]);
    problems.push(...compare(file, copy, CLEANED[own]).map((problem) => `${copyName} ${problem}`));
  });
  if (problems.length) {
    console.error(problems.join("\n"));
    process.exitCode = 1;
    return;
  }
  const cleaned = Object.keys(CLEANED).length;
  console.log(
    `${made ? `Made ${made}. ` : ""}All ${TEE_FILES.length} tee copies match their own files pixel for pixel, but for the specks cleared from ${cleaned} of them.`
  );
}

if (process.argv[1]?.endsWith("trim-tee-files.ts")) void main();
