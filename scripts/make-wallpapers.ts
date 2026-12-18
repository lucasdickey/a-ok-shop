/**
 * Makes the free wallpapers the /wallpapers page offers (app/lib/wallpapers.ts), from the owner's print files.
 *
 * For each design: the print file (the one Printful prints the product from, in the print files repository
 * lucasdickey/a-ok-print-files) is cut to the art's own edges and set, centred, on the design's plain
 * colour, at phone size (1290 x 2796, the art below a lock screen's clock and above its bottom buttons) and
 * desktop size (2560 x 1440, the art in the middle, clear of a menu bar and a dock). No words or marks are
 * added: the art already wears the A-OK cap. Each is written as a 256-colour PNG, which every phone and
 * computer takes as a wallpaper and which looks the same as the full-colour file on this flat, inked art,
 * at about a third of its size. A small WebP of the phone wallpaper is the page's preview, and five phone
 * wallpapers side by side make the page's share card (1200 x 630 JPEG). Files of designs no longer listed
 * are removed.
 *
 *   npm run wallpapers     reads the print files from PRINT_FILES_DIR (default ../a-ok-print-files)
 *
 * Needs sharp (a development package). The site serves the files as they are, so run it, and commit the
 * files, when a design is added, removed or its print file changes.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  PREVIEW_WIDTH,
  WALLPAPER_BACKGROUNDS,
  WALLPAPER_DESIGNS,
  WALLPAPER_DIR,
  WALLPAPER_SIZES,
  WALLPAPERS_SHARE_IMAGE,
  wallpaperFile,
  wallpaperPreview,
  type WallpaperDesign,
  type WallpaperSize,
} from "@/app/lib/wallpapers";

type Sharp = typeof import("sharp").default;

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const publicPath = (address: string) => path.join(root, "public", address);

/** Where the art sits on each size: the box it fits inside, as shares of the width and height, and the height of its centre. */
export const LAYOUT: Record<WallpaperSize, { width: number; height: number; centreY: number }> = {
  phone: { width: 0.8, height: 0.46, centreY: 0.56 },
  desktop: { width: 0.5, height: 0.64, centreY: 0.5 },
};

/** The share card's five phone wallpapers, left to right, and its background (the site's yellow, tailwind.config.js club-yellow). */
const CARD_DESIGNS = ["deepfake", "bubble", "ai-powered", "escape-key", "voice-mode"];
const CARD_BACKGROUND = "#F4EB4A";
const CARD_INK = "#22221E";

/** One wallpaper, full colour, as PNG. */
async function render(sharp: Sharp, printDir: string, design: WallpaperDesign, size: WallpaperSize): Promise<Buffer> {
  const { width, height } = WALLPAPER_SIZES[size];
  const box = LAYOUT[size];
  const art = await sharp(path.join(printDir, design.source))
    .trim()
    .resize(Math.round(width * box.width), Math.round(height * box.height), { fit: "inside", kernel: "lanczos3" })
    .png()
    .toBuffer();
  const placed = await sharp(art).metadata();
  const artWidth = placed.width ?? 0;
  const artHeight = placed.height ?? 0;
  return sharp({ create: { width, height, channels: 3, background: WALLPAPER_BACKGROUNDS[design.background] } })
    .composite([{ input: art, left: Math.round((width - artWidth) / 2), top: Math.round(height * box.centreY - artHeight / 2) }])
    .png()
    .toBuffer();
}

/** The share card: five phone wallpapers with rounded corners and an ink edge, side by side on yellow. */
async function shareCard(sharp: Sharp, phones: Map<string, Buffer>): Promise<Buffer> {
  const { width, height } = WALLPAPERS_SHARE_IMAGE;
  const tileHeight = 440;
  const tileWidth = Math.round((tileHeight * WALLPAPER_SIZES.phone.width) / WALLPAPER_SIZES.phone.height);
  const gap = 22;
  const radius = 22;
  const left0 = Math.round((width - (CARD_DESIGNS.length * tileWidth + (CARD_DESIGNS.length - 1) * gap)) / 2);
  const top = Math.round((height - tileHeight) / 2);
  const corners = Buffer.from(
    `<svg width="${tileWidth}" height="${tileHeight}"><rect width="${tileWidth}" height="${tileHeight}" rx="${radius}" ry="${radius}"/></svg>`
  );
  const edge = Buffer.from(
    `<svg width="${tileWidth}" height="${tileHeight}"><rect x="1.5" y="1.5" width="${tileWidth - 3}" height="${tileHeight - 3}" rx="${radius}" ry="${radius}" fill="none" stroke="${CARD_INK}" stroke-width="3"/></svg>`
  );
  const tiles = await Promise.all(
    CARD_DESIGNS.map(async (id, i) => {
        const phone = phones.get(id);
      if (!phone) throw new Error(`No phone wallpaper for the share card's design "${id}"`);
      const tile = await sharp(phone)
        .resize(tileWidth, tileHeight, { kernel: "lanczos3" })
        .composite([{ input: corners, blend: "dest-in" }, { input: edge }])
        .png()
        .toBuffer();
      return { input: tile, left: left0 + i * (tileWidth + gap), top };
    })
  );
  return sharp({ create: { width, height, channels: 3, background: CARD_BACKGROUND } })
    .composite(tiles)
    .jpeg({ quality: 88, chromaSubsampling: "4:4:4", mozjpeg: true })
    .toBuffer();
}

function write(address: string, data: Buffer): void {
  const file = publicPath(address);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  console.log(`${address}  ${(data.length / 1024).toFixed(0)} KB`);
}

/** Removes files in the wallpapers folder (and its preview folder) that this run didn't write. */
function removeOthers(kept: Set<string>): void {
  for (const dir of [WALLPAPER_DIR, `${WALLPAPER_DIR}/preview`]) {
    const folder = publicPath(dir);
    if (!fs.existsSync(folder)) continue;
    for (const name of fs.readdirSync(folder)) {
      const address = `${dir}/${name}`;
      if (fs.statSync(publicPath(address)).isFile() && !kept.has(address)) {
        fs.rmSync(publicPath(address));
        console.log(`${address}  removed`);
      }
    }
  }
}

async function main(): Promise<void> {
  const printDir = path.resolve(root, process.env.PRINT_FILES_DIR || "../a-ok-print-files");
  // Checked before anything is written, so a bad list never leaves the folder half made.
  const unknown = CARD_DESIGNS.filter((id) => !WALLPAPER_DESIGNS.some((design) => design.id === id));
  if (unknown.length > 0) {
    console.error(`The share card names designs that aren't in WALLPAPER_DESIGNS: ${unknown.join(", ")}.`);
    process.exit(1);
  }
  const missing = WALLPAPER_DESIGNS.filter((design) => !fs.existsSync(path.join(printDir, design.source)));
  if (missing.length > 0) {
    console.error(`No print file in ${printDir} for: ${missing.map((d) => d.source).join(", ")}. Set PRINT_FILES_DIR to a clone of lucasdickey/a-ok-print-files.`);
    process.exit(1);
  }
  const sharp = (await import("sharp")).default;
  const kept = new Set<string>();
  const phones = new Map<string, Buffer>();
  for (const design of WALLPAPER_DESIGNS) {
    for (const size of Object.keys(WALLPAPER_SIZES) as WallpaperSize[]) {
      const full = await render(sharp, printDir, design, size);
      if (size === "phone") phones.set(design.id, full);
      const address = wallpaperFile(design.id, size);
      write(address, await sharp(full).png({ palette: true, colours: 256, quality: 90, effort: 10, compressionLevel: 9 }).toBuffer());
      kept.add(address);
    }
    const preview = wallpaperPreview(design.id);
    write(preview, await sharp(phones.get(design.id)).resize(PREVIEW_WIDTH, null, { kernel: "lanczos3" }).webp({ quality: 80, effort: 6 }).toBuffer());
    kept.add(preview);
  }
  write(WALLPAPERS_SHARE_IMAGE.url, await shareCard(sharp, phones));
  kept.add(WALLPAPERS_SHARE_IMAGE.url);
  removeOthers(kept);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
