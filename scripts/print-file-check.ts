import { readdirSync, readFileSync } from "fs";
import { dirname, join, relative, sep } from "path";
import { inflateSync } from "zlib";

/*
 * Reads a print file from the print-files archive (lucasdickey/a-ok-print-files) and says whether
 * Printful can print it as the shop sends it: a front file (and, for a design printed on the back
 * too, a back file), which Printful fits to the garment's print area, or, for a tee, prints at the size
 * the shop gives it (app/lib/printful.ts, app/lib/tee-print.ts). Also compares a catalog
 * product's Printful ids and print files with the archive's own record of that product
 * (<folder>/<name>-product.json), so a swapped size, a colour given another colour's id, or the
 * wrong art fails. Used by tests/automatic-orders.test.ts. Needs no packages: a PNG is read with
 * Node's own zlib.
 */

/** The archive's own record of a product it made: what the design tool sold, colour by colour. */
export type ProductRecord = {
  handle: string;
  /**
   * Shop colour → its print file, a name in the record's own folder, or, for art that lives only in
   * Printful's file library, that file's Printful id.
   */
  colors?: Array<{ color: string; printFile?: string; printfulFile?: number; backPrintFile?: string }>;
  /** "Color / Size" (or "Size / Color"; "Color" alone for a one-size item) → Printful catalog variant id. */
  variants?: Record<string, string | number>;
};

/** Every product record in the archive, by handle, with the folder each sits in (relative, "/"-separated). */
export function readProductRecords(archiveDir: string): Map<string, Array<{ folder: string; record: ProductRecord }>> {
  const byHandle = new Map<string, Array<{ folder: string; record: ProductRecord }>>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith("-product.json")) {
        let record: ProductRecord;
        try {
          record = JSON.parse(readFileSync(full, "utf8"));
        } catch {
          continue;
        }
        if (!record || typeof record.handle !== "string") continue;
        const folder = relative(archiveDir, dirname(full)).split(sep).join("/");
        if (!byHandle.has(record.handle)) byHandle.set(record.handle, []);
        byHandle.get(record.handle)!.push({ folder, record });
      }
    }
  };
  walk(archiveDir);
  return byHandle;
}

/** The parts of a catalog product this comparison reads (app/lib/catalog.ts Product). */
export type CatalogProductIds = {
  handle: string;
  printful?: { files: Record<string, string>; libraryFile?: { id: number }; backFiles?: Record<string, string> };
  variants: {
    edges: Array<{
      node: { sku?: string | null; availableForSale: boolean; selectedOptions: Array<{ name: string; value: string }> };
    }>;
  };
};

/**
 * Differences between a catalog product and the archive's record of it: each colour and size for
 * sale must carry the record's Printful variant id, and each colour's print file (or Printful
 * library file) must be the one the record names. Empty when they agree.
 */
export function compareWithRecord(
  product: CatalogProductIds,
  records: Map<string, Array<{ folder: string; record: ProductRecord }>>
): string[] {
  const found = records.get(product.handle) ?? [];
  if (found.length === 0) return [`${product.handle}: no product record (*-product.json) with this handle in the archive`];
  let chosen = found[0];
  if (found.length > 1) {
    // Several records: take the one in the folder the catalog's print files come from.
    const folders = new Set(Object.values(product.printful?.files ?? {}).map((f) => f.split("/").slice(0, -1).join("/")));
    const inFolder = found.filter((r) => folders.has(r.folder));
    if (inFolder.length !== 1) {
      return [`${product.handle}: ${found.length} product records in the archive (${found.map((r) => r.folder).join(", ")}); can't tell which is the product's own`];
    }
    chosen = inFolder[0];
  }
  const { folder, record } = chosen;
  const problems: string[] = [];
  const option = (options: Array<{ name: string; value: string }>, name: string) =>
    options.find((o) => o.name.toLowerCase() === name)?.value ?? "";

  for (const { node: variant } of product.variants.edges) {
    if (!variant.availableForSale) continue;
    const color = option(variant.selectedOptions, "color");
    const size = option(variant.selectedOptions, "size");
    // A one-size item (a cap, a sticker) has no size: the design tool writes its key as the colour alone.
    const want =
      (size ? undefined : record.variants?.[color]) ??
      record.variants?.[`${color} / ${size}`] ??
      record.variants?.[`${size} / ${color}`];
    const got = (variant.sku ?? "").replace(/^printful-/, "");
    if (want === undefined) problems.push(`${product.handle} ${color} ${size}: the archive record has no Printful variant for it (catalog sends ${got || "none"})`);
    else if (String(want) !== got) problems.push(`${product.handle} ${color} ${size}: catalog sends Printful variant ${got || "none"}, the archive record says ${want}`);
  }

  for (const [color, file] of Object.entries(product.printful?.files ?? {})) {
    const entry = (record.colors ?? []).find((c) => c.color === color);
    if (!entry) problems.push(`${product.handle} ${color}: the archive record has no print file for this colour (catalog sends ${file})`);
    else if (`${folder}/${entry.printFile}` !== file) problems.push(`${product.handle} ${color}: catalog sends print file ${file}, the archive record says ${folder}/${entry.printFile}`);
  }

  for (const [color, file] of Object.entries(product.printful?.backFiles ?? {})) {
    const entry = (record.colors ?? []).find((c) => c.color === color);
    if (!entry?.backPrintFile) problems.push(`${product.handle} ${color}: the archive record has no back print file for this colour (catalog sends ${file})`);
    else if (`${folder}/${entry.backPrintFile}` !== file) problems.push(`${product.handle} ${color}: catalog sends back print file ${file}, the archive record says ${folder}/${entry.backPrintFile}`);
  }

  const library = product.printful?.libraryFile;
  if (library) {
    const colors = new Set(product.variants.edges.filter((e) => e.node.availableForSale).map((e) => option(e.node.selectedOptions, "color")));
    for (const color of Array.from(colors)) {
      const entry = (record.colors ?? []).find((c) => c.color === color);
      if (entry?.printfulFile !== library.id) {
        problems.push(`${product.handle} ${color}: catalog sends Printful library file ${library.id}, the archive record says ${entry?.printfulFile ?? "none"}`);
      }
    }
  }
  return problems;
}

/** The canvas a front print file is drawn on, in inches, by catalog product type: Printful's print area, but for a tee. */
export const PRINT_AREAS: Record<string, { blank: string; inches: [number, number]; source: string }> = {
  "T-Shirts": {
    blank: "Bella + Canvas 3001",
    inches: [15, 18],
    source: "the design tool's tee canvas; Printful's own area is 12 x 16 (app/lib/tee-print.ts)",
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
  Beanies: {
    blank: "Stanley/Stella Rib Knit Beanie 2.0, front cuff embroidery",
    inches: [5, 1.75],
    source:
      "not read for this beanie (Printful is blocked from the team's machine): the front-cuff area Printful's product pages give the Yupoong 1501KC and Atlantis NELSON beanies, read 9 Dec 2026",
  },
  Sweatshirts: {
    blank: "Gildan 18000 (the Cotton Heritage M2480's is the same)",
    inches: [12, 16],
    source: "Printful's product pages, M2480 read 8 Dec 2026, Gildan 18000 read 9 Dec 2026 (size S: 11.5 x 15.3 in)",
  },
};

/**
 * The key of a product's print area in PRINT_AREAS: its catalog product type, except that a beanie, a hat in the
 * catalog's categories, has its own cuff area apart from the cap's front.
 */
export function printAreaKey(product: { productType: string; tags: readonly string[] }): string {
  return product.productType === "Hats" && product.tags.some((tag) => tag.toLowerCase() === "beanie") ? "Beanies" : product.productType;
}

/** Back print areas, in inches, by catalog product type, for designs printed on the back too. */
export const BACK_PRINT_AREAS: Record<string, { blank: string; inches: [number, number]; source: string }> = {
  Hoodies: {
    blank: "Gildan 18500",
    inches: [12, 16],
    source: "Printful's product page, read 9 Dec 2026",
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
  /** The art's left, top, right and bottom edges in the file, in pixels, or null when there is none to measure. */
  artEdges: [number, number, number, number] | null;
  problems: string[];
};

/** Checks one print file against the print area (front, or back) of the product type it is printed on. */
export function checkPrintFile(path: string, productType: string, placement: "front" | "back" = "front"): PrintFileReport {
  const area = (placement === "back" ? BACK_PRINT_AREAS : PRINT_AREAS)[productType];
  const file = readFileSync(path);
  const facts = pngFacts(file);
  const problems: string[] = [];
  if (!area) {
    problems.push(`no ${placement} print area on record for product type "${productType}": add it to ${placement === "back" ? "BACK_PRINT_AREAS" : "PRINT_AREAS"}`);
    return { facts, dpiOnGarment: 0, corners: [], artInches: [0, 0], artEdges: null, problems };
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
  let artEdges: PrintFileReport["artEdges"] = null;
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
      artEdges = [left, top, right + 1, bottom + 1];
      const perInch = facts.width / areaWidth;
      artInches = [round((right - left + 1) / perInch), round((bottom - top + 1) / perInch)];
    }
  } catch (error) {
    problems.push((error as Error).message);
  }
  return { facts, dpiOnGarment, corners, artInches, artEdges, problems };
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
