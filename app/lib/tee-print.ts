import type { PrintfulLibraryFile } from "@/app/lib/catalog";

/*
 * Which file prints on the front of a tee, and at what size.
 *
 * The design tool draws a tee on 15 x 18 inches, mostly empty margin round the art, but Printful prints a tee's
 * front on an area 12 x 16 inches (its own figure for every size of the Bella + Canvas 3001, read on 22 December
 * 2026 through app/api/printful/print-areas), and would shrink the larger file to fit. So each tee file has a copy
 * of exactly that shape in the archive's merch/tees-12x16 folder: the same pixels with the margin cut off, made and
 * checked by scripts/trim-tee-files.ts. The copy fills the area by itself, and the art prints at its true size, or
 * just small enough to fit where it is too tall.
 *
 * The catalog and the archive's product records go on naming the design tool's own file. This swaps in the copy and
 * its size in one step, so a file is never sent with the other one's size.
 */

const COPIES = "merch/tees-12x16";

/** The tee files that have a copy. A new tee's file goes here once `npm run tee-files` has made its copy. */
export const TEE_FILES: readonly string[] = [
  "merch/2026-10-05-apparel-11/a-ok-insert-token-tee-print-light-ink.png",
  "merch/2026-10-05-apparel-11/a-ok-insert-token-tee-print.png",
  "merch/2026-10-05-apparel-15/a-ok-local-minimum-tee-print-light-ink.png",
  "merch/2026-10-05-apparel-15/a-ok-local-minimum-tee-print.png",
  "merch/2026-10-07-apparel-10/a-ok-temperature-zero-tee-print-clean.png",
  "merch/2026-10-07-apparel-3/a-ok-scaled-up-tee-print.png",
  "merch/2026-10-07-apparel-4/a-ok-off-by-one-tee-print-light-ink.png",
  "merch/2026-10-07-apparel-4/a-ok-off-by-one-tee-print.png",
  "merch/2026-10-10-4/a-ok-out-of-distribution-tee-print-light-ink.png",
  "merch/2026-10-10-4/a-ok-out-of-distribution-tee-print.png",
  "merch/2026-10-14-4/a-ok-sharded-tee-print.png",
  "merch/2026-10-14-face-5/a-ok-drift-tee-print.png",
  "merch/2026-10-14-face-7/a-ok-ai-powered-tee-print.png",
  "merch/2026-10-14-face2-1/a-ok-long-context-tee-print-light-ink.png",
  "merch/2026-10-14-face2-1/a-ok-long-context-tee-print.png",
  "merch/2026-10-14-face2-2/a-ok-fine-tuning-tee-print.png",
  "merch/2026-10-14-face2-5/a-ok-voice-mode-tee-print.png",
  "merch/2026-10-14-redo-9/a-ok-world-model-tee-print-light-ink.png",
  "merch/2026-10-14-redo-9/a-ok-world-model-tee-print.png",
  "merch/2026-10-16-2/a-ok-drag-and-drop-tee-print.png",
  "merch/2026-10-17-1/a-ok-deep-learning-tee-print-light-ink.png",
  "merch/2026-10-17-1/a-ok-deep-learning-tee-print.png",
  "merch/2026-10-18-apparel-10/a-ok-mechanical-tee-print.png",
  "merch/2026-10-18-apparel-11/a-ok-deepfake-tee-print.png",
  "merch/2026-10-18-apparel-2/a-ok-runtime-tee-print.png",
  "merch/2026-10-18-apparel-4/a-ok-flops-tee-print-clean.png",
  "merch/2026-10-18-apparel-4/a-ok-flops-tee-print-light-ink-clean.png",
  "merch/2026-10-19-3/a-ok-pinned-tee-print.png",
  "merch/2026-10-20-apparel-1/a-ok-neural-net-tee-print.png",
  "merch/2026-10-21-infra-10/a-ok-serverless-tee-print.png",
  "merch/2026-10-21-infra-15/a-ok-virtual-machine-tee-print.png",
  "merch/2026-10-21-infra-3/a-ok-similarity-search-tee-print-clean.png",
  "merch/2026-10-23-apparel-2/a-ok-resharded-tee-print.png",
  "merch/2026-10-27-apparel-13/a-ok-refusal-tee-print.png",
  "merch/2026-10-27-apparel-2/a-ok-singularity-tee-print-clean.png",
  "merch/2026-10-27-apparel2-14/a-ok-knowledge-graph-tee-print.png",
  "merch/2026-10-27-apparel2-3/a-ok-inpainting-tee-print.png",
  "merch/2026-11-08-blogs-15/a-ok-embodied-tee-print.png",
  "merch/2026-11-08-blogs-5/a-ok-key-rotation-tee-print.png",
  "merch/2026-11-10-ipo-13/a-ok-full-pads-tee-print.png",
  "merch/2026-11-10-ipo-15/a-ok-sovereign-tee-print.png",
  "merch/2026-11-10-ipo-4/a-ok-auto-compact-tee-print.png",
  "merch/2026-11-10-ipo-6/a-ok-distilled-tee-print.png",
  "merch/2026-11-10-ipo-7/a-ok-long-running-print-outlined.png",
  "merch/2026-11-10-ipo-7/a-ok-long-running-tee-print-light-ink.png",
  "merch/2026-11-10-ipo-7/a-ok-long-running-tee-print.png",
  "merch/2026-12-01-4/a-ok-backprop-tee-print.png",
  "merch/2026-12-05-2/a-ok-black-box-tee-print-light-ink.png",
  "merch/2026-12-05-2/a-ok-black-box-tee-print.png",
  "merch/2026-12-08-5/a-ok-self-replicating-tee-print-light-ink.png",
  "merch/2026-12-08-5/a-ok-self-replicating-tee-print.png",
  "merch/2026-12-09-ape-in-the-middle/a-ok-ape-in-the-middle-tee-print.png",
  "merch/2026-12-09-cron-job/a-ok-cron-job-tee-print.png",
  "merch/2026-12-12-4/a-ok-shape-mismatch-tee-print-light-ink.png",
  "merch/2026-12-12-4/a-ok-shape-mismatch-tee-print.png",
  "merch/2026-12-16-6/a-ok-emergent-tee-print.png",
  "merch/legacy-a-ok-all-angles-tee/a-ok-all-angles-tee-print-clean.png",
  "merch/legacy-a-ok-march-of-the-agents-tee/a-ok-march-of-the-agents-tee-print.png",
  "merch/legacy-a-ok-the-typewriter/a-ok-the-typewriter-print.png",
  "merch/legacy-a-ok-transformer-unit-exploded-view-tee/a-ok-transformer-unit-exploded-view-tee-print-clean.png",
  "merch/legacy-hallucination-club-2026-edition/hallucination-club-2026-edition-print-light-ink.png",
  "merch/legacy-hallucination-club-2026-edition/hallucination-club-2026-edition-print.png",
  "merch/legacy-hallucination-club-inference-error-edition/hallucination-club-inference-error-edition-print.png",
  "merch/legacy-mixture-of-apes-finetuned-personalities-tee/mixture-of-apes-finetuned-personalities-tee-print.png",
];

const HAS_COPY = new Set(TEE_FILES);

/** Printful's own example for a file that fills the front area: 150 units to the inch. */
const WHOLE_AREA: PrintfulLibraryFile["position"] = {
  area_width: 1800,
  area_height: 2400,
  width: 1800,
  height: 2400,
  top: 0,
  left: 0,
};

/** What to send for a tee's front file: its 12 x 16 copy, and the size that fills the area. Null for a file with no copy. */
export function teePrint(path: string): { path: string; position: PrintfulLibraryFile["position"] } | null {
  if (!HAS_COPY.has(path)) return null;
  const name = path.slice(path.lastIndexOf("/") + 1, -".png".length);
  return { path: `${COPIES}/${name}-12x16.png`, position: { ...WHOLE_AREA } };
}
