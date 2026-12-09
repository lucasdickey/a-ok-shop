import { readFileSync } from "fs";
import { inflateSync } from "zlib";

/*
 * Reads a print file from the print-files archive (lucasdickey/a-ok-print-files) and says whether
 * Printful can print it as the shop sends it: one front file, no position, so Printful fits the
 * whole canvas into the garment's print area (app/lib/printful.ts). Used by
 * tests/automatic-orders.test.ts. Needs no packages: a PNG is read with Node's own zlib.
 */

/** Front print areas, in inches, by catalog product type. Printful fits the canvas into these. */
export const PRINT_AREAS: Record<string, { blank: string; inches: [number, number]; source: string }> = {
  "T-Shirts": {
    blank: "Bella + Canvas 3001",
    inches: [15, 18],
    source: "the design tool's tee canvas; Printful's figure not read",
  },
  Hoodies: {
    blank: "Gildan 18500",
    inches: [13, 13],
    source: "the design tool's hoodie canvas; Printful's figure not read",
  },
  Hats: {
    blank: "Comfort Colors Coastal Washed Cap, front embroidery",
    inches: [5.5, 2],
    source: "Printful's product page, read 9 Dec 2026",
  },
  Sweatshirts: {
    blank: "Cotton Heritage M2480",
    inches: [12, 16],
    source: "Printful's product page, read 8 Dec 2026",
  },
};

/** Printful's lowest resolution for a print file. */
export const MIN_DPI = 150;

export type PngFacts = {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  /** Pixels per inch recorded in the file (pHYs), or null when none is. */
  dpi: number | null;
};

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function chunks(file: Buffer): Array<{ type: string; data: Buffer }> {
  if (file.length < 8 || !file.subarray(0, 8).equals(SIGNATURE)) throw new Error("not a PNG file");
  const out: Array<{ type: string; data: Buffer }> = [];
  let at = 8;
  while (at + 8 <= file.length) {
    const length = file.readUInt32BE(at);
    const type = file.toString("latin1", at + 4, at + 8);
    out.push({ type, data: file.subarray(at + 8, at + 8 + length) });
    at += 12 + length;
    if (type === "IEND") break;
  }
  return out;
}

export function pngFacts(file: Buffer): PngFacts {
  const all = chunks(file);
  const header = all.find((c) => c.type === "IHDR")?.data;
  if (!header) throw new Error("PNG has no header");
  const phys = all.find((c) => c.type === "pHYs")?.data;
  // pHYs unit 1 is pixels per metre.
  const dpi = phys && phys[8] === 1 ? Math.round(phys.readUInt32BE(0) * 0.0254) : null;
  return { width: header.readUInt32BE(0), height: header.readUInt32BE(4), bitDepth: header[8], colorType: header[9], dpi };
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/**
 * The alpha channel of an 8-bit RGBA or grey+alpha PNG, one byte per pixel. Throws for any other
 * kind of PNG (no alpha, a palette, 16-bit or interlaced), which this check can't vouch for.
 */
export function pngAlpha(file: Buffer): { width: number; height: number; alpha: Uint8Array } {
  const all = chunks(file);
  const header = all.find((c) => c.type === "IHDR")!.data;
  const width = header.readUInt32BE(0);
  const height = header.readUInt32BE(4);
  const bitDepth = header[8];
  const colorType = header[9];
  const interlace = header[12];
  const channels = colorType === 6 ? 4 : colorType === 4 ? 2 : 0;
  if (!channels || bitDepth !== 8 || interlace !== 0) {
    throw new Error(`PNG is not 8-bit with an alpha channel (bit depth ${bitDepth}, colour type ${colorType}, interlace ${interlace})`);
  }
  const raw = inflateSync(Buffer.concat(all.filter((c) => c.type === "IDAT").map((c) => c.data)));
  const stride = width * channels;
  if (raw.length < height * (stride + 1)) throw new Error("PNG image data is cut short");

  const alpha = new Uint8Array(width * height);
  let previous = new Uint8Array(stride);
  let current = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1);
    const filter = raw[start];
    for (let i = 0; i < stride; i++) {
      const x = raw[start + 1 + i];
      const left = i >= channels ? current[i - channels] : 0;
      const up = previous[i];
      const upLeft = i >= channels ? previous[i - channels] : 0;
      let value: number;
      switch (filter) {
        case 0: value = x; break;
        case 1: value = x + left; break;
        case 2: value = x + up; break;
        case 3: value = x + ((left + up) >> 1); break;
        case 4: value = x + paeth(left, up, upLeft); break;
        default: throw new Error(`PNG row ${y} has an unknown filter ${filter}`);
      }
      current[i] = value & 0xff;
    }
    for (let px = 0; px < width; px++) alpha[y * width + px] = current[px * channels + channels - 1];
    [previous, current] = [current, previous];
  }
  return { width, height, alpha };
}

export type PrintFileReport = {
  facts: PngFacts;
  /** Pixels per inch when the canvas fills the print area. */
  dpiOnGarment: number;
  /** Corners' alpha: all 0 means the background is clear, not a box. */
  corners: number[];
  /** The art's own size (pixels that aren't clear), in inches as printed. */
  artInches: [number, number];
  problems: string[];
};

/** Checks one print file against the print area of the product type it is printed on. */
export function checkPrintFile(path: string, productType: string): PrintFileReport {
  const area = PRINT_AREAS[productType];
  const file = readFileSync(path);
  const facts = pngFacts(file);
  const problems: string[] = [];
  if (!area) {
    problems.push(`no print area on record for product type "${productType}": add it to PRINT_AREAS`);
    return { facts, dpiOnGarment: 0, corners: [], artInches: [0, 0], problems };
  }

  // Printful fits the whole canvas into the area, so a canvas of another shape prints smaller.
  const [areaWidth, areaHeight] = area.inches;
  const dpiOnGarment = Math.round(Math.min(facts.width / areaWidth, facts.height / areaHeight));
  if (dpiOnGarment < MIN_DPI) {
    problems.push(`${facts.width} x ${facts.height} px gives ${dpiOnGarment} DPI on a ${areaWidth} x ${areaHeight} in area; Printful needs ${MIN_DPI}`);
  }
  const shapeGap = Math.abs(facts.width / facts.height - areaWidth / areaHeight);
  if (shapeGap > 0.01) {
    problems.push(
      `canvas is ${facts.width} x ${facts.height} px, not the ${areaWidth} x ${areaHeight} in shape of the ${area.blank}'s print area, so Printful would shrink it to fit and leave a band of the area empty`
    );
  }

  let corners: number[] = [];
  let artInches: [number, number] = [0, 0];
  try {
    const { width, height, alpha } = pngAlpha(file);
    corners = [alpha[0], alpha[width - 1], alpha[(height - 1) * width], alpha[height * width - 1]];
    if (corners.some((a) => a > 8)) problems.push(`a corner isn't clear (alpha ${corners.join(", ")}): it would print as a box`);
    let left = width, right = -1, top = height, bottom = -1;
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        if (alpha[row + x] > 8) {
          if (x < left) left = x;
          if (x > right) right = x;
          if (y < top) top = y;
          if (y > bottom) bottom = y;
        }
      }
    }
    if (right < 0) problems.push("the file is empty: every pixel is clear");
    else {
      const perInch = facts.width / areaWidth;
      artInches = [round((right - left + 1) / perInch), round((bottom - top + 1) / perInch)];
    }
  } catch (error) {
    problems.push((error as Error).message);
  }
  return { facts, dpiOnGarment, corners, artInches, problems };
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
