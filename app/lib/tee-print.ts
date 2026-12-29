import teeFiles from "@/app/data/tee-files.json";
import type { PrintfulDesign, PrintfulLibraryFile } from "@/app/lib/catalog";

/*
 * Which file prints on the front of a tee, and at what size. At the end: the size of every other print that the shop knows.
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

/* ------------------------------------------------------------------ prints that aren't a tee's front */

type Placement = PrintfulDesign["placement"] | "back";

/** A print as the shop sends it, and its size in words where the owner may have to set it by hand. */
export type SizedPrint = { path: string; position?: PrintfulLibraryFile["position"]; byHand?: string };

const FILLS_AREA = "Make the whole file fill the print area, all four edges on its edges: 12 × 16 in.";
const UNMEASURED = "Not measured on a real print yet.";
const SWEATSHIRT = "merch/legacy-a-ok-blueprint-sweatshirt/a-ok-blueprint-sweatshirt-print.png";
const DRIP_BACK = "merch/legacy-ape-ocalypse-drip-dress-for-the-unknown/ape-ocalypse-drip-dress-for-the-unknown-clean-back-print";
const DRIP_BACK_SIZE = `${FILLS_AREA} The lettering then prints about 8.9 in wide and 13.9 in tall. ${UNMEASURED}`;

/**
 * Files whose size was chosen when they were drawn, as the archive's *-printful.md beside each says. The sweatshirt's
 * and the hoodie's back are 12 x 16 inches, as is Printful's area for both (read with the tee's). The cap has no
 * position, only words: Printful hasn't given the shop its embroidery area, and could refuse a wrong one.
 * A file that isn't here has no known size, so no email asks to confirm it and the shop never does.
 */
const OTHER_PRINTS: ReadonlyMap<string, { placement: Placement; byHand: string }> = new Map([
  [SWEATSHIRT, { placement: "front", byHand: `${FILLS_AREA} The drawing then prints about 9.6 in wide and 11.8 in tall. ${UNMEASURED}` }],
  [`${DRIP_BACK}.png`, { placement: "back", byHand: DRIP_BACK_SIZE }],
  [`${DRIP_BACK}-light-ink.png`, { placement: "back", byHand: DRIP_BACK_SIZE }],
  [
    "merch/2026-12-09-cap/a-ok-cap-front-embroidery.png",
    {
      placement: "embroidery_front",
      byHand:
        "Make the whole file 5.5 in wide, in the middle of the 5.5 × 2 in embroidery area, without stretching it. The lettering is then 2.81 in wide and 0.95 in tall, about half as wide as the area. No cap has been stitched yet.",
    },
  ],
]);

/** What to send for a catalog file whose size on this part of the garment is on record, or null. */
export function sizedPrint(placement: Placement, path: string): SizedPrint | null {
  const tee = placement === "front" ? teePrint(path) : null;
  if (tee) return tee;
  const print = OTHER_PRINTS.get(path);
  if (print?.placement !== placement) return null;
  return { path, byHand: print.byHand, ...(placement === "embroidery_front" ? {} : { position: { ...WHOLE_AREA } }) };
}

/** Whether the shop knows how large a file prints. A hoodie's front goes without a size: Printful fits its square file to a square area. */
export function hasKnownSize(placement: Placement, path: string, isHoodie: boolean): boolean {
  return (isHoodie && placement === "front") || sizedPrint(placement, path) !== null;
}
