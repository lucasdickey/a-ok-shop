import teeFiles from "@/app/data/tee-files.json";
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

/** The tee files that have a copy. `chaos sell` adds a new tee's; for one added by hand, run `npm run tee-files` too. */
export const TEE_FILES: readonly string[] = teeFiles;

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

/** Where a tee file's 12 x 16 inch copy sits in the archive. */
export function teeCopyPath(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1, -".png".length);
  return `${COPIES}/${name}-12x16.png`;
}

/** What to send for a tee's front file: its 12 x 16 copy, and the size that fills the area. Null for a file with no copy. */
export function teePrint(path: string): { path: string; position: PrintfulLibraryFile["position"] } | null {
  return HAS_COPY.has(path) ? { path: teeCopyPath(path), position: { ...WHOLE_AREA } } : null;
}
