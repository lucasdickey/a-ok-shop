/**
 * How large a design prints, and which part of a tee's file is sent to Printful. Shared by the design tool
 * (chaos.ts), which states a design's width, and scripts/trim-tee-files.ts, which cuts the file that prints, so the
 * two can't disagree. No imports, so the shop's tests can load it.
 */

/** Printful's floor for DTG: below this the print looks soft. */
export const MIN_DPI = 150;
/** The design tool's print files: pixels to the inch. */
const FILE_DPI = 300;
/** Printful's print area on the front of a tee, in inches. */
const TEE_AREA = { width: 12, height: 16 };
/** Where a tee's art may print on every size, in inches: centred left to right, from the area's top edge down. */
const TEE_ART = { width: 11.5, height: 13.8 };
/** Kept free of art when it is shrunk to fit, in inches. */
const SPARE = 0.1;

/** The tallest art that prints on a tee at its true size, in inches. */
export const TALLEST_TEE_ART = TEE_ART.height - SPARE;

/** How wide a design prints, in inches: as wide as the blank and the art's resolution allow, and never too tall. */
export function printWidth(blank: { maxWidth: number; maxHeight: number }, art: { width: number; height: number }): number {
  return Math.floor(Math.min(blank.maxWidth, art.width / MIN_DPI, (blank.maxHeight * art.width) / art.height) * 10) / 10;
}

/** The art's edges in a file, in pixels: right and bottom are the first clear column and row after it. */
export type Edges = { left: number; top: number; right: number; bottom: number };
/** The 12 x 16 inch piece of a tee's file, in the file's own pixels. It can reach past the file's edges. */
export type Piece = { left: number; top: number; width: number; height: number };

/** Which 12 x 16 inch piece of a tee's file to print. */
export function teePiece(fileWidth: number, art: Edges): Piece {
  // The file is centred, so the art's edge farther from the file's middle is the one that must fit.
  const reach = Math.max(fileWidth / 2 - art.left, art.right - fileWidth / 2) / FILE_DPI;
  const tall = (art.bottom - art.top) / FILE_DPI;
  const fits = Math.min(1, (TEE_ART.width - SPARE) / 2 / reach, TALLEST_TEE_ART / tall);
  // A multiple of 6 keeps the piece exactly 3:4 and the file's middle on a whole pixel.
  const width = Math.ceil((TEE_AREA.width * FILE_DPI) / fits / 6) * 6;
  const lowest = (TEE_ART.height * width) / TEE_AREA.width;
  return {
    left: (fileWidth - width) / 2,
    top: Math.max(0, Math.ceil(art.bottom - lowest)),
    width,
    height: (width * TEE_AREA.height) / TEE_AREA.width,
  };
}
