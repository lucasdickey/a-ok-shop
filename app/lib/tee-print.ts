import type { PrintfulLibraryFile } from "@/app/lib/catalog";

/*
 * How large a tee's front print comes out, and where it sits.
 *
 * Printful prints a tee's "front" on an area 12 x 16 inches (its own figure for every size of the
 * Bella + Canvas 3001, read on 22 December 2026 through app/api/printful/print-areas), but the shop's
 * tee files are 15 x 18 inches, mostly empty margin round the art. Sent with no position, a file is
 * shrunk to fit the area, so an 11-inch print would come out at about 8.8. So each tee order gives its
 * file a position (app/lib/printful.ts): its true size, centred, with the empty margins hanging outside.
 *
 * Printful's product page gives a smaller area for XS to M, 11.5 x 13.8 inches. The art, which is what
 * prints, is kept inside that on every size: art lower than 13.8 inches is moved up, and art too tall
 * for it is made just small enough to fit. A cut-off print would be worse than a smaller one.
 */

type Position = PrintfulLibraryFile["position"];

/** The files' own resolution: every tee file is drawn at 300 pixels an inch. */
const FILE_DPI = 300;
/** Printful's position units: 150 to the inch. */
const UNITS = 150;

/** Printful's "front" area on the tee, in inches. */
const AREA = { width: 12, height: 16 };
/** Where the art may print on every size, in inches: centred left to right, from the area's top edge down. */
export const ART_AREA = { width: 11.5, height: 13.8 };
/** Kept free of art when it is shrunk, so rounding to whole units never puts it over an edge. */
const SPARE = 0.1;

/**
 * Each tee print file in the archive (lucasdickey/a-ok-print-files), measured from the file itself, in
 * pixels: its width and height, then the art's left, top, right and bottom edges inside it (every pixel
 * that isn't clear). A file that isn't here is sent with no position, so Printful fits it to its area.
 * tests/automatic-orders.test.ts checks each row against the file, and prints the row for a new one.
 */
export const TEE_FILES: Readonly<Record<string, readonly [number, number, number, number, number, number]>> = {
  "merch/2026-10-05-apparel-11/a-ok-insert-token-tee-print-light-ink.png": [4500, 5400, 1425, 300, 3075, 2201],
  "merch/2026-10-05-apparel-11/a-ok-insert-token-tee-print.png": [4500, 5400, 1425, 300, 3075, 2156],
  "merch/2026-10-05-apparel-15/a-ok-local-minimum-tee-print-light-ink.png": [4500, 5400, 1005, 300, 3495, 2412],
  "merch/2026-10-05-apparel-15/a-ok-local-minimum-tee-print.png": [4500, 5400, 1005, 300, 3495, 2788],
  "merch/2026-10-07-apparel-10/a-ok-temperature-zero-tee-print-clean.png": [4500, 5400, 1050, 300, 3450, 2698],
  "merch/2026-10-07-apparel-3/a-ok-scaled-up-tee-print.png": [4500, 5400, 1110, 300, 3390, 1961],
  "merch/2026-10-07-apparel-4/a-ok-off-by-one-tee-print-light-ink.png": [4500, 5400, 620, 300, 3879, 1174],
  "merch/2026-10-07-apparel-4/a-ok-off-by-one-tee-print.png": [4500, 5400, 627, 300, 3872, 1174],
  "merch/2026-10-10-4/a-ok-out-of-distribution-tee-print-light-ink.png": [4500, 5400, 600, 300, 3900, 2613],
  "merch/2026-10-10-4/a-ok-out-of-distribution-tee-print.png": [4500, 5400, 600, 300, 3900, 2667],
  "merch/2026-10-14-4/a-ok-sharded-tee-print.png": [4500, 5400, 1470, 300, 3030, 5306],
  "merch/2026-10-14-face-5/a-ok-drift-tee-print.png": [4500, 5400, 600, 300, 3900, 3868],
  "merch/2026-10-14-face-7/a-ok-ai-powered-tee-print.png": [4500, 5400, 600, 300, 3900, 4985],
  "merch/2026-10-14-face2-1/a-ok-long-context-tee-print-light-ink.png": [4500, 5400, 930, 300, 3570, 5396],
  "merch/2026-10-14-face2-1/a-ok-long-context-tee-print.png": [4500, 5400, 930, 300, 3570, 5396],
  "merch/2026-10-14-face2-2/a-ok-fine-tuning-tee-print.png": [4500, 5400, 600, 300, 3900, 3647],
  "merch/2026-10-14-face2-5/a-ok-voice-mode-tee-print.png": [4500, 5400, 600, 300, 3900, 3416],
  "merch/2026-10-14-redo-9/a-ok-world-model-tee-print-light-ink.png": [4500, 5400, 601, 300, 3900, 3088],
  "merch/2026-10-14-redo-9/a-ok-world-model-tee-print.png": [4500, 5400, 600, 300, 3900, 3096],
  "merch/2026-10-16-2/a-ok-drag-and-drop-tee-print.png": [4500, 5400, 780, 300, 3720, 5352],
  "merch/2026-10-17-1/a-ok-deep-learning-tee-print-light-ink.png": [4500, 5400, 690, 300, 3810, 5364],
  "merch/2026-10-17-1/a-ok-deep-learning-tee-print.png": [4500, 5400, 690, 300, 3810, 5142],
  "merch/2026-10-18-apparel-10/a-ok-mechanical-tee-print.png": [4500, 5400, 720, 300, 3780, 5361],
  "merch/2026-10-18-apparel-11/a-ok-deepfake-tee-print.png": [4500, 5400, 600, 300, 3900, 3648],
  "merch/2026-10-18-apparel-2/a-ok-runtime-tee-print.png": [4500, 5400, 750, 300, 3750, 5370],
  "merch/2026-10-18-apparel-4/a-ok-flops-tee-print-clean.png": [4500, 5400, 600, 300, 3900, 3545],
  "merch/2026-10-18-apparel-4/a-ok-flops-tee-print-light-ink-clean.png": [4500, 5400, 600, 300, 3900, 3545],
  "merch/2026-10-19-3/a-ok-pinned-tee-print.png": [4500, 5400, 645, 300, 3855, 5372],
  "merch/2026-10-20-apparel-1/a-ok-neural-net-tee-print.png": [4500, 5400, 600, 300, 3900, 2086],
  "merch/2026-10-21-infra-10/a-ok-serverless-tee-print.png": [4500, 5400, 600, 300, 3900, 4040],
  "merch/2026-10-21-infra-15/a-ok-virtual-machine-tee-print.png": [4500, 5400, 600, 300, 3900, 2754],
  "merch/2026-10-21-infra-3/a-ok-similarity-search-tee-print-clean.png": [4500, 5400, 600, 300, 3900, 3609],
  "merch/2026-10-23-apparel-2/a-ok-resharded-tee-print.png": [4500, 5400, 600, 300, 3900, 4996],
  "merch/2026-10-27-apparel-13/a-ok-refusal-tee-print.png": [4500, 5400, 600, 300, 3900, 3133],
  "merch/2026-10-27-apparel-2/a-ok-singularity-tee-print-clean.png": [4500, 5400, 600, 300, 3900, 3829],
  "merch/2026-10-27-apparel2-14/a-ok-knowledge-graph-tee-print.png": [4500, 5400, 600, 300, 3900, 3887],
  "merch/2026-10-27-apparel2-3/a-ok-inpainting-tee-print.png": [4500, 5400, 600, 300, 3900, 4057],
  "merch/2026-11-08-blogs-15/a-ok-embodied-tee-print.png": [4500, 5400, 600, 300, 3900, 3600],
  "merch/2026-11-08-blogs-5/a-ok-key-rotation-tee-print.png": [4500, 5400, 600, 300, 3900, 5279],
  "merch/2026-11-10-ipo-13/a-ok-full-pads-tee-print.png": [4500, 5400, 600, 300, 3900, 3683],
  "merch/2026-11-10-ipo-15/a-ok-sovereign-tee-print.png": [4500, 5400, 930, 300, 3570, 5400],
  "merch/2026-11-10-ipo-4/a-ok-auto-compact-tee-print.png": [4500, 5400, 660, 301, 3840, 5366],
  "merch/2026-11-10-ipo-6/a-ok-distilled-tee-print.png": [4500, 5400, 600, 300, 3900, 3759],
  "merch/2026-11-10-ipo-7/a-ok-long-running-print-outlined.png": [4500, 5400, 584, 284, 3916, 3386],
  "merch/2026-11-10-ipo-7/a-ok-long-running-tee-print-light-ink.png": [4500, 5400, 600, 300, 3900, 3434],
  "merch/2026-11-10-ipo-7/a-ok-long-running-tee-print.png": [4500, 5400, 600, 300, 3900, 3370],
  "merch/2026-12-01-4/a-ok-backprop-tee-print.png": [4500, 5400, 615, 300, 3885, 5389],
  "merch/2026-12-05-2/a-ok-black-box-tee-print-light-ink.png": [4500, 5400, 763, 315, 3735, 3864],
  "merch/2026-12-05-2/a-ok-black-box-tee-print.png": [4500, 5400, 763, 315, 3735, 3864],
  "merch/2026-12-08-5/a-ok-self-replicating-tee-print-light-ink.png": [4500, 5400, 635, 314, 3858, 3740],
  "merch/2026-12-08-5/a-ok-self-replicating-tee-print.png": [4500, 5400, 635, 314, 3858, 3740],
  "merch/2026-12-09-ape-in-the-middle/a-ok-ape-in-the-middle-tee-print.png": [4500, 5400, 612, 308, 3887, 1806],
  "merch/2026-12-09-cron-job/a-ok-cron-job-tee-print.png": [4500, 5400, 1085, 312, 3415, 5236],
  "merch/2026-12-12-4/a-ok-shape-mismatch-tee-print-light-ink.png": [4500, 5400, 917, 320, 3585, 4262],
  "merch/2026-12-12-4/a-ok-shape-mismatch-tee-print.png": [4500, 5400, 917, 320, 3585, 4262],
  "merch/2026-12-16-6/a-ok-emergent-tee-print.png": [4500, 5400, 615, 315, 3888, 3919],
  "merch/legacy-a-ok-all-angles-tee/a-ok-all-angles-tee-print-clean.png": [4500, 5400, 679, 426, 3824, 2374],
  "merch/legacy-a-ok-march-of-the-agents-tee/a-ok-march-of-the-agents-tee-print.png": [4500, 5400, 750, 300, 3750, 3300],
  "merch/legacy-a-ok-the-typewriter/a-ok-the-typewriter-print.png": [4500, 5400, 750, 300, 3750, 3275],
  "merch/legacy-a-ok-transformer-unit-exploded-view-tee/a-ok-transformer-unit-exploded-view-tee-print-clean.png": [4500, 5400, 750, 300, 3750, 4848],
  "merch/legacy-hallucination-club-2026-edition/hallucination-club-2026-edition-print-light-ink.png": [4500, 5400, 1104, 364, 3636, 3971],
  "merch/legacy-hallucination-club-2026-edition/hallucination-club-2026-edition-print.png": [4500, 5400, 1104, 364, 3636, 3971],
  "merch/legacy-hallucination-club-inference-error-edition/hallucination-club-inference-error-edition-print.png": [4500, 5400, 750, 300, 3750, 4174],
  "merch/legacy-mixture-of-apes-finetuned-personalities-tee/mixture-of-apes-finetuned-personalities-tee-print.png": [4500, 5400, 750, 300, 3750, 2148],
};

export type TeePrint = {
  /** The file's size and place, as Printful's order takes it. */
  position: Position;
  /** The art as printed, in inches: its size, and how far it starts below the top of the print area. */
  art: { width: number; height: number; top: number };
};

/** The size and place a tee's front file prints at, or null for a file whose size isn't on record. */
export function teePrint(path: string): TeePrint | null {
  if (!Object.prototype.hasOwnProperty.call(TEE_FILES, path)) return null;
  const [fileWidth, fileHeight, left, top, right, bottom] = TEE_FILES[path].map((pixels) => pixels / FILE_DPI);

  // The file is centred, so the art's edge farther from the file's middle is the one that must fit.
  const reach = Math.max(fileWidth / 2 - left, right - fileWidth / 2);
  const fits = Math.min((ART_AREA.width - SPARE) / 2 / reach, (ART_AREA.height - SPARE) / (bottom - top));
  const width = Math.floor(fileWidth * UNITS * Math.min(1, fits));
  const scale = width / (fileWidth * UNITS);
  // Level with the area's top edge, or higher when the art would end too low.
  const fileTop = Math.min(0, Math.floor((ART_AREA.height - bottom * scale) * UNITS));

  return {
    position: {
      area_width: AREA.width * UNITS,
      area_height: AREA.height * UNITS,
      width,
      height: Math.round(fileHeight * UNITS * scale),
      top: fileTop,
      left: Math.round((AREA.width * UNITS - width) / 2),
    },
    art: { width: (right - left) * scale, height: (bottom - top) * scale, top: top * scale + fileTop / UNITS },
  };
}
