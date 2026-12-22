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
 *   npm run tee-files                 make the copies that are missing
 *   npm run tee-files -- merch/… …    make these files' copies, again if a file has changed since (`chaos` does this
 *                                     whenever it archives a tee)
 *   npm run check:tee-files           change nothing; compare every copy with its own file, pixel by pixel
 *
 * Both read the print-files archive at PRINT_FILES_DIR, ../a-ok-print-files if unset. Needs sharp, a development
 * package. A copy can be packed smaller before it is committed (oxipng, with no change of colour type).
 */
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { TEE_FILES, teeCopyPath } from "@/app/lib/tee-print";
import { teePiece, type Edges, type Piece } from "@/scripts/chaos-monkeys/lib/print-canvas";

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
  const piece = teePiece(file.width, artEdges(file));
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

/**
 * A PNG that says it is 12 inches wide: its pHYs chunk, which holds pixels to the metre and which sharp writes for
 * 72 to the inch. (sharp's own way to set it also adds a colour profile, which the design tool's files don't have.)
 */
export function sizedInInches(png: Buffer, width: number): Buffer {
  const out = Buffer.from(png);
  const at = out.indexOf("pHYs", 0, "latin1");
  if (at < 0 || at > 100) throw new Error("no pHYs chunk at the start of the PNG");
  const perMetre = Math.round(width / 12 / 0.0254);
  out.writeUInt32BE(perMetre, at + 4);
  out.writeUInt32BE(perMetre, at + 8);
  // The chunk's checksum: PNG's CRC-32, over its name and its 9 bytes.
  let crc = 0xffffffff;
  for (const byte of out.subarray(at, at + 13)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, at + 13);
  return out;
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
  const named = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
  const files = named.length ? named : TEE_FILES;
  const archive = process.env.PRINT_FILES_DIR?.trim() || "../a-ok-print-files";
  const problems: string[] = [];
  let made = 0;
  await eachOf(files, 4, async (own) => {
    const copyName = teeCopyPath(own);
    const copyFile = path.join(archive, copyName);
    const file = await read(path.join(archive, own));
    const wrong = async () => (fs.existsSync(copyFile) ? compare(file, await read(copyFile), CLEANED[own]) : ["is missing: npm run tee-files"]);
    let found = await wrong();
    if (found.length && !checkOnly && !CLEANED[own] && (named.length || !fs.existsSync(copyFile))) {
      const copy = cut(file, teePiece(file.width, artEdges(file)));
      fs.mkdirSync(path.dirname(copyFile), { recursive: true });
      const png = await sharp(copy.rgba, { raw: { width: copy.width, height: copy.height, channels: 4 } })
        .png({ compressionLevel: 9, adaptiveFiltering: true })
        .toBuffer();
      fs.writeFileSync(copyFile, sizedInInches(png, copy.width));
      made++;
      console.log(`made ${copyName}`);
      found = await wrong();
    }
    problems.push(...found.map((problem) => `${copyName} ${problem}${CLEANED[own] ? " (cleaned by hand: see CLEANED in scripts/trim-tee-files.ts)" : ""}`));
  });
  if (problems.length) {
    console.error(problems.join("\n"));
    process.exitCode = 1;
    return;
  }
  const cleaned = files.filter((own) => CLEANED[own]).length;
  console.log(
    `${made ? `Made ${made}. ` : ""}All ${files.length} tee copies match their own files pixel for pixel${cleaned ? `, but for the specks cleared from ${cleaned} of them` : ""}.`
  );
}

if (process.argv[1]?.endsWith("trim-tee-files.ts")) void main();
